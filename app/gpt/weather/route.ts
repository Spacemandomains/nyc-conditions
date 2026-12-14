import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "get_weather",
  amountCents: 1,
  description: "New York City weather conditions today: current temperature (°F), conditions, wind speed and direction, humidity, UV index, sunrise and sunset for Manhattan, Brooklyn, Queens, the Bronx or Staten Island, plus a 5-day forecast with daily conditions, high/low, max UV and precipitation probability. For trip, commute and outdoor planning. Pay per call in USDC on Base — no API key, no account.",
  inputSchema: TOOL_INPUT_SCHEMAS.get_weather,
});
