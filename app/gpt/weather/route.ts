import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "get_weather",
  amountCents: 1,
  description: "New York City weather conditions. Cost: $0.01 per call.",
  inputSchema: TOOL_INPUT_SCHEMAS.get_weather,
});
