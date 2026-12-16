// Single source of truth for paid-tool input schemas.
// Used by ALL_TOOLS (MCP inputSchema) and the OpenAPI requestBody definitions.

const ISLAND_ENUM = ["manhattan", "brooklyn", "queens", "bronx", "staten-island"] as const;

const islandProp = {
  type: "string",
  description: "Location name (e.g. manhattan, brooklyn, queens, bronx, staten-island)",
  enum: [...ISLAND_ENUM],
};

export const sharedAuthHeader = {
  "X-MCP-Account": {
    type: "string",
    required: true,
    pattern: "^mcp_live_",
    description: "Your prepaid API key (format: mcp_live_…). Register via register_agent.",
  },
};

// Inner JSON Schema objects — used as MCP inputSchema directly.
export const TOOL_INPUT_SCHEMAS: Record<string, Record<string, unknown>> = {
  get_weather: {
    type: "object",
    required: ["island"],
    properties: { island: islandProp },
  },
  get_surf_conditions: {
    type: "object",
    required: ["island"],
    properties: { island: islandProp },
  },
  get_ocean_safety: {
    type: "object",
    required: ["island"],
    properties: { island: islandProp },
  },
  get_full_briefing: {
    type: "object",
    required: ["island"],
    properties: { island: islandProp },
  },
  search_restaurants: {
    type: "object",
    required: ["location"],
    properties: {
      location: { type: "string", description: "Location to search (e.g. Williamsburg, Astoria, Harlem)" },
      cuisine:  { type: "string", description: "Cuisine type (e.g. Italian, Japanese, Mexican)" },
      price:    { type: "string", enum: ["$", "$$", "$$$", "$$$$"], description: "Price range" },
      open_now: { type: "boolean", description: "Filter for currently open restaurants" },
    },
  },
  get_restaurant_details: {
    type: "object",
    required: ["place_id"],
    properties: {
      place_id: { type: "string", description: "Google place_id returned from search_restaurants" },
    },
  },
};

// Wraps an inner schema in an OpenAPI requestBody envelope.
export function toRequestBody(toolName: string, required = true) {
  return {
    required,
    content: {
      "application/json": {
        schema: TOOL_INPUT_SCHEMAS[toolName] ?? {
          type: "object",
          description: `Input schema for ${toolName}`,
          properties: {},
        },
      },
    },
  };
}

// MPP Scan's L3 checks expect paid operations to expose a concrete input schema.
// Some scanners do not treat query parameters as enough for paid GET endpoints,
// so this helper places the same JSON Schema directly on the operation too.
export function inputSchema(toolName: string) {
  return TOOL_INPUT_SCHEMAS[toolName] ?? {
    type: "object",
    description: `Input schema for ${toolName}`,
    properties: {},
  };
}

// Public HTTP endpoint for each data tool — the payable x402 resource URLs
// advertised in discovery catalogs and 402 challenges.
export const TOOL_GPT_ENDPOINTS: Record<string, string> = {
  get_weather: "/gpt/weather",
  get_surf_conditions: "/gpt/surf",
  get_ocean_safety: "/gpt/ocean-safety",
  get_full_briefing: "/gpt/briefing",
  search_restaurants: "/gpt/restaurants",
  get_restaurant_details: "/gpt/restaurant",
  get_sun_times: "/gpt/sun-times",
  get_moon_phase: "/gpt/moon-phase",
};

const dateTime = { type: "string", format: "date-time" };

