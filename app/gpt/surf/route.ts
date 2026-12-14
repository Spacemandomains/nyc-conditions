import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "get_surf_conditions",
  amountCents: 1,
  description: "New York City surf conditions today: wave height range (ft), swell direction and period, water temperature, wind speed and direction, and a surf rating for Manhattan, Brooklyn, Queens, the Bronx or Staten Island, plus a 3-day forecast of max wave height and swell period. For deciding whether a surf session is worth the trip to the beach. Pay per call in USDC on Base — no API key, no account.",
  inputSchema: TOOL_INPUT_SCHEMAS.get_surf_conditions,
});
