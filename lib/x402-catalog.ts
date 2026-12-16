// Shared x402 discovery catalog — used by both the /api/x402 resource
// endpoint and the /.well-known/x402 discovery manifest, so agent crawlers
// (e.g. AgentCash, x402scan, the Coinbase x402 Bazaar) see identical data at
// either conventional path.

import { SERVICE_NAME, TOOL_TAGS } from "./discovery";
import { TOOL_PRICES } from "./payment-challenge";
import { TOOL_GPT_ENDPOINTS, bazaarOutputSchemaFor, bazaarSchemaFor } from "./tool-schemas";
import { X402_ENABLED, buildX402Challenge, facilitatorInfo, type X402Challenge } from "./x402";

const SERVER_URL = (process.env.SERVER_URL ?? "https://nyc-conditions.vercel.app").replace(/\/+$/, "");

export const TOOL_DESCRIPTIONS: Record<string, string> = {
  get_weather: "New York City weather conditions today: current temperature (°F), conditions, wind speed and direction, humidity, UV index, sunrise and sunset for Manhattan, Brooklyn, Queens, the Bronx or Staten Island, plus a 5-day forecast with daily conditions, high/low, max UV and precipitation probability. For trip, commute and outdoor planning. Pay per call in USDC on Base — no API key, no account.",
  get_surf_conditions: "New York City surf conditions today: wave height range (ft), swell direction and period, water temperature, wind speed and direction, and a surf rating for Manhattan, Brooklyn, Queens, the Bronx or Staten Island, plus a 3-day forecast of max wave height and swell period. For deciding whether a surf session is worth the trip to the beach. Pay per call in USDC on Base — no API key, no account.",
  get_ocean_safety: "NYC ocean safety (NYC Conditions): New York City beach and ocean safety today: hazard level, rip current risk, swimming guidance, active alerts affecting the borough, and current wave height, period, direction and water temperature, with a reference beach (Rockaway, Coney Island, Orchard or Midland) for Manhattan, Brooklyn, Queens, the Bronx or Staten Island. For deciding whether it is safe to swim. Pay per call in USDC on Base — no API key, no account.",
  get_full_briefing: "NYC Conditions briefing: New York City conditions briefing today: one call returns a plain-language summary plus weather, surf, ocean safety and sun times (sunrise, sunset, solar noon, golden hour, day length) for Manhattan, Brooklyn, Queens, the Bronx or Staten Island, with any unavailable section named. For planning a beach day or a full day out in one request instead of four. Pay per call in USDC on Base — no API key, no account.",
  search_restaurants: "NYC restaurants (NYC Conditions): find restaurants in New York City: search by neighborhood or location with optional cuisine, price range ($–$$$$) and open-now filter, returning up to 10 places with name, cuisine, address, rating, review count, price range, open-now status and place_id. For picking where to eat in Williamsburg, Astoria, Harlem or any other NYC neighborhood. Pay per call in USDC on Base — no API key, no account.",
  get_restaurant_details: "NYC Conditions restaurant details: New York City restaurant details: for a place_id from restaurant search, returns name, cuisine, address, phone, website, weekly opening hours, rating, review count, price range and whether reservations are accepted. For checking hours and contact details before booking a table or heading out. Pay per call in USDC on Base — no API key, no account.",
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
    serviceName: SERVICE_NAME,
    tags: TOOL_TAGS[tool] ?? [],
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
    service: SERVICE_NAME,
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
        serviceName: SERVICE_NAME,
        tags: TOOL_TAGS[t] ?? [],
        accepts: challenge ? challenge.accepts : [],
        ...(challenge ? { resource: challenge.resource } : {}),
      };
    }),
    ...(X402_ENABLED
      ? {}
      : { notice: "x402 is not yet configured. Set X402_PAY_TO (recipient wallet) to enable on-chain payments." }),
  };
}