// Output schemas for each data tool, mirroring the literal shape each
// app/gpt/*/route.ts handler returns today. Consumed by the OpenAPI document
// (response schemas); the Bazaar extension advertises TOOL_OUTPUT_EXAMPLES
// instead, since its `info.output` is an example rather than a schema.
export const TOOL_OUTPUT_SCHEMAS: Record<string, Record<string, unknown>> = {
  get_weather: {
    type: "object",
    required: ["island", "temperature_f", "conditions", "wind_mph", "humidity_pct", "uv_index", "forecast", "source", "updated_at"],
    properties: {
      island: { type: "string" },
      temperature_f: { type: "number" },
      conditions: { type: "string", description: "Decoded WMO 4677 weather code" },
      wind_mph: { type: "number" },
      wind_direction_deg: { type: ["number", "null"] },
      humidity_pct: { type: "number" },
      uv_index: { type: ["number", "null"] },
      sunrise: { type: ["string", "null"] },
      sunset: { type: ["string", "null"] },
      forecast: {
        type: "array",
        items: {
          type: "object",
          properties: {
            date: { type: "string", format: "date" },
            conditions: { type: "string" },
            high_f: { type: ["number", "null"] },
            low_f: { type: ["number", "null"] },
            uv_index_max: { type: ["number", "null"] },
            precip_probability_pct: { type: ["number", "null"] },
          },
        },
      },
      source: { type: "string" },
      observed_at: dateTime,
      updated_at: dateTime,
    },
  },
  get_surf_conditions: {
    type: "object",
    required: ["island", "wave_height_ft", "swell_period_s", "rating", "station", "sources", "updated_at"],
    properties: {
      island: { type: "string" },
      wave_height_ft: { type: "object", required: ["min", "max"], properties: { min: { type: "number" }, max: { type: "number" } } },
      face_height_note: { type: "string" },
      swell_direction: { type: ["string", "null"], description: "16-point compass bearing" },
      swell_direction_deg: { type: ["number", "null"] },
      swell_period_s: { type: "number" },
      water_temp_f: { type: ["number", "null"] },
      wind: { type: "object", properties: { speed_mph: { type: ["number", "null"] }, direction: { type: ["string", "null"] } } },
      rating: { type: "string" },
      forecast: { type: "array", items: { type: "object", properties: { date: { type: "string" }, wave_height_max_ft: { type: ["number", "null"] }, swell_period_s: { type: ["number", "null"] } } } },
      station: { type: "string", description: "NDBC station, or the model grid point when no buoy is reporting" },
      observed_at: dateTime,
      sources: { type: "array", items: { type: "string" } },
      updated_at: dateTime,
    },
  },
  get_ocean_safety: {
    type: "object",
    required: ["island", "hazard_level", "rip_current_risk", "active_alerts", "surf", "sources", "updated_at"],
    properties: {
      island: { type: "string" },
      beach_reference: { type: "string" },
      hazard_level: { type: "string", enum: ["low", "moderate", "high", "extreme"] },
      hazard_basis: { type: "string", description: "Which alert or measurement set the hazard level" },
      advisory_flag_equivalent: { type: "string", description: "Derived, not a live reading of a posted county flag" },
      rip_current_risk: { type: "string", enum: ["low", "moderate", "high"] },
      active_alerts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            event: { type: "string" },
            severity: { type: "string" },
            urgency: { type: "string" },
            headline: { type: ["string", "null"] },
            areas: { type: "string" },
            effective: { type: ["string", "null"] },
            expires: { type: ["string", "null"] },
          },
        },
      },
      surf: {
        type: "object",
        properties: {
          wave_height_ft: { type: "number" },
          dominant_period_s: { type: "number" },
          direction: { type: ["string", "null"] },
          water_temp_f: { type: ["number", "null"] },
          station: { type: "string" },
          observed_at: dateTime,
        },
      },
      swimming_conditions: { type: "string" },
      sources: { type: "array", items: { type: "string" } },
      disclaimer: { type: "string" },
      updated_at: dateTime,
    },
  },
  get_sun_times: {
    type: "object",
    required: ["island", "date", "sunrise", "sunset", "solar_noon", "day_length_hours", "timezone"],
    properties: {
      island: { type: "string" },
      date: { type: "string", format: "date" },
      sunrise: { type: "string" },
      sunset: { type: "string" },
      solar_noon: { type: "string" },
      golden_hour_morning: { type: "string" },
      golden_hour_evening: { type: "string" },
      day_length_hours: { type: "number" },
      timezone: { type: "string" },
      source: { type: "string" },
    },
  },
  get_moon_phase: {
    type: "object",
    required: ["date", "phase", "illumination_pct", "days_to_full_moon", "days_to_new_moon", "timezone"],
    properties: {
      date: { type: "string", format: "date" },
      phase: { type: "string" },
      illumination_pct: { type: "number" },
      age_days: { type: "number" },
      days_to_full_moon: { type: "number" },
      days_to_new_moon: { type: "number" },
      timezone: { type: "string" },
      method: { type: "string" },
    },
  },
  get_full_briefing: {
    type: "object",
    required: ["island", "summary", "complete", "updated_at"],
    properties: {
      island: { type: "string" },
      summary: { type: "string" },
      weather: { type: ["object", "null"] },
      surf: { type: ["object", "null"] },
      ocean_safety: { type: ["object", "null"] },
      sun: { type: ["object", "null"] },
      unavailable: { type: "array", items: { type: "string" }, description: "Sections whose upstream failed; empty when complete" },
      complete: { type: "boolean" },
      updated_at: dateTime,
    },
  },
  search_restaurants: {
    type: "object",
    required: ["location", "restaurants", "source", "updated_at"],
    properties: {
      location: { type: "string" },
      cuisine: { type: ["string", "null"] },
      price: { type: ["string", "null"] },
      restaurants: {
        type: "array",
        items: {
          type: "object",
          required: ["place_id", "name"],
          properties: {
            place_id: { type: "string" },
            name: { type: "string" },
            cuisine: { type: ["string", "null"] },
            area: { type: ["string", "null"] },
            rating: { type: ["number", "null"] },
            review_count: { type: ["number", "null"] },
            price_range: { type: ["string", "null"] },
            open_now: { type: ["boolean", "null"] },
          },
        },
      },
      source: { type: "string" },
      updated_at: dateTime,
    },
  },
  get_restaurant_details: {
    type: "object",
    required: ["place_id", "name", "source", "updated_at"],
    properties: {
      place_id: { type: "string" },
      name: { type: ["string", "null"] },
      cuisine: { type: ["string", "null"] },
      address: { type: ["string", "null"] },
      phone: { type: ["string", "null"] },
      website: { type: ["string", "null"] },
      hours: { type: ["string", "null"] },
      rating: { type: ["number", "null"] },
      review_count: { type: ["number", "null"] },
      price_range: { type: ["string", "null"] },
      reservations: { type: ["boolean", "null"] },
      source: { type: "string" },
      updated_at: dateTime,
    },
  },
};

