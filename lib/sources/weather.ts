// Weather and sun times: WeatherAPI.com primary, NOAA NWS (api.weather.gov,
// public domain) fallback when no key is configured, the monthly free-pool
// cap is reached, or WeatherAPI errors.

import { UpstreamError, cached, fetchJson } from "./fetch";
import type { IslandProfile } from "./islands";

const TIMEZONE = "America/New_York";
const WEATHERAPI_SOURCE = "WeatherAPI.com";
const NWS_SOURCE = "NOAA NWS";

// --- WeatherAPI free-pool guard -------------------------------------------
// The free tier allows 100K calls/month; cap attempts (default 90K, env
// WEATHERAPI_MONTHLY_CAP) so a traffic spike degrades to NWS instead of
// billing or hard-failing. The counter is per lambda instance, so it is a
// soft guard, not exact accounting — the 900s cache below does most of the
// work. Shared with marine.ts via weatherApiKey() so forecast and marine
// calls draw from the same pool.
let poolMonth = "";
let poolCount = 0;

/**
 * Returns the WeatherAPI key and counts one attempt against the monthly cap,
 * or null when no key is set or the cap is reached (caller falls back).
 */
export function weatherApiKey(): string | null {
  const key = (process.env.WEATHERAPI_API_KEY ?? process.env.WEATHERAPI_KEY)?.trim();
  if (!key) return null;
  const cap = Number(process.env.WEATHERAPI_MONTHLY_CAP ?? 90000);
  if (!Number.isFinite(cap) || cap <= 0) return null;
  const month = new Date().toISOString().slice(0, 7);
  if (month !== poolMonth) {
    poolMonth = month;
    poolCount = 0;
  }
  if (poolCount >= cap) return null;
  poolCount++;
  return key;
}

// --- Shared shapes ----------------------------------------------------------

export interface ForecastDay {
  date: string;
  conditions: string;
  high_f: number | null;
  low_f: number | null;
  uv_index_max: number | null;
  precip_probability_pct: number | null;
}

export interface WeatherReport {
  island: string;
  temperature_f: number;
  conditions: string;
  wind_mph: number;
  wind_direction_deg: number | null;
  humidity_pct: number;
  uv_index: number | null;
  sunrise: string | null;
  sunset: string | null;
  forecast: ForecastDay[];
  source: string;
  observed_at: string;
  updated_at: string;
}

export interface SunTimes {
  island: string;
  date: string;
  sunrise: string;
  sunset: string;
  solar_noon: string;
  golden_hour_morning: string;
  golden_hour_evening: string;
  day_length_hours: number;
  timezone: string;
  source: string;
}

interface SunDay {
  date: string;
  sunrise: string; // HH:MM 24h local
  sunset: string;
}

interface Normalized {
  source: string;
  temperature_f: number;
  conditions: string;
  wind_mph: number;
  wind_direction_deg: number | null;
  humidity_pct: number;
  uv_index: number | null;
  forecast: ForecastDay[];
  sunDays: SunDay[];
  observed_at: string;
}

const round1 = (n: number) => Number(n.toFixed(1));

// "06:52 AM" -> "06:52", "05:55 PM" -> "17:55", "12:05 AM" -> "00:05".
function astroTo24h(astro: string | undefined): string | null {
  const m = astro?.trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
  if (!m) return null;
  let hour = Number(m[1]) % 12;
  if (/pm/i.test(m[3])) hour += 12;
  return `${String(hour).padStart(2, "0")}:${m[2]}`;
}

// --- WeatherAPI.com ---------------------------------------------------------

interface WeatherApiResponse {
  location?: { tz_id?: string; localtime_epoch?: number };
  current?: {
    last_updated_epoch?: number;
    temp_f?: number;
    condition?: { text?: string };
    wind_mph?: number;
    wind_degree?: number;
    humidity?: number;
    uv?: number;
  };
  forecast?: {
    forecastday?: Array<{
      date: string;
      day?: {
        maxtemp_f?: number;
        mintemp_f?: number;
        uv?: number;
        daily_chance_of_rain?: number;
        condition?: { text?: string };
      };
      astro?: { sunrise?: string; sunset?: string };
    }>;
  };
}

