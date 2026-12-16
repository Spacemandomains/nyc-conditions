import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "get_full_briefing",
  amountCents: 10,
  description: "NYC Conditions briefing: New York City conditions briefing today: one call returns a plain-language summary plus weather, surf, ocean safety and sun times (sunrise, sunset, solar noon, golden hour, day length) for Manhattan, Brooklyn, Queens, the Bronx or Staten Island, with any unavailable section named. For planning a beach day or a full day out in one request instead of four. Pay per call in USDC on Base — no API key, no account.",
  inputSchema: TOOL_INPUT_SCHEMAS.get_full_briefing,
});
