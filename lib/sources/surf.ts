// Surf conditions: measured buoy swell plus the modelled short-range outlook,
// with the wind that decides whether that swell is actually surfable.

import { getSwell, getMarineDaily, compassPoint } from "./marine";
import { getWindNow } from "./weather";
import { UpstreamError } from "./fetch";
import type { IslandProfile } from "./islands";

const MARINE_MODEL = "WeatherAPI.com Marine";

export interface SurfForecastDay {
  date: string;
  wave_height_max_ft: number | null;
  swell_period_s: number | null;
}

export interface SurfConditions {
  island: string;
  wave_height_ft: { min: number; max: number };
  face_height_note: string;
  swell_direction: string | null;
  swell_direction_deg: number | null;
  swell_period_s: number;
  water_temp_f: number | null;
  wind: { speed_mph: number | null; direction: string | null };
  rating: string;
  forecast: SurfForecastDay[];
  station: string;
  observed_at: string;
  sources: string[];
  updated_at: string;
}

// Long-period groundswell is what produces quality surf; short-period windswell
// of the same height is not equivalent, so period drives the rating alongside
// size, and onshore wind pulls it back down.
function rate(heightFt: number, periodS: number, windMph: number | null): string {
  if (heightFt < 1) return "Flat";
  const blownOut = windMph != null && windMph > 20;
  if (blownOut) return "Poor — blown out";
  if (periodS >= 12 && heightFt >= 3) return heightFt >= 8 ? "Excellent — large groundswell" : "Good — clean groundswell";
  if (periodS >= 10 && heightFt >= 2) return "Fair";
  if (heightFt >= 6) return "Rough — large windswell";
  return "Poor — small or short-period";
}

export async function getSurfConditions(island: string, profile: IslandProfile): Promise<SurfConditions> {
  const [swell, daily, wind] = await Promise.all([
    getSwell(profile),
    // Modelled outlook and wind are enrichments: omit them rather than fail
    // the whole response when WeatherAPI/NWS is unavailable.
    getMarineDaily(profile).catch(() => null),
    getWindNow(profile),
  ]);

  if (!swell) throw new UpstreamError("surf", "no swell reading available from buoy or model");

  const windMph = wind.speed_mph;
  const h = swell.wave_height_ft;
  const forecast: SurfForecastDay[] = daily ?? [];

  const sources = [swell.source];
  if (forecast.length && !sources.includes(MARINE_MODEL)) sources.push(MARINE_MODEL);
  if (wind.source && windMph != null && !sources.includes(wind.source)) sources.push(wind.source);

  return {
    island,
    // Buoys report significant wave height — the mean of the highest third.
    // Individual sets run larger, so a range is more honest than a point value.
    wave_height_ft: { min: Number((h * 0.7).toFixed(1)), max: Number((h * 1.4).toFixed(1)) },
    face_height_note:
      "Open-ocean significant wave height from NDBC. Face heights at the beach are typically lower than open-ocean figures, depending on the break.",
    swell_direction: compassPoint(swell.mean_direction_deg),
    swell_direction_deg: swell.mean_direction_deg,
    swell_period_s: swell.dominant_period_s,
    water_temp_f: swell.water_temp_f,
    wind: {
      speed_mph: windMph == null ? null : Number(windMph.toFixed(1)),
      direction: compassPoint(wind.direction_deg),
    },
    rating: rate(h, swell.dominant_period_s, windMph),
    forecast,
    station: swell.station,
    observed_at: swell.observed_at,
    sources,
    updated_at: new Date().toISOString(),
  };
}