async function loadWeatherApi(profile: IslandProfile, key: string): Promise<Normalized> {
  const url =
    `https://api.weatherapi.com/v1/forecast.json?key=${encodeURIComponent(key)}` +
    `&q=${profile.lat},${profile.lon}&days=5&aqi=no&alerts=no`;
  const data = await fetchJson<WeatherApiResponse>(WEATHERAPI_SOURCE, url);
  const c = data.current;
  if (!c || c.temp_f == null) throw new UpstreamError(WEATHERAPI_SOURCE, "no current conditions returned");

  const days = data.forecast?.forecastday ?? [];
  const forecast: ForecastDay[] = days.map((d) => ({
    date: d.date,
    conditions: d.day?.condition?.text ?? "Unknown",
    high_f: d.day?.maxtemp_f ?? null,
    low_f: d.day?.mintemp_f ?? null,
    uv_index_max: d.day?.uv ?? null,
    precip_probability_pct: d.day?.daily_chance_of_rain ?? null,
  }));
  const sunDays: SunDay[] = days.flatMap((d) => {
    const sunrise = astroTo24h(d.astro?.sunrise);
    const sunset = astroTo24h(d.astro?.sunset);
    return sunrise && sunset ? [{ date: d.date, sunrise, sunset }] : [];
  });
  const observedEpoch = data.location?.localtime_epoch ?? c.last_updated_epoch;

  return {
    source: WEATHERAPI_SOURCE,
    temperature_f: round1(c.temp_f),
    conditions: c.condition?.text ?? "Unknown",
    wind_mph: round1(c.wind_mph ?? 0),
    wind_direction_deg: c.wind_degree ?? null,
    humidity_pct: Math.round(c.humidity ?? 0),
    uv_index: c.uv ?? days[0]?.day?.uv ?? null,
    forecast,
    sunDays,
    observed_at: observedEpoch ? new Date(observedEpoch * 1000).toISOString() : new Date().toISOString(),
  };
}

// --- NOAA NWS fallback ------------------------------------------------------

interface NwsPeriod {
  name?: string;
  startTime: string;
  endTime?: string;
  isDaytime?: boolean;
  temperature?: number;
  windSpeed?: string;
  windDirection?: string;
  shortForecast?: string;
  probabilityOfPrecipitation?: { value?: number | null };
  relativeHumidity?: { value?: number | null };
}

interface NwsPoints {
  properties?: { forecast?: string; forecastHourly?: string };
}
interface NwsForecast {
  properties?: { periods?: NwsPeriod[] };
}

const COMPASS_DEG: Record<string, number> = {
  N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
  S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5,
};

// NWS windSpeed is prose: "10 mph", "5 to 10 mph", "Calm". Take the upper
// end of a range.
function parseWindMph(windSpeed: string | undefined): number {
  const nums = (windSpeed ?? "").match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  return nums.length ? Math.max(...nums) : 0;
}

async function loadNws(profile: IslandProfile): Promise<Normalized> {
  // NWS rejects coordinates with more than 4 decimal places.
  const points = await fetchJson<NwsPoints>(
    NWS_SOURCE,
    `https://api.weather.gov/points/${profile.lat.toFixed(4)},${profile.lon.toFixed(4)}`,
  );
  const forecastUrl = points.properties?.forecast;
  const hourlyUrl = points.properties?.forecastHourly;
  if (!forecastUrl || !hourlyUrl) throw new UpstreamError(NWS_SOURCE, "no forecast URLs for point");

  const [hourly, daily] = await Promise.all([
    fetchJson<NwsForecast>(NWS_SOURCE, hourlyUrl),
    fetchJson<NwsForecast>(NWS_SOURCE, forecastUrl),
  ]);

  const now = Date.now();
  const hourlyPeriods = hourly.properties?.periods ?? [];
  const current =
    hourlyPeriods.find((p) => !p.endTime || new Date(p.endTime).getTime() > now) ?? hourlyPeriods[0];
  if (!current || current.temperature == null) {
    throw new UpstreamError(NWS_SOURCE, "no current conditions returned");
  }

  // Group the day/night periods into calendar days: daytime period carries
  // the high, the following nighttime period the low.
  const byDate = new Map<string, ForecastDay>();
  for (const p of daily.properties?.periods ?? []) {
    const date = p.startTime.slice(0, 10);
    let day = byDate.get(date);
    if (!day) {
      day = {
        date,
        conditions: p.shortForecast ?? "Unknown",
        high_f: null,
        low_f: null,
        uv_index_max: null,
        precip_probability_pct: null,
      };
      byDate.set(date, day);
    }
    if (p.isDaytime) {
      day.high_f = p.temperature ?? day.high_f;
      if (p.shortForecast) day.conditions = p.shortForecast;
    } else {
      day.low_f = p.temperature ?? day.low_f;
    }
    const precip = p.probabilityOfPrecipitation?.value;
    if (precip != null) {
      day.precip_probability_pct = Math.max(day.precip_probability_pct ?? 0, precip);
    }
  }

  return {
    source: NWS_SOURCE,
    temperature_f: round1(current.temperature),
    conditions: current.shortForecast ?? "Unknown",
    wind_mph: round1(parseWindMph(current.windSpeed)),
    wind_direction_deg: current.windDirection ? (COMPASS_DEG[current.windDirection] ?? null) : null,
    humidity_pct: Math.round(current.relativeHumidity?.value ?? 0),
    uv_index: null, // NWS forecast periods carry no UV
    forecast: [...byDate.values()].slice(0, 5),
    sunDays: [], // NWS carries no astro; getSunTimes computes it
    observed_at: new Date(current.startTime).toISOString(),
  };
}

// One cached load shared by weather, sun times, and surf wind, so a briefing
// costs at most one WeatherAPI call per location per 900s.
function load(profile: IslandProfile): Promise<Normalized> {
  return cached(`weather:${profile.lat},${profile.lon}`, 900, async () => {
    const key = weatherApiKey();
    if (key) {
      try {
        return await loadWeatherApi(profile, key);
      } catch {
        // fall through to NWS
      }
    }
    return loadNws(profile);
  });
}

