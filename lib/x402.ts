// x402 payment protocol (v2) — server-side helpers.
//
// Lets AI agents pay for tools on-chain with USDC using the `exact` EVM scheme,
// so this API is discoverable and payable on agentic marketplaces (e.g. the
// Coinbase x402 Bazaar and x402scan). Runs alongside the existing Stripe
// prepaid rail.
//
// Flow: client requests a paid resource → server replies 402 with an `accepts`
// list of PaymentRequirements → client signs a payment and resends it in the
// `X-PAYMENT` header → server verifies + settles via a facilitator and serves
// the resource, echoing settlement in the `X-PAYMENT-RESPONSE` header.
//
// x402 v2 wire format (x402scan.com/discovery/spec — v1 is rejected with
// "x402 v1 response detected — migrate to v2 spec"):
//   - accepts[].amount        — token atomic units (v1 called it maxAmountRequired)
//   - accepts[].network       — CAIP-2 identifier (e.g. "eip155:8453"), not "base"
//   - resource {url,description,mimeType,serviceName,tags} — top-level object
//     (v1 kept these inside each accept); serviceName + tags are what Bazaar
//     search indexes, so every challenge must declare them
//   - extensions.bazaar.{info,schema}     — input/output schemas (v1 used accepts[].outputSchema)

export type X402Network = "base" | "base-sepolia";

