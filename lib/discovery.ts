// Bazaar discovery metadata — serviceName + search tags declared on every
// x402 challenge's `resource` object. Leaders on the Coinbase Bazaar
// declare these in their route config; without them the resource is
// indexed (if at all) with no service identity and no query phrases for
// buyer search to match, so it stays invisible. CDP truncates tags to 5,
// so each list is capped at 5 query phrases buyers actually search.

export const SERVICE_NAME = "NYC Conditions";

export const TOOL_TAGS: Record<string, string[]> = {
  get_weather: ["nyc weather", "new york city weather", "nyc weather forecast", "manhattan weather", "brooklyn weather"],
  get_surf_conditions: ["nyc surf conditions", "rockaway surf", "new york surf report", "coney island surf", "wave height nyc"],
  get_ocean_safety: ["nyc ocean safety", "nyc beach safety", "rip current nyc", "rockaway beach conditions", "swimming conditions nyc"],
  get_full_briefing: ["nyc conditions briefing", "new york city conditions", "nyc beach conditions", "nyc day trip planning"],
  search_restaurants: ["nyc restaurants", "restaurants in new york city", "best restaurants nyc", "nyc dining"],
  get_restaurant_details: ["nyc restaurant details", "restaurant hours nyc", "restaurant phone new york"],
};
