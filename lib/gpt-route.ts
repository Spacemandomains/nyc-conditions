// Builds the GET/POST handlers for a /gpt/* tool route.
//
// Every one of these routes ran the same sequence — settle x402, else check the
// prepaid key, else challenge; then read args from the query string on GET and
// the JSON body on POST; then serve. That was duplicated twice per file across
// ten files, which is how the two halves of a route drift apart. It lives here
// once instead.

import { isValidToken } from "./token-store";
import { paymentRequiredResponse } from "./payment-challenge";
import { settleX402 } from "./x402-gate";
import { UpstreamError, fetchToolData } from "./sources";

const UNAUTHORIZED = () =>
  new Response(
    JSON.stringify({ error: "unauthorized", message: "Invalid API key. Register with register_agent at /api/mcp." }),
    { status: 401, headers: { "Content-Type": "application/json" } },
  );

// An upstream failure must never be papered over with invented values: the
// caller has paid, so it gets an honest 502 naming the source that failed.
function upstreamFailure(err: UpstreamError, tool: string): Response {
  console.error(`[${tool}] upstream failure: ${err.message}`);
  return new Response(
    JSON.stringify({
      error: "upstream_unavailable",
      message: `Live data for ${tool} is temporarily unavailable: ${err.message}`,
      tool,
      retryable: true,
    }),
    { status: 502, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
}

export interface PaidRouteConfig {
  toolName: string;
  amountCents: number;
  description: string;
  inputSchema: Record<string, unknown>;
}

async function serve(tool: string, args: Record<string, unknown>, headers: Record<string, string>): Promise<Response> {
  try {
    const data = await fetchToolData(tool, args);
    return Response.json(data, { headers });
  } catch (err) {
    if (err instanceof UpstreamError) return upstreamFailure(err, tool);
    throw err;
  }
}

const queryArgs = (req: Request): Record<string, unknown> => {
  const { searchParams } = new URL(req.url);
  const args: Record<string, unknown> = {};
  for (const [k, v] of searchParams.entries()) args[k] = v === "true" ? true : v === "false" ? false : v;
  return args;
};

const bodyArgs = async (req: Request): Promise<Record<string, unknown>> =>
  ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;

export function paidToolRoute(config: PaidRouteConfig) {
  const challenge = {
    toolName: config.toolName,
    amountCents: config.amountCents,
    description: config.description,
    inputSchema: config.inputSchema,
  };

  const handler = (method: "GET" | "POST") => async (req: Request): Promise<Response> => {
    const x402 = await settleX402(req, config.toolName);
    if (!x402.ok) return x402.response;

    if (!x402.paid) {
      const auth = req.headers.get("X-MCP-Account") ?? req.headers.get("Authorization");
      if (!auth) return paymentRequiredResponse({ ...challenge, method });
      if (!(await isValidToken(auth))) return UNAUTHORIZED();
    }

    const args = method === "GET" ? queryArgs(req) : await bodyArgs(req);
    return serve(config.toolName, args, x402.headers);
  };

  return { GET: handler("GET"), POST: handler("POST") };
}

// Free tools: no payment, same live data path.
export function freeToolRoute(toolName: string) {
  const handler = (method: "GET" | "POST") => async (req: Request): Promise<Response> => {
    const args = method === "GET" ? queryArgs(req) : await bodyArgs(req);
    return serve(toolName, args, {});
  };
  return { GET: handler("GET"), POST: handler("POST") };
}