// USDC token config per network (address + EIP-712 domain used by the `exact` scheme).
const USDC: Record<X402Network, { address: string; name: string; version: string }> = {
  base: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", name: "USD Coin", version: "2" },
  "base-sepolia": { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", name: "USDC", version: "2" },
};

// x402 v2 requires `network` in CAIP-2 form (namespace:reference). The
// challenge and the facilitator verify/settle must use the same value, since
// the client signs a payment against exactly what we advertised.
const CAIP2_NETWORK: Record<X402Network, string> = {
  base: "eip155:8453",
  "base-sepolia": "eip155:84532",
};

const USDC_DECIMALS = 6;

import { createCdpAuthHeaders } from "@coinbase/x402";

export const X402_VERSION = 2;
export const X402_NETWORK = ((process.env.X402_NETWORK as X402Network) || "base-sepolia") as X402Network;
// CAIP-2 identifier for the active network — the value emitted in every x402 v2
// `network` field (challenge accepts, facilitator calls, discovery metadata).
export const X402_NETWORK_CAIP2 = CAIP2_NETWORK[X402_NETWORK];
export const X402_PAY_TO = process.env.X402_PAY_TO ?? "";
// x402 is advertised/accepted only once a recipient wallet is configured.
export const X402_ENABLED = X402_PAY_TO.length > 0;

// Facilitator selection:
//   1. An explicit X402_FACILITATOR_URL always wins (no auth attached).
//   2. Otherwise, when CDP API keys are present, settle through Coinbase's
//      authenticated CDP facilitator — required for Base mainnet.
//   3. Otherwise fall back to the public testnet facilitator (Base Sepolia).
const CDP_API_KEY_ID = process.env.CDP_API_KEY_ID ?? "";
const CDP_API_KEY_SECRET = process.env.CDP_API_KEY_SECRET ?? "";
const CDP_FACILITATOR_URL = "https://api.cdp.coinbase.com/platform/v2/x402";
const FACILITATOR_OVERRIDE = process.env.X402_FACILITATOR_URL?.replace(/\/+$/, "");
const CDP_KEYS_PRESENT = CDP_API_KEY_ID.length > 0 && CDP_API_KEY_SECRET.length > 0;

const USE_CDP = !FACILITATOR_OVERRIDE && CDP_KEYS_PRESENT;
export const X402_FACILITATOR_URL = FACILITATOR_OVERRIDE ?? (USE_CDP ? CDP_FACILITATOR_URL : "https://x402.org/facilitator");

// Generates fresh, request-bound CDP auth headers (Bearer JWT + correlation) per call.
const cdpAuthHeaders = USE_CDP ? createCdpAuthHeaders(CDP_API_KEY_ID, CDP_API_KEY_SECRET) : undefined;
// Base mainnet can only settle through the authenticated CDP facilitator.
const SETTLEMENT_READY = X402_NETWORK === "base" ? USE_CDP : true;

// One entry of the v2 `accepts` array. v2 deliberately keeps this minimal:
// resource metadata lives in the body-level `resource` object and IO schemas
// live in `extensions.bazaar`, not here.
export interface PaymentRequirements {
  scheme: "exact";
  network: string; // CAIP-2 identifier, e.g. "eip155:8453"
  amount: string; // token atomic units of `asset` (USDC: $0.01 => "10000")
  payTo: string;
  maxTimeoutSeconds: number;
  asset: string;
  extra: { name: string; version: string }; // EIP-712 domain for `exact` signing
}

// Body-level resource metadata (v2 moved this out of each accepts entry).
export interface X402ResourceInfo {
  url: string;
  description: string;
  mimeType: string;
  // Bazaar discovery identity + buyer search phrases (CDP keeps max 5 tags).
  serviceName?: string;
  tags?: string[];
}

// Everything needed to issue (and later settle against) one 402 challenge.
export interface X402Challenge {
  accepts: PaymentRequirements[];
  resource: X402ResourceInfo;
  // extensions.bazaar.info — typed HTTP request structure + example output:
  // { input: { type: "http", method, queryParams?/bodyFields? }, output }
  bazaarInfo?: { input: unknown; output?: unknown };
  // extensions.bazaar.schema — JSON Schema for the input, keyed as
  // { properties: { input: { properties: { queryParams|body: <schema> } } } }
  bazaarSchema?: Record<string, unknown>;
}

export interface VerifyResult {
  isValid: boolean;
  invalidReason?: string;
  payer?: string;
}

export interface SettleResult {
  success: boolean;
  errorReason?: string;
  transaction?: string;
  network?: string;
  payer?: string;
}

export function usdToAtomic(usd: number): string {
  return BigInt(Math.round(usd * 10 ** USDC_DECIMALS)).toString();
}

export function buildPaymentRequirements(opts: { priceUsd: number }): PaymentRequirements {
  const usdc = USDC[X402_NETWORK];
  return {
    scheme: "exact",
    network: X402_NETWORK_CAIP2,
    amount: usdToAtomic(opts.priceUsd),
    payTo: X402_PAY_TO,
    maxTimeoutSeconds: 60,
    asset: usdc.address,
    extra: { name: usdc.name, version: usdc.version },
  };
}

export function buildX402Challenge(opts: {
  priceUsd: number;
  resource: string;
  description: string;
  mimeType?: string;
  serviceName?: string;
  tags?: string[];
  bazaarInfo?: { input: unknown; output?: unknown };
  bazaarSchema?: Record<string, unknown>;
}): X402Challenge {
  return {
    accepts: [buildPaymentRequirements({ priceUsd: opts.priceUsd })],
    resource: {
      url: opts.resource,
      description: opts.description,
      mimeType: opts.mimeType ?? "application/json",
      ...(opts.serviceName ? { serviceName: opts.serviceName } : {}),
      ...(opts.tags?.length ? { tags: opts.tags.slice(0, 5) } : {}),
    },
    ...(opts.bazaarInfo ? { bazaarInfo: opts.bazaarInfo } : {}),
    ...(opts.bazaarSchema ? { bazaarSchema: opts.bazaarSchema } : {}),
  };
}

// Full x402 v2 402 body for a challenge.
export function build402Body(challenge: X402Challenge, error = "X-PAYMENT header is required to access this resource.") {
  return {
    x402Version: X402_VERSION,
    error,
    accepts: challenge.accepts,
    resource: challenge.resource,
    ...(challenge.bazaarInfo
      ? {
          extensions: {
            bazaar: {
              info: challenge.bazaarInfo,
              ...(challenge.bazaarSchema ? { schema: challenge.bazaarSchema } : {}),
            },
          },
        }
      : {}),
  };
}

// `PAYMENT-REQUIRED` header value: the protocol payload only (x402Version,
// resource, accepts, extensions.bazaar) — no payment_options, challenges, or
// how-to-pay copy, which stay in the JSON body for humans/agents that want
// more context.
//
// The bazaar extension has to be here, not just in the body: validators and
// indexers (agentic.market, x402scan, the Bazaar crawler) parse this header
// in preference to the body when it is present, and reject a resource whose
// header carries no `extensions.bazaar` ("no bazaar discovery extension
// found"). Encoded size stays under ~3 KB per tool, well inside the ~16 KB
// header budget most HTTP clients enforce.
const PAYMENT_REQUIRED_HEADER_WARN_BYTES = 8 * 1024;

export function buildPaymentRequiredHeader(challenge: X402Challenge, error = "Payment required"): string {
  const encoded = Buffer.from(JSON.stringify(build402Body(challenge, error)), "utf8").toString("base64");
  if (encoded.length > PAYMENT_REQUIRED_HEADER_WARN_BYTES) {
    console.error(`PAYMENT-REQUIRED header exceeds ${PAYMENT_REQUIRED_HEADER_WARN_BYTES} bytes (${encoded.length}) for resource ${challenge.resource.url}`);
  }
  return encoded;
}

// x402 v2 carries the signed PaymentPayload in `PAYMENT-SIGNATURE`; v1 named it
// `X-PAYMENT`, which is still what the published client libraries send. Accept
// either, preferring the v2 name — a payer we ignore is a payer who re-receives
// a 402 forever, and their settlement is what registers this resource with the
// facilitator's discovery index.
export function readPaymentHeader(headers: Headers): string | null {
  return headers.get("PAYMENT-SIGNATURE") ?? headers.get("X-PAYMENT");
}

export function decodePaymentHeader(header: string): unknown | null {
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

export function encodeSettlementHeader(settle: SettleResult): string {
  return Buffer.from(JSON.stringify(settle), "utf8").toString("base64");
}

async function facilitatorPost<T>(endpoint: "verify" | "settle", payload: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cdpAuthHeaders) {
    const authed = await cdpAuthHeaders();
    Object.assign(headers, authed[endpoint]);
  }
  const res = await fetch(`${X402_FACILITATOR_URL}/${endpoint}`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`x402 facilitator /${endpoint} returned ${res.status}: ${detail}`);
  }
  return (await res.json()) as T;
}

