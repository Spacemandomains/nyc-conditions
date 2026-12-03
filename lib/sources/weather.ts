// Weather and sun times from Open-Meteo. No API key required.

import { UpstreamError, cached, fetchJson } from "./fetch";
import type { IslandProfile } from "./islands";

const SOURCE = "Open-Meteo";

// WMO 4677 weather codes, as returned in `weather_code`.
const WMO: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Light freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Light rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Heavy freezing rain",
  71: "Light snow",
  73: "Moderate snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Light rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Light snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with light hail",
  99: "Thunderstorm with heavy hail",
};

export function describeCode(code: number | undefined): string {
  return code == null ? "Unknown" : (WMO[code] ?? `WMO code ${code}`);
}

interface OpenMeteoResponse {
  utc_offset_seconds?: number;
  current?: {
    time: string;
    temperature_2m?: number;
    relative_humidity_2m?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    weather_code?: number;
  };
  daily?: {
    time: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    uv_index_max?: number[];
    precipitation_probability_max?: number[];
    sunrise?: string[];
    sunset?: string[];
  };
}

function forecastUrl(profile: IslandProfile): string {
  return (
    `https://api.open-meteo.com/v1/forecast?latitude=${profile.lat}&longitude=${profile.lon}` +
    `&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,uv_index_max,precipitation_probability_max,sunrise,sunset` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=America%2FNew_York&forecast_days=5`
  );
}

function load(profile: IslandProfile): Promise<OpenMeteoResponse> {
  return cached(`openmeteo:${profile.lat},${profile.lon}`, 900, () =>
    fetchJson<OpenMeteoResponse>(SOURCE, forecastUrl(profile)),
  );
}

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

export async function getWeather(island: string, profile: IslandProfile): Promise<WeatherReport> {
  const data = await load(profile);
  const c = data.current;
  const d = data.daily;
  if (!c || c.temperature_2m == null) throw new UpstreamError(SOURCE, "no current conditions returned");

  const forecast: ForecastDay[] = (d?.time ?? []).map((date, i) => ({
    date,
    conditions: describeCode(d?.weather_code?.[i]),
    high_f: d?.temperature_2m_max?.[i] ?? null,
    low_f: d?.temperature_2m_min?.[i] ?? null,
    uv_index_max: d?.uv_index_max?.[i] ?? null,
    precip_probability_pct: d?.precipitation_probability_max?.[i] ?? null,
  }));

  return {
    island,
    temperature_f: Number(c.temperature_2m.toFixed(1)),
    conditions: describeCode(c.weather_code),
    wind_mph: Number((c.wind_speed_10m ?? 0).toFixed(1)),
    wind_direction_deg: c.wind_direction_10m ?? null,
    humidity_pct: Math.round(c.relative_humidity_2m ?? 0),
    uv_index: d?.uv_index_max?.[0] ?? null,
    sunrise: d?.sunrise?.[0] ? hhmm(d.sunrise[0]) : null,
    sunset: d?.sunset?.[0] ? hhmm(d.sunset[0]) : null,
    forecast,
    source: SOURCE,
    // c.time is Honolulu wall-clock with no offset; convert it to the true
    // UTC instant using the offset Open-Meteo reports for the location.
    // (Labelling wall time as UTC made fresh data look ~10 hours stale.)
    observed_at: new Date(asUtc(c.time).getTime() - (data.utc_offset_seconds ?? -36000) * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  };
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

const hhmm = (iso: string) => iso.slice(11, 16);

// Open-Meteo returns local wall-clock times with no offset ("2026-07-29T06:02")
// when queried with a timezone. A bare date-time parses as *server* local time,
// which differs between a dev box and Vercel's UTC, so pin it to UTC: every
// value in this block is then handled on the same clock and formatted back with
// the same offset, leaving the arithmetic and the printed times correct.
const asUtc = (local: string) => new Date(/[Z+]|-\d{2}:\d{2}$/.test(local.slice(11)) ? local : `${local}Z`);

export async function getSunTimes(island: string, profile: IslandProfile, date?: string): Promise<SunTimes> {
  const data = await load(profile);
  const days = data.daily?.time ?? [];
  const idx = date ? days.indexOf(date) : 0;
  const i = idx >= 0 ? idx : 0;

  const sunrise = data.daily?.sunrise?.[i];
  const sunset = data.daily?.sunset?.[i];
  if (!sunrise || !sunset) throw new UpstreamError(SOURCE, "no sunrise/sunset returned");

  const riseMs = asUtc(sunrise).getTime();
  const setMs = asUtc(sunset).getTime();
  const noon = new Date(riseMs + (setMs - riseMs) / 2);
  const dayLength = (setMs - riseMs) / 3.6e6;

  // Golden hour: the hour after sunrise and the hour before sunset.
  const plusHour = (ms: number) => new Date(ms + 3.6e6).toISOString();
  const minusHour = (ms: number) => new Date(ms - 3.6e6).toISOString();

  return {
    island,
    date: days[i] ?? new Date().toISOString().slice(0, 10),
    sunrise: hhmm(sunrise),
    sunset: hhmm(sunset),
    solar_noon: noon.toISOString().slice(11, 16),
    golden_hour_morning: `${hhmm(sunrise)}–${hhmm(plusHour(riseMs))}`,
    golden_hour_evening: `${hhmm(minusHour(setMs))}–${hhmm(sunset)}`,
    day_length_hours: Number(dayLength.toFixed(2)),
    timezone: "America/New_York",
    source: SOURCE,
  };
}