// ── Bazaar discovery extension (extensions.bazaar.info) ──────────────────────
// `info` is a worked example of one call, not a schema: the Bazaar's v2
// discovery validator types `input.queryParams` / `input.body` as maps of
// literal values, and rejects field-definition objects outright
// ("(root).input.queryParams.island: Invalid type. Expected: string, given:
// object"), which drops the resource from the index. Every indexed resource in
// the CDP discovery corpus follows the literal-example form, and `output` is
// `{ type: "json", example }` rather than a schema.
//
// Machine-readable typing (types, enums, required-ness) is not lost — it lives
// in `extensions.bazaar.schema`, which is where the v2 parser looks for it.

// Example request arguments per tool — rendered as query params on GET and as a
// JSON body on POST. Values must be real, working inputs: crawlers replay them.
export const TOOL_INPUT_EXAMPLES: Record<string, Record<string, unknown>> = {
  get_weather: { island: "manhattan" },
  get_surf_conditions: { island: "queens" },
  get_ocean_safety: { island: "brooklyn" },
  get_full_briefing: { island: "manhattan" },
  search_restaurants: { location: "Williamsburg, Brooklyn", cuisine: "Italian", price: "$$", open_now: true },
  // No input example: the only valid place_id values are Google Places IDs
  // handed out by search_restaurants, so any literal here would be stale or
  // invented. The typed, required place_id stays in extensions.bazaar.schema.
  get_restaurant_details: {},
  get_sun_times: { island: "manhattan" },
  get_moon_phase: {},
};

