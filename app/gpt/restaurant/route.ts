import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "get_restaurant_details",
  amountCents: 2,
  description: "New York City restaurant details. Cost: $0.02 per call.",
  inputSchema: TOOL_INPUT_SCHEMAS.get_restaurant_details,
});
