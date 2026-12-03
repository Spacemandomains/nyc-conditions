import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "get_full_briefing",
  amountCents: 10,
  description: "Full New York City conditions briefing. Cost: $0.10 per call.",
  inputSchema: TOOL_INPUT_SCHEMAS.get_full_briefing,
});
