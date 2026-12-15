import {
  X402_ENABLED,
  buildPaymentRequiredHeader,
  buildX402Challenge,
  facilitatorInfo,
  type X402Challenge,
} from "./x402";
import { SERVICE_NAME, TOOL_TAGS } from "./discovery";
import { TOOL_GPT_ENDPOINTS, bazaarOutputSchemaFor, bazaarSchemaFor } from "./tool-schemas";

const PAYMENT_REALM = process.env.PAYMENT_REALM ?? "nyc-conditions.vercel.app";
const PAYMENT_RECIPIENT = process.env.PAYMENT_RECIPIENT ?? process.env.STRIPE_ACCOUNT_ID ?? "stripe-card-prepaid";
const CHALLENGE_TTL_SECONDS = Number(process.env.PAYMENT_CHALLENGE_TTL_SECONDS ?? 300);
const SERVER_URL = (process.env.SERVER_URL ?? "https://nyc-conditions.vercel.app").replace(/\/+$/, "");

export const TOOL_PRICES: Record<string, number> = {
  get_weather:            0.01,
  get_surf_conditions:    0.01,
  get_ocean_safety:       0.05,
  get_full_briefing:      0.10,
  search_restaurants:     0.05,
  get_restaurant_details: 0.02,
};

export type PaymentChallengeOptions = {
  toolName?: string;
  amountCents?: number;
  inputSchema?: Record<string, unknown>;
  description?: string;
  resourceUrl?: string;
  // HTTP method of the request that triggered this 402 — must match so the
  // bazaar extension's advertised method/queryParams|bodyFields is consistent
  // with how the client actually reached this challenge.
  method?: "GET" | "POST";
};

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8")
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function challengeFor(toolName: string, amountCents: number) {
  const expires = new Date(Date.now() + CHALLENGE_TTL_SECONDS * 1000).toISOString();
  const id = `mpp_${toolName}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const requestObject = {
    currency: "USD",
    amount: String(amountCents),
    recipient: PAYMENT_RECIPIENT,
    payment_model: "stripe-card-prepaid",
    provider: "stripe",
    tool: toolName,
    top_up_options: ["add_funds_5", "add_funds_10", "add_funds_20"],
  };

  return {
    id,
    expires,
    method: "stripe-card-prepaid",
    intent: "fund",
    realm: PAYMENT_REALM,
    request: base64url(requestObject),
    request_object: requestObject,
  };
}

// MPP (draft-ryan-httpauth-payment) requires the `WWW-Authenticate: Payment`
// challenge itself to carry `id`, `expires`, and `request` — not just
// `method`/`intent`/`realm` — so a client can select and retry a challenge
// straight from the header without reading the body. `challenge` already
// carries all of these (built by `challengeFor` below); this just serializes
// them as RFC 7235 auth-params (quoted-string values, comma-separated).
function buildWwwAuthenticate(challenge: ReturnType<typeof challengeFor>): string {
  return [
    `Payment id="${challenge.id}"`,
    `realm="${challenge.realm}"`,
    `method="${challenge.method}"`,
    `intent="${challenge.intent}"`,
    `request="${challenge.request}"`,
    `expires="${challenge.expires}"`,
  ].join(", ");
}

// Headers stay slim: x402scan warns when payment data is duplicated into
// large 402 response headers ("move the full payment body to the 402 JSON
// response only"). The full challenge detail (bazaar schemas, facilitator
// info, funding instructions) lives in the JSON body. The two exceptions are
// `WWW-Authenticate` (the MPP challenge itself must be header-resident, see
// buildWwwAuthenticate above) and `PAYMENT-REQUIRED`: x402 v2 clients
// commonly parse that header before the body to build a payment, so it
// carries a compact, protocol-only payload (x402Version/resource/accepts —
// no bazaar extension) rather than being omitted.
// `no-store` keeps CDNs/proxies from ever caching a challenge — each one
// embeds a short-lived `expires` timestamp and single-use challenge id.
export function paymentHeaders(challenge: ReturnType<typeof challengeFor>, paymentRequiredHeader?: string): Record<string, string> {
  const protocols = X402_ENABLED ? ["x402", "stripe-card-prepaid"] : ["stripe-card-prepaid"];

  return {
    "WWW-Authenticate": buildWwwAuthenticate(challenge),
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Payment-Protocol": protocols.join(","),
    ...(X402_ENABLED ? { "X-Accept-Payment": "x402" } : {}),
    ...(paymentRequiredHeader
      ? {
          "PAYMENT-REQUIRED": paymentRequiredHeader,
          "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, X-PAYMENT-RESPONSE",
        }
      : {}),
  };
}

function x402ChallengeForTool(toolName: string, costUsd: number, resourceUrl?: string, description?: string, method: "GET" | "POST" = "GET"): X402Challenge | null {
  if (!X402_ENABLED) return null;
  const gptPath = TOOL_GPT_ENDPOINTS[toolName];
  return buildX402Challenge({
    priceUsd: costUsd,
    serviceName: SERVICE_NAME,
    tags: TOOL_TAGS[toolName] ?? [],
    resource: resourceUrl ?? (gptPath ? `${SERVER_URL}${gptPath}` : `${SERVER_URL}/api/mcp`),
    description: description ?? `NYC Conditions tool: ${toolName} ($${costUsd.toFixed(2)} per call).`,
    // x402 v2 puts IO schemas in extensions.bazaar (info = typed HTTP request
    // structure, schema = JSON Schema), not in the accepts entries. `method`
    // must match the HTTP method that produced this 402 — a GET-shaped
    // challenge returned from a POST request is a self-contradictory bazaar
    // extension that schema-consuming clients/validators will reject.
    bazaarInfo: bazaarOutputSchemaFor(toolName, method),
    bazaarSchema: bazaarSchemaFor(toolName, method),
  });
}

// Accepts either the new options object or a legacy URL string for older route compatibility.
export function paymentRequiredResponse(opts: string | PaymentChallengeOptions = {}): Response {
  const {
    toolName = "paid_tool",
    amountCents,
    inputSchema,
    description,
    resourceUrl,
    method = "GET",
  } = typeof opts === "string" ? {} : opts;

  const resolvedAmountCents = amountCents ?? Math.round((TOOL_PRICES[toolName] ?? 0.10) * 100);
  const challenge = challengeFor(toolName, resolvedAmountCents);
  const costUsd = resolvedAmountCents / 100;
  const costStr = `$${costUsd.toFixed(2)}`;
  const x402Challenge = x402ChallengeForTool(toolName, costUsd, resourceUrl, description, method);

  const body = {
    error: "payment_required",
    message: `This tool requires payment. Cost per call: ${costStr}. Pay on-chain via x402 (X-PAYMENT header) or top up a prepaid balance.`,
    // x402 protocol fields — make this a valid x402 v2 response for agentic
    // marketplaces: v2 accepts + top-level resource + extensions.bazaar.
    ...(x402Challenge
      ? {
          x402Version: 2,
          accepts: x402Challenge.accepts,
          resource: x402Challenge.resource,
          extensions: {
            bazaar: {
              info: x402Challenge.bazaarInfo,
              ...(x402Challenge.bazaarSchema ? { schema: x402Challenge.bazaarSchema } : {}),
            },
          },
        }
      : {}),
    payment_options: [challenge],
    challenges: [challenge],
    input_schema: inputSchema ?? { type: "object", properties: {}, required: [] },
    ...(x402Challenge
      ? {
          x402: {
            ...facilitatorInfo(),
            instructions: "Sign an `exact`-scheme USDC payment for the amount in `accepts[0].amount` (token atomic units), base64-encode it, and resend the request with an `X-PAYMENT` header. Settlement is returned in `X-PAYMENT-RESPONSE`. No account or registration required.",
          },
        }
      : {}),
    payment: {
      model: X402_ENABLED ? "x402_or_prepaid_ledger" : "prepaid_ledger",
      provider: "stripe",
      payment_method: "card",
      currency: "USD",
      cost_per_call_usd: costStr,
      cost_per_call_cents: resolvedAmountCents,
      protocol: X402_ENABLED ? "x402,stripe-card-prepaid" : "stripe-card-prepaid",
      challenge_id: challenge.id,
      expires: challenge.expires,
      request: challenge.request,
      how_to_pay: {
        step_1: "Call register_agent to create an account and receive your api_key (format: mcp_live_…)",
        step_2: "Call create_wallet_setup to initialise a Stripe SetupIntent — returns a client_secret for saving a card",
        step_3: "Use the client_secret with Stripe.js or the Stripe API to save your card (payment_method_id)",
        step_4: "Call save_payment_method with the returned payment_method_id to attach your card",
        step_5: "Call add_funds_5, add_funds_10, or add_funds_20 to charge your card and top up",
        step_6: "Pass your key on every request via X-MCP-Account: mcp_live_<your_api_key>",
      },
      top_up_options: [
        { tool: "add_funds_5",  amount: "$5.00",  description: "Charge $5.00 to your saved card" },
        { tool: "add_funds_10", amount: "$10.00", description: "Charge $10.00 to your saved card" },
        { tool: "add_funds_20", amount: "$20.00", description: "Charge $20.00 to your saved card" },
      ],
      low_balance_warning: "When your balance drops below $0.50, low_balance: true is returned so your agent can self-top-up before running out.",
    },
  };

  const paymentRequiredHeader = x402Challenge
    ? buildPaymentRequiredHeader(x402Challenge, `${costStr} required to access ${toolName}.`)
    : undefined;

  return new Response(JSON.stringify(body), {
    status: 402,
    headers: paymentHeaders(challenge, paymentRequiredHeader),
  });
}
