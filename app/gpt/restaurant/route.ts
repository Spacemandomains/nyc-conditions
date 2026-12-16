import { paidToolRoute } from "@/lib/gpt-route";
import { TOOL_INPUT_SCHEMAS } from "@/lib/tool-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = paidToolRoute({
  toolName: "get_restaurant_details",
  amountCents: 2,
  description: "NYC Conditions restaurant details: New York City restaurant details: for a place_id from restaurant search, returns name, cuisine, address, phone, website, weekly opening hours, rating, review count, price range and whether reservations are accepted. For checking hours and contact details before booking a table or heading out. Pay per call in USDC on Base — no API key, no account.",
  inputSchema: TOOL_INPUT_SCHEMAS.get_restaurant_details,
});