// Example response per tool, matching TOOL_OUTPUT_SCHEMAS field for field.
export const TOOL_OUTPUT_EXAMPLES: Record<string, Record<string, unknown>> = {
  get_weather: {
    island: "manhattan",
    temperature_f: 77,
    conditions: "Mainly clear",
    wind_mph: 7.9,
    wind_direction_deg: 33,
    humidity_pct: 82,
    uv_index: 9.2,
    sunrise: "06:03",
    sunset: "19:12",
    forecast: [{ date: "2026-07-28", conditions: "Light drizzle", high_f: 85.6, low_f: 74, uv_index_max: 9.2, precip_probability_pct: 95 }],
    source: "WeatherAPI.com",
    updated_at: "2026-07-28T18:00:00Z",
  },
  get_surf_conditions: {
    island: "queens",
    wave_height_ft: { min: 6.4, max: 12.9 },
    swell_direction: "E",
    swell_direction_deg: 82,
    swell_period_s: 13,
    water_temp_f: 79.3,
    wind: { speed_mph: 2.8, direction: "NNW" },
    rating: "Excellent — large groundswell",
    station: "44065 (New York Harbor Entrance)",
    sources: ["NOAA NDBC", "WeatherAPI.com Marine"],
    updated_at: "2026-07-28T18:00:00Z",
  },
  get_ocean_safety: {
    island: "brooklyn",
    beach_reference: "Coney Island Beach",
    hazard_level: "extreme",
    hazard_basis: "NWS High Surf Warning in effect for this island.",
    advisory_flag_equivalent: "double red",
    rip_current_risk: "high",
    active_alerts: [{ event: "High Surf Warning", severity: "Moderate", urgency: "Expected", headline: "High Surf Warning issued July 28 by NWS Honolulu HI", areas: "Maui Windward West", effective: "2026-07-28T15:31:00-10:00", expires: "2026-07-29T18:00:00-10:00" }],
    surf: { wave_height_ft: 7.9, dominant_period_s: 11, direction: "NE", water_temp_f: 79.5, station: "51205 (Pauwela)", observed_at: "2026-07-28T17:56:00Z" },
    swimming_conditions: "Life-threatening surf. Stay out of the water and off exposed rocks and jetties.",
    sources: ["NOAA NWS active alerts", "NOAA NDBC"],
    updated_at: "2026-07-28T18:00:00Z",
  },
  get_sun_times: {
    island: "manhattan",
    date: "2026-07-28",
    sunrise: "05:54",
    sunset: "19:03",
    solar_noon: "12:28",
    golden_hour_morning: "05:54–06:54",
    golden_hour_evening: "18:03–19:03",
    day_length_hours: 13.15,
    timezone: "America/New_York",
    source: "WeatherAPI.com",
  },
  get_moon_phase: {
    date: "2026-07-28",
    phase: "Waxing Gibbous",
    illumination_pct: 78.4,
    age_days: 12.1,
    days_to_full_moon: 2.7,
    days_to_new_moon: 17.4,
    timezone: "America/New_York",
  },
  get_full_briefing: {
    island: "manhattan",
    summary: "41°F, mainly clear, wind 7.9 mph. Surf 3.4–6.9 ft at 13s — good — clean groundswell. Ocean hazard: extreme (1 active NWS alert(s)). Sunrise 06:03, sunset 19:12.",
    weather: { temperature_f: 77, conditions: "Mainly clear", wind_mph: 7.9 },
    surf: { rating: "Good — clean groundswell", wave_height_ft: { min: 3.4, max: 6.9 } },
    ocean_safety: { hazard_level: "extreme", rip_current_risk: "high" },
    sun: { sunrise: "06:03", sunset: "19:12" },
    unavailable: [],
    complete: true,
    updated_at: "2026-07-28T18:00:00Z",
  },
  search_restaurants: {
    location: "Williamsburg, Brooklyn",
    cuisine: "Italian",
    price: "$$",
    restaurants: [{ place_id: "ChIJ…", name: "Example Trattoria", cuisine: "Italian restaurant", area: "120 Bedford Ave, Brooklyn, NY 11211", rating: 4.4, review_count: 1820, price_range: "$$", open_now: true }],
    source: "Google Places",
    updated_at: "2026-07-28T18:00:00Z",
  },
  get_restaurant_details: {
    place_id: "ChIJ…",
    name: "Highway Inn Kakaʻako",
    cuisine: "Italian restaurant",
    address: "680 Ala Moana Blvd #105, Honolulu, HI 96813",
    phone: "(808) 954-4955",
    website: "https://myhighwayinn.com/",
    hours: "Monday: 10:00 AM – 8:00 PM; Tuesday: 10:00 AM – 8:00 PM",
    rating: 4.4,
    review_count: 1820,
    price_range: "$$",
    reservations: false,
    source: "Google Places",
    updated_at: "2026-07-28T18:00:00Z",
  },
};

export function bazaarOutputSchemaFor(toolName: string, method: "GET" | "POST" = "GET") {
  const example = TOOL_INPUT_EXAMPLES[toolName] ?? {};
  const hasArgs = Object.keys(example).length > 0;
  const input =
    method === "GET"
      ? // Values stay in their declared JSON type — the v2 parser type-checks
        // each example against extensions.bazaar.schema, so a query param
        // declared boolean must be `true` here, not the string "true", even
        // though it serialises to a string on the wire.
        { type: "http", method, ...(hasArgs ? { queryParams: example } : {}) }
      : { type: "http", method, bodyType: "json", ...(hasArgs ? { body: example } : {}) };

  const outputExample = TOOL_OUTPUT_EXAMPLES[toolName];
  return { input, output: { type: "json", ...(outputExample ? { example: outputExample } : {}) } };
}

// x402 v2 `extensions.bazaar.schema` — a standard JSON Schema describing the
// request input, nested exactly the way x402scan's v2 parser expects:
// { properties: { input: { properties: { queryParams|body: <tool schema> } } } }
export function bazaarSchemaFor(toolName: string, method: "GET" | "POST" = "GET"): Record<string, unknown> {
  const inner = TOOL_INPUT_SCHEMAS[toolName] ?? { type: "object", properties: {} };
  const key = method === "GET" ? "queryParams" : "body";
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      input: {
        type: "object",
        properties: { [key]: inner },
      },
    },
  };
}
