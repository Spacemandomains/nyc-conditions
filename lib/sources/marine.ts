// Ocean conditions:
//   - NDBC realtime2 buoy observations — actual measured swell, ~30 min cadence
//   - NWS api.weather.gov active alerts — official surf/marine warnings
//   - WeatherAPI.com Marine — modelled swell backing the buoy up when a
//     station drops out (only when WEATHERAPI_API_KEY is set and under cap)

import { UpstreamError, cached, fetchJson, fetchText } from "./fetch";
import { weatherApiKey } from "./weather";
import type { IslandProfile } from "./islands";

const NDBC = "NOAA NDBC";
const NWS = "NOAA NWS";
const MARINE_MODEL = "WeatherAPI.com Marine";

const M_TO_FT = 3.28084;

export interface SwellReading {
  wave_height_ft: number;
  dominant_period_s: number;
  mean_direction_deg: number | null;
  water_temp_f: number | null;
  observed_at: string;
  station: string;
  source: string;
}

// NDBC realtime2 is fixed-width text: two header lines, then newest-first rows.
// "MM" marks a missing field, and a station can keep serving rows long after it
// stops updating, so the caller checks the timestamp's age.
function parseNdbc(text: string, stationId: string, stationName: string): SwellReading | null {
  const rows = text.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
  for (const row of rows) {
    const c = row.trim().split(/\s+/);
    if (c.length < 15) continue;

    const [yy, mm, dd, hh, mi] = c;
    const wvht = c[8];
    const dpd = c[9];
    const mwd = c[11];
    const wtmp = c[14];
    if (wvht === "MM" || dpd === "MM") continue; // no wave data in this row

    const observed = new Date(`${yy}-${mm}-${dd}T${hh}:${mi}:00Z`);
    if (Number.isNaN(observed.getTime())) continue;

    return {
      wave_height_ft: Number((Number(wvht) * M_TO_FT).toFixed(1)),
      dominant_period_s: Number(dpd),
      mean_direction_deg: mwd === "MM" ? null : Number(mwd),
      water_temp_f: wtmp === "MM" ? null : Number((Number(wtmp) * 9 / 5 + 32).toFixed(1)),
      observed_at: observed.toISOString(),
      station: `${stationId} (${stationName})`,
      source: NDBC,
    };
  }
  return null;
}

const STALE_AFTER_HOURS = 3;

async function buoyReading(profile: IslandProfile): Promise<SwellReading | null> {
  const { id, name } = profile.buoy;
  const text = await cached(`ndbc:${id}`, 900, () =>
    fetchText(NDBC, `https://www.ndbc.noaa.gov/data/realtime2/${id}.txt`),
  );
  const reading = parseNdbc(text, id, name);
  if (!reading) return null;

  const ageHours = (Date.now() - new Date(reading.observed_at).getTime()) / 3.6e6;
  return ageHours > STALE_AFTER_HOURS ? null : reading;
}

// WeatherAPI Marine hourly fields; some arrive as strings, so coerce.
interface MarineHour {
  time_epoch?: number;
  sig_ht_mt?: number | string;
  swell_ht_mt?: number | string;
  swell_period_secs?: number | string;
  swell_dir?: number | string;
  water_temp_c?: number | string;
}

interface MarineResponse {
  forecast?: {
    forecastday?: Array<{ date: string; hour?: MarineHour[] }>;
  };
}

