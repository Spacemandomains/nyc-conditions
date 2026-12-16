import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "get_ocean_safety",
  amountCents: 5,
  description: "NYC ocean safety (NYC Conditions): New York City beach and ocean safety today: hazard level, rip current risk, swimming guidance, active alerts affecting the borough, and current wave height, period, direction and water temperature, with a reference beach (Rockaway, Coney Island, Orchard or Midland) for Manhattan, Brooklyn, Queens, the Bronx or Staten Island. For deciding whether it is safe to swim. Pay per call in USDC on Base — no API key, no account.",
  inputSchema: TOOL_INPUT_SCHEMAS.get_ocean_safety,
});
