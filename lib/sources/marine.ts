// Ocean conditions from two NOAA sources, neither of which needs a key:
//   - NDBC realtime2 buoy observations — actual measured swell, ~30 min cadence
//   - NWS api.weather.gov active alerts — official surf/marine warnings
// Open-Meteo's wave model backs the buoy up when a station drops out.

import { UpstreamError, cached, fetchJson, fetchText } from "./fetch";
import type { IslandProfile } from "./islands";

const NDBC = "NOAA NDBC";
const NWS = "NOAA NWS";
const MARINE_MODEL = "Open-Meteo Marine";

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

interface MarineModel {
  current?: {
    time: string;
    wave_height?: number;
    wave_period?: number;
    wave_direction?: number;
    swell_wave_height?: number;
    swell_wave_period?: number;
  };
}

async function modelReading(profile: IslandProfile): Promise<SwellReading> {
  const { lat, lon } = profile.marine;
  const url =
    `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}` +
    `&current=wave_height,wave_direction,wave_period,swell_wave_height,swell_wave_period` +
    `&length_unit=imperial&timezone=America%2FNew_York`;

  const data = await cached(`marine:${lat},${lon}`, 900, () => fetchJson<MarineModel>(MARINE_MODEL, url));
  const c = data.current;
  if (!c || c.wave_height == null) throw new UpstreamError(MARINE_MODEL, "no current wave data returned");

  return {
    wave_height_ft: Number(c.wave_height.toFixed(1)),
    dominant_period_s: Number((c.swell_wave_period ?? c.wave_period ?? 0).toFixed(1)),
    mean_direction_deg: c.wave_direction ?? null,
    water_temp_f: null,
    observed_at: new Date(c.time).toISOString(),
    station: `model ${lat},${lon}`,
    source: MARINE_MODEL,
  };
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
// areaDesc against that island's place names.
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
