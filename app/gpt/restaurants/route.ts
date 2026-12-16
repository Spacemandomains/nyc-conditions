import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "search_restaurants",
  amountCents: 5,
  description: "NYC restaurants (NYC Conditions): find restaurants in New York City: search by neighborhood or location with optional cuisine, price range ($–$$$$) and open-now filter, returning up to 10 places with name, cuisine, address, rating, review count, price range, open-now status and place_id. For picking where to eat in Williamsburg, Astoria, Harlem or any other NYC neighborhood. Pay per call in USDC on Base — no API key, no account.",
  inputSchema: TOOL_INPUT_SCHEMAS.search_restaurants,
});