const num = (v: number | string | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// One cached marine load shared by the buoy fallback and the surf daily
// outlook, so both together cost at most one WeatherAPI call per 1800s.
function loadMarine(profile: IslandProfile): Promise<MarineResponse> {
  const { lat, lon } = profile.marine;
  return cached(`marine:weatherapi:${lat},${lon}`, 1800, () => {
    const key = weatherApiKey();
    if (!key) {
      throw new UpstreamError(MARINE_MODEL, "no WEATHERAPI_API_KEY set or monthly cap reached");
    }
    const url =
      `https://api.weatherapi.com/v1/marine.json?key=${encodeURIComponent(key)}` +
      `&q=${lat},${lon}&days=3`;
    return fetchJson<MarineResponse>(MARINE_MODEL, url);
  });
}

async function modelReading(profile: IslandProfile): Promise<SwellReading> {
  const { lat, lon } = profile.marine;
  const data = await loadMarine(profile);
  const hours = data.forecast?.forecastday?.[0]?.hour ?? [];
  const now = Date.now() / 1000;
  const hour = hours
    .filter((h) => num(h.sig_ht_mt ?? h.swell_ht_mt) != null)
    .sort((a, b) => Math.abs((a.time_epoch ?? 0) - now) - Math.abs((b.time_epoch ?? 0) - now))[0];
  const sigHtMt = hour ? num(hour.sig_ht_mt ?? hour.swell_ht_mt) : null;
  if (!hour || sigHtMt == null) throw new UpstreamError(MARINE_MODEL, "no current wave data returned");

  const waterTempC = num(hour.water_temp_c);
  return {
    wave_height_ft: Number((sigHtMt * M_TO_FT).toFixed(1)),
    dominant_period_s: Number((num(hour.swell_period_secs) ?? 0).toFixed(1)),
    mean_direction_deg: num(hour.swell_dir),
    water_temp_f: waterTempC == null ? null : Number((waterTempC * 9 / 5 + 32).toFixed(1)),
    observed_at: hour.time_epoch ? new Date(hour.time_epoch * 1000).toISOString() : new Date().toISOString(),
    station: `model ${lat},${lon}`,
    source: MARINE_MODEL,
  };
}

export interface MarineForecastDay {
  date: string;
  wave_height_max_ft: number | null;
  swell_period_s: number | null;
}

/** Daily modelled outlook for surf conditions: max significant height per
 *  day and the swell period at that hour. Throws when marine is unavailable
 *  (no key / cap / upstream error) so callers can omit the outlook. */
export async function getMarineDaily(profile: IslandProfile): Promise<MarineForecastDay[]> {
  const data = await loadMarine(profile);
  return (data.forecast?.forecastday ?? []).map((day) => {
    let best: MarineHour | null = null;
    let bestHt: number | null = null;
    for (const hour of day.hour ?? []) {
      const ht = num(hour.sig_ht_mt ?? hour.swell_ht_mt);
      if (ht != null && (bestHt == null || ht > bestHt)) {
        best = hour;
        bestHt = ht;
      }
    }
    return {
      date: day.date,
      wave_height_max_ft: bestHt == null ? null : Number((bestHt * M_TO_FT).toFixed(1)),
      swell_period_s: best ? num(best.swell_period_secs) : null,
    };
  });
}

// Measured beats modelled; the model is the fallback when a buoy is down or stale.
export async function getSwell(profile: IslandProfile): Promise<SwellReading> {
  try {
    const buoy = await buoyReading(profile);
    if (buoy) return buoy;
  } catch {
    // fall through to the model
  }
  return modelReading(profile);
}

export function compassPoint(deg: number | null): string | null {
  if (deg == null) return null;
  const points = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return points[Math.round(deg / 22.5) % 16];
}

export interface NwsAlert {
  event: string;
  severity: string;
  urgency: string;
  headline: string | null;
  areas: string;
  effective: string | null;
  expires: string | null;
}

interface NwsResponse {
  features?: Array<{
    properties: {
      event: string;
      severity: string;
      urgency: string;
      headline?: string;
      areaDesc?: string;
      effective?: string;
      expires?: string;
    };
  }>;
}

// Active NWS alerts for the service area, narrowed to one location by matching the alert's
// areaDesc against that location's place names.
export async function getAlerts(profile: IslandProfile): Promise<NwsAlert[]> {
  const data = await cached("nws:ny", 300, () =>
    fetchJson<NwsResponse>(NWS, "https://api.weather.gov/alerts/active?area=NY"),
  );

  return (data.features ?? [])
    .map((f) => ({
      event: f.properties.event,
      severity: f.properties.severity,
      urgency: f.properties.urgency,
      headline: f.properties.headline ?? null,
      areas: f.properties.areaDesc ?? "",
      effective: f.properties.effective ?? null,
      expires: f.properties.expires ?? null,
    }))
    .filter((a) => profile.alertMatch.test(a.areas));
}
