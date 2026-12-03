// Per-location reference data for New York City: coordinates, the NDBC buoy
// that best represents the city's swell window, and a representative
// lifeguarded beach. Every paid tool takes a location argument (the `island`
// field, kept for schema compatibility with the NYC Conditions codebase
// this service was replicated from), so this is what turns that argument
// into a real query instead of a label.

export const ISLANDS = ["manhattan", "brooklyn", "queens", "bronx", "staten-island"] as const;
export type Island = (typeof ISLANDS)[number];

export function normalizeIsland(value: unknown): Island {
  const raw = String(value ?? "manhattan").toLowerCase().trim().replace(/[\s_]+/g, "-");
  const alias: Record<string, Island> = {
    nyc: "manhattan",
    "new-york": "manhattan",
    "new-york-city": "manhattan",
    si: "staten-island",
  };
  const candidate = alias[raw] ?? raw;
  return (ISLANDS as readonly string[]).includes(candidate) ? (candidate as Island) : "manhattan";
}

export interface IslandProfile {
  label: string;
  lat: number;
  lon: number;
  buoy: { id: string; name: string };
  marine: { lat: number; lon: number };
  parkCodes: string[];
  beach: string;
  alertMatch: RegExp;
}

export const ISLAND_PROFILES: Record<Island, IslandProfile> = {
  manhattan: {
    label: "Manhattan",
    lat: 40.7831,
    lon: -73.9712,
    buoy: { id: "44065", name: "New York Harbor Entrance" },
    marine: { lat: 40.55, lon: -73.95 },
    parkCodes: [],
    beach: "Rockaway Beach",
    alertMatch: /manhattan|new york|harlem|central park|hudson river/i,
  },
  brooklyn: {
    label: "Brooklyn",
    lat: 40.6782,
    lon: -73.9442,
    buoy: { id: "44065", name: "New York Harbor Entrance" },
    marine: { lat: 40.5, lon: -73.98 },
    parkCodes: [],
    beach: "Coney Island Beach",
    alertMatch: /brooklyn|kings|coney island|brighton beach/i,
  },
  queens: {
    label: "Queens",
    lat: 40.7282,
    lon: -73.7949,
    buoy: { id: "44065", name: "New York Harbor Entrance" },
    marine: { lat: 40.55, lon: -73.8 },
    parkCodes: [],
    beach: "Rockaway Beach",
    alertMatch: /queens|rockaway|jamaica bay|flushing|astoria/i,
  },
  bronx: {
    label: "Bronx",
    lat: 40.8448,
    lon: -73.8648,
    buoy: { id: "44065", name: "New York Harbor Entrance" },
    marine: { lat: 40.95, lon: -73.65 },
    parkCodes: [],
    beach: "Orchard Beach",
    alertMatch: /bronx|orchard beach|city island/i,
  },
  "staten-island": {
    label: "Staten Island",
    lat: 40.5795,
    lon: -74.1502,
    buoy: { id: "44065", name: "New York Harbor Entrance" },
    marine: { lat: 40.5, lon: -74.02 },
    parkCodes: [],
    beach: "Midland Beach",
    alertMatch: /staten island|richmond/i,
  },
};

export function profileFor(island: Island): IslandProfile {
  return ISLAND_PROFILES[island];
}