export async function getWeather(island: string, profile: IslandProfile): Promise<WeatherReport> {
  const data = await load(profile);
  const today = data.sunDays[0];
  return {
    island,
    temperature_f: data.temperature_f,
    conditions: data.conditions,
    wind_mph: data.wind_mph,
    wind_direction_deg: data.wind_direction_deg,
    humidity_pct: data.humidity_pct,
    uv_index: data.uv_index,
    sunrise: today?.sunrise ?? null,
    sunset: today?.sunset ?? null,
    forecast: data.forecast,
    source: data.source,
    observed_at: data.observed_at,
    updated_at: new Date().toISOString(),
  };
}

/** Current wind for surf conditions, reusing the shared cached load. */
export async function getWindNow(
  profile: IslandProfile,
): Promise<{ speed_mph: number | null; direction_deg: number | null; source: string | null }> {
  try {
    const data = await load(profile);
    return { speed_mph: data.wind_mph, direction_deg: data.wind_direction_deg, source: data.source };
  } catch {
    return { speed_mph: null, direction_deg: null, source: null };
  }
}

// --- Sun times --------------------------------------------------------------

// UTC offset (hours) of TIMEZONE on a date, via Intl — handles DST without a
// tz database dependency.
function tzOffsetHours(date: string): number {
  const noonUtc = new Date(`${date}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(noonUtc);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return (asUtc - noonUtc.getTime()) / 3.6e6;
}

function todayInTimezone(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

// NOAA solar approximation (the standard sunrise/sunset algorithm): accurate
// to a couple of minutes, used when WeatherAPI astro is unavailable.
function computeSunDay(lat: number, lon: number, date: string): SunDay {
  const rad = Math.PI / 180;
  const [y, m, d] = date.split("-").map(Number);
  const dayOfYear = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 864e5);
  const lngHour = lon / 15;
  const offset = tzOffsetHours(date);

  const event = (isSunrise: boolean): string => {
    const t = dayOfYear + ((isSunrise ? 6 : 18) - lngHour) / 24;
    const meanAnomaly = 0.9856 * t - 3.289;
    let trueLong =
      meanAnomaly + 1.916 * Math.sin(meanAnomaly * rad) + 0.02 * Math.sin(2 * meanAnomaly * rad) + 282.634;
    trueLong = ((trueLong % 360) + 360) % 360;
    let rightAsc = Math.atan(0.91764 * Math.tan(trueLong * rad)) / rad;
    rightAsc = ((rightAsc % 360) + 360) % 360;
    rightAsc += Math.floor(trueLong / 90) * 90 - Math.floor(rightAsc / 90) * 90;
    rightAsc /= 15;
    const sinDec = 0.39782 * Math.sin(trueLong * rad);
    const cosDec = Math.cos(Math.asin(sinDec));
    const cosH =
      (Math.cos(90.833 * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
    const hourAngle = (isSunrise ? 360 - Math.acos(cosH) / rad : Math.acos(cosH) / rad) / 15;
    const localMeanTime = hourAngle + rightAsc - 0.06571 * t - 6.622;
    let local = (localMeanTime - lngHour + offset) % 24;
    if (local < 0) local += 24;
    const hh = Math.floor(local);
    const mm = Math.round((local - hh) * 60) % 60;
    const hhAdj = mm === 0 && (local - hh) * 60 >= 59.5 ? (hh + 1) % 24 : hh;
    return `${String(hhAdj).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  };

  return { date, sunrise: event(true), sunset: event(false) };
}

const hhmmToMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const minutesToHhmm = (mins: number) => {
  const wrapped = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
};

export async function getSunTimes(island: string, profile: IslandProfile, date?: string): Promise<SunTimes> {
  const today = todayInTimezone();
  const target = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today;
  const dayOffset = Math.round(
    (Date.parse(`${target}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5,
  );

  let sun: SunDay | null = null;
  let source = NWS_SOURCE;
  if (dayOffset >= 0 && dayOffset <= 4) {
    try {
      const data = await load(profile);
      sun = data.sunDays.find((d) => d.date === target) ?? null;
      if (sun) source = data.source;
    } catch {
      // fall through to the computed times
    }
  }
  sun ??= computeSunDay(profile.lat, profile.lon, target);

  const rise = hhmmToMinutes(sun.sunrise);
  const set = hhmmToMinutes(sun.sunset);
  return {
    island,
    date: sun.date,
    sunrise: sun.sunrise,
    sunset: sun.sunset,
    solar_noon: minutesToHhmm(Math.round(rise + (set - rise) / 2)),
    // Golden hour: the hour after sunrise and the hour before sunset.
    golden_hour_morning: `${sun.sunrise}–${minutesToHhmm(rise + 60)}`,
    golden_hour_evening: `${minutesToHhmm(set - 60)}–${sun.sunset}`,
    day_length_hours: Number(((set - rise) / 60).toFixed(2)),
    timezone: TIMEZONE,
    source,
  };
}
