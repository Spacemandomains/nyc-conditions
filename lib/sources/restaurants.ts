// Restaurant search and details from the Google Places API (New).
// Requires GOOGLE_MAPS_API_KEY. Places bills per request, so both calls use a
// field mask to request only what the tool's output schema returns.

import { UpstreamError, cached, fetchJson } from "./fetch";

const SOURCE = "Google Places";
const TTL_SECONDS = 600;

export function placesConfigured(): boolean {
  return (process.env.GOOGLE_MAPS_API_KEY ?? "").length > 0;
}

const PRICE_LEVELS: Record<string, string> = {
  PRICE_LEVEL_INEXPENSIVE: "$",
  PRICE_LEVEL_MODERATE: "$$",
  PRICE_LEVEL_EXPENSIVE: "$$$",
  PRICE_LEVEL_VERY_EXPENSIVE: "$$$$",
};
const PRICE_TO_LEVEL: Record<string, string> = Object.fromEntries(
  Object.entries(PRICE_LEVELS).map(([k, v]) => [v, k]),
);

interface PlacesSearchResponse {
  places?: Array<{
    id: string;
    displayName?: { text: string };
    formattedAddress?: string;
    rating?: number;
    userRatingCount?: number;
    priceLevel?: string;
    primaryTypeDisplayName?: { text: string };
    currentOpeningHours?: { openNow?: boolean };
  }>;
}

export interface RestaurantSummary {
  place_id: string;
  name: string;
  cuisine: string | null;
  area: string | null;
  rating: number | null;
  review_count: number | null;
  price_range: string | null;
  open_now: boolean | null;
}

async function postPlaces<T>(url: string, body: unknown, fieldMask: string): Promise<T> {
  const key = process.env.GOOGLE_MAPS_API_KEY ?? "";
  if (!key) throw new UpstreamError(SOURCE, "GOOGLE_MAPS_API_KEY is not configured");

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": fieldMask,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    throw new UpstreamError(SOURCE, (err as Error).message);
  }
  if (!res.ok) throw new UpstreamError(SOURCE, `returned ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
  return (await res.json()) as T;
}

export async function searchRestaurants(opts: {
  location: string;
  cuisine?: string;
  price?: string;
  openNow?: boolean;
}): Promise<{ location: string; cuisine: string | null; price: string | null; restaurants: RestaurantSummary[]; source: string; updated_at: string }> {
  const query = [opts.cuisine, "restaurants in", opts.location, "New York City"].filter(Boolean).join(" ");
  const body: Record<string, unknown> = { textQuery: query, maxResultCount: 10 };
  if (opts.openNow) body.openNow = true;
  if (opts.price && PRICE_TO_LEVEL[opts.price]) body.priceLevels = [PRICE_TO_LEVEL[opts.price]];

  const fieldMask = [
    "places.id",
    "places.displayName",
    "places.formattedAddress",
    "places.rating",
    "places.userRatingCount",
    "places.priceLevel",
    "places.primaryTypeDisplayName",
    "places.currentOpeningHours.openNow",
  ].join(",");

  const cacheKey = `places:search:${query}:${opts.price ?? ""}:${opts.openNow ? "open" : ""}`;
  const data = await cached(cacheKey, TTL_SECONDS, () =>
    postPlaces<PlacesSearchResponse>("https://places.googleapis.com/v1/places:searchText", body, fieldMask),
  );

  const restaurants: RestaurantSummary[] = (data.places ?? []).map((p) => ({
    place_id: p.id,
    name: p.displayName?.text ?? "Unknown",
    cuisine: p.primaryTypeDisplayName?.text ?? null,
    // Neighborhood is not a Places field; the address line is the closest
    // honest stand-in for "area".
    area: p.formattedAddress ?? null,
    rating: p.rating ?? null,
    review_count: p.userRatingCount ?? null,
    price_range: p.priceLevel ? (PRICE_LEVELS[p.priceLevel] ?? null) : null,
    open_now: p.currentOpeningHours?.openNow ?? null,
  }));

  return {
    location: opts.location,
    cuisine: opts.cuisine ?? null,
    price: opts.price ?? null,
    restaurants,
    source: SOURCE,
    updated_at: new Date().toISOString(),
  };
}

interface PlaceDetailsResponse {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  websiteUri?: string;
  primaryTypeDisplayName?: { text: string };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  reservable?: boolean;
}

export async function getRestaurantDetails(placeId: string) {
  const fieldMask = [
    "id",
    "displayName",
    "formattedAddress",
    "nationalPhoneNumber",
    "rating",
    "userRatingCount",
    "priceLevel",
    "websiteUri",
    "primaryTypeDisplayName",
    "regularOpeningHours.weekdayDescriptions",
    "reservable",
  ].join(",");

  const key = process.env.GOOGLE_MAPS_API_KEY ?? "";
  if (!key) throw new UpstreamError(SOURCE, "GOOGLE_MAPS_API_KEY is not configured");

  const data = await cached(`places:details:${placeId}`, TTL_SECONDS, async () => {
    let res: Response;
    try {
      res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
        headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": fieldMask },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new UpstreamError(SOURCE, (err as Error).message);
    }
    if (!res.ok) throw new UpstreamError(SOURCE, `returned ${res.status}`, res.status);
    return (await res.json()) as PlaceDetailsResponse;
  });

  return {
    place_id: data.id,
    name: data.displayName?.text ?? null,
    cuisine: data.primaryTypeDisplayName?.text ?? null,
    address: data.formattedAddress ?? null,
    phone: data.nationalPhoneNumber ?? null,
    website: data.websiteUri ?? null,
    hours: data.regularOpeningHours?.weekdayDescriptions?.join("; ") ?? null,
    rating: data.rating ?? null,
    review_count: data.userRatingCount ?? null,
    price_range: data.priceLevel ? (PRICE_LEVELS[data.priceLevel] ?? null) : null,
    reservations: data.reservable ?? null,
    source: SOURCE,
    updated_at: new Date().toISOString(),
  };
}
