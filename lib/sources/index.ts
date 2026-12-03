// Single entry point for tool data, shared by the MCP route and every /gpt/*
// route so the two surfaces cannot drift apart.

import { UpstreamError, settleAll } from "./fetch";
import { normalizeIsland, profileFor } from "./islands";
import { getMoonPhase } from "./moon";
import { getOceanSafety } from "./ocean";
import { getRestaurantDetails, searchRestaurants } from "./restaurants";
import { getSurfConditions } from "./surf";
import { getSunTimes, getWeather } from "./weather";

export { UpstreamError } from "./fetch";

type Args = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// The briefing fans out across every upstream. One dead source degrades its own
// section instead of failing the call, and `unavailable` names what is missing
// so the response is never silently partial.
async function getBriefing(island: string) {
  const profile = profileFor(normalizeIsland(island));

  const results = await settleAll({
    weather: getWeather(island, profile),
    surf: getSurfConditions(island, profile),
    ocean_safety: getOceanSafety(island, profile),
    sun: getSunTimes(island, profile),
  });

  const { weather, surf, ocean_safety, sun, failures } = results;

  const summary = [
    weather ? `${weather.temperature_f}°F, ${weather.conditions.toLowerCase()}, wind ${weather.wind_mph} mph.` : null,
    surf ? `Surf ${surf.wave_height_ft.min}–${surf.wave_height_ft.max} ft at ${surf.swell_period_s}s — ${surf.rating.toLowerCase()}.` : null,
    ocean_safety ? `Ocean hazard: ${ocean_safety.hazard_level} (${ocean_safety.active_alerts.length} active NWS alert(s)).` : null,
    sun ? `Sunrise ${sun.sunrise}, sunset ${sun.sunset}.` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    island,
    summary: summary || "No upstream data available for this briefing.",
    weather,
    surf,
    ocean_safety,
    sun,
    unavailable: failures,
    complete: failures.length === 0,
    updated_at: new Date().toISOString(),
  };
}

// Returns live data for a tool, or throws UpstreamError when the upstream that
// backs it is unreachable or unconfigured. Callers must not substitute
// placeholder values — a paid response has to be real or an honest error.
export async function fetchToolData(tool: string, args: Args): Promise<unknown> {
  const islandArg = str(args.island) ?? "manhattan";
  const island = normalizeIsland(islandArg);
  const profile = profileFor(island);

  switch (tool) {
    case "get_weather":
      return getWeather(island, profile);

    case "get_surf_conditions":
      return getSurfConditions(island, profile);

    case "get_ocean_safety":
      return getOceanSafety(island, profile);



    case "get_full_briefing":
      return getBriefing(island);

    case "get_sun_times":
      return getSunTimes(island, profile, str(args.date));

    case "get_moon_phase":
      return getMoonPhase(str(args.date));

    case "search_restaurants": {
      const location = str(args.location);
      if (!location) throw new UpstreamError("input", "location is required");
      return searchRestaurants({
        location,
        cuisine: str(args.cuisine),
        price: str(args.price),
        openNow: args.open_now === true,
      });
    }

    case "get_restaurant_details": {
      const placeId = str(args.place_id);
      if (!placeId) throw new UpstreamError("input", "place_id is required");
      return getRestaurantDetails(placeId);
    }

    default:
      throw new UpstreamError("dispatch", `No data source wired for tool: ${tool}`);
  }
}