export function verifyPayment(paymentPayload: unknown, requirements: PaymentRequirements): Promise<VerifyResult> {
  return facilitatorPost<VerifyResult>("verify", {
    x402Version: X402_VERSION,
    paymentPayload,
    paymentRequirements: requirements,
  });
}

export function settlePayment(paymentPayload: unknown, requirements: PaymentRequirements): Promise<SettleResult> {
  return facilitatorPost<SettleResult>("settle", {
    x402Version: X402_VERSION,
    paymentPayload,
    paymentRequirements: requirements,
  });
}

export type SettleOutcome =
  | { paid: true; settlementHeader: string; payer?: string }
  | { paid: false; status: 402; body: ReturnType<typeof build402Body>; reason: string };

// Verify + settle a single paid request from its `X-PAYMENT` header.
// Returns a `paid: true` outcome (with the X-PAYMENT-RESPONSE header value) on
// success, or a `paid: false` outcome carrying a ready-to-send v2 402 body.
export async function settleFromHeader(opts: {
  paymentHeader: string | null;
  challenge: X402Challenge;
}): Promise<SettleOutcome> {
  const { challenge } = opts;
  const requirements = challenge.accepts[0];

  if (!opts.paymentHeader) {
    return { paid: false, status: 402, body: build402Body(challenge), reason: "missing_payment_header" };
  }

  const payload = decodePaymentHeader(opts.paymentHeader);
  if (!payload) {
    return { paid: false, status: 402, body: build402Body(challenge, "X-PAYMENT header is malformed (expected base64-encoded JSON)."), reason: "malformed_payment_header" };
  }

  let verification: VerifyResult;
  try {
    verification = await verifyPayment(payload, requirements);
  } catch (err) {
    return { paid: false, status: 402, body: build402Body(challenge, `Payment verification failed: ${(err as Error).message}`), reason: "verify_error" };
  }

  if (!verification.isValid) {
    return { paid: false, status: 402, body: build402Body(challenge, `Payment invalid: ${verification.invalidReason ?? "unknown"}`), reason: "invalid_payment" };
  }

  let settlement: SettleResult;
  try {
    settlement = await settlePayment(payload, requirements);
  } catch (err) {
    return { paid: false, status: 402, body: build402Body(challenge, `Payment settlement failed: ${(err as Error).message}`), reason: "settle_error" };
  }

  if (!settlement.success) {
    return { paid: false, status: 402, body: build402Body(challenge, `Payment settlement rejected: ${settlement.errorReason ?? "unknown"}`), reason: "settlement_rejected" };
  }

  return { paid: true, settlementHeader: encodeSettlementHeader(settlement), payer: settlement.payer ?? verification.payer };
}

export function facilitatorInfo() {
  return {
    enabled: X402_ENABLED,
    version: X402_VERSION,
    scheme: "exact" as const,
    network: X402_NETWORK_CAIP2,
    payTo: X402_PAY_TO || null,
    asset: USDC[X402_NETWORK].address,
    assetName: USDC[X402_NETWORK].name,
    facilitator: X402_FACILITATOR_URL,
    facilitatorMode: USE_CDP ? "cdp" : "public",
    // false on Base mainnet until CDP API keys are configured (settlement would fail).
    settlementReady: SETTLEMENT_READY,
  };
}
