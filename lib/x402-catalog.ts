// Shared x402 discovery catalog — used by both the /api/x402 resource
// endpoint and the /.well-known/x402 discovery manifest, so agent crawlers
// (e.g. AgentCash, x402scan, the Coinbase x402 Bazaar) see identical data at
// either conventional path.

import { TOOL_PRICES } from "./payment-challenge";
import { TOOL_GPT_ENDPOINTS, bazaarOutputSchemaFor, bazaarSchemaFor } from "./tool-schemas";
import { X402_ENABLED, buildX402Challenge, facilitatorInfo, type X402Challenge } from "./x402";

const SERVER_URL = (process.env.SERVER_URL ?? "https://nyc-conditions.vercel.app").replace(/\/+$/, "");

export const TOOL_DESCRIPTIONS: Record<string, string> = {
  get_weather: "5-day New York City forecast, UV index, wind, sunrise/sunset.",
  get_surf_conditions: "Wave height, period, direction + 3-day surf forecast.",
  get_ocean_safety: "Box jellyfish, rip currents, NOAA marine alerts.",
  get_full_briefing: "All five data sources combined — best value.",
  search_restaurants: "Find restaurants by location, cuisine, price, open-now.",
  get_restaurant_details: "Full hours, reviews, photos for a restaurant.",
};

// Canonical payable resource for a tool: its live /gpt/* endpoint, which
// serves real data and settles X-PAYMENT directly. Tools without a public
// endpoint fall back to the /api/x402?tool= payable route.
export function x402ResourceUrl(tool: string): string {
  const gptPath = TOOL_GPT_ENDPOINTS[tool];
  return gptPath ? `${SERVER_URL}${gptPath}` : `${SERVER_URL}/api/x402?tool=${tool}`;
}

// Full x402 v2 challenge (accepts + resource + bazaar extension parts) for a
// tool — the single source of truth consumed by every 402-issuing route.
// `method` must match the HTTP method of the request being challenged (the
// static discovery catalog has no request to match, so it defaults to GET —
// the canonical shape for /gpt/* resources).
export function x402ChallengeFor(tool: string, resourceUrl?: string, method: "GET" | "POST" = "GET"): X402Challenge {
  return buildX402Challenge({
    priceUsd: TOOL_PRICES[tool],
    resource: resourceUrl ?? x402ResourceUrl(tool),
    description: TOOL_DESCRIPTIONS[tool] ?? `NYC Conditions tool: ${tool}.`,
    bazaarInfo: bazaarOutputSchemaFor(tool, method),
    bazaarSchema: bazaarSchemaFor(tool, method),
  });
}

export function buildX402Catalog() {
  const paidTools = Object.keys(TOOL_PRICES);
  return {
    x402Version: 2,
    // x402scan's /.well-known/x402 compatibility shape: `version` + a
    // `resources` array of plain endpoint URLs. Richer per-tool metadata
    // (prices, accepts, schemas) lives under `tools` below.
    version: 2,
    service: "NYC Conditions",
    mcp_endpoint: `${SERVER_URL}/api/mcp`,
    x402: facilitatorInfo(),
    enabled: X402_ENABLED,
    resources: paidTools.map((t) => x402ResourceUrl(t)),
    tools: paidTools.map((t) => {
      const challenge = X402_ENABLED ? x402ChallengeFor(t) : null;
      return {
        tool: t,
        endpoint: x402ResourceUrl(t),
        priceUsd: TOOL_PRICES[t],
        description: TOOL_DESCRIPTIONS[t] ?? null,
        accepts: challenge ? challenge.accepts : [],
        ...(challenge ? { resource: challenge.resource } : {}),
      };
    }),
    ...(X402_ENABLED
      ? {}
      : { notice: "x402 is not yet configured. Set X402_PAY_TO (recipient wallet) to enable on-chain payments." }),
  };
}
