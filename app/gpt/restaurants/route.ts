import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "search_restaurants",
  amountCents: 5,
  description: "New York City restaurant search. Cost: $0.05 per call.",
  inputSchema: TOOL_INPUT_SCHEMAS.search_restaurants,
});
