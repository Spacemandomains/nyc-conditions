// Shared upstream-fetch plumbing: timeouts, a short in-process cache, and an
// error type routes can turn into a 502.
//
// The cache is per lambda instance and deliberately small — upstreams update on
// their own cadence (WeatherAPI/NWS hourly, NDBC ~30 min, USGS only on a new
// notice), so refetching per request buys nothing but latency.

export class UpstreamError extends Error {
  constructor(
    readonly source: string,
    message: string,
    readonly status?: number,
  ) {
    super(`${source}: ${message}`);
    this.name = "UpstreamError";
  }
}

const DEFAULT_TIMEOUT_MS = 8000;

// This server identifies itself to NOAA/NWS, which requires a User-Agent and
// will reject anonymous clients.
const USER_AGENT = "nyc-conditions-mcp (+https://nyc-conditions.vercel.app)";

interface CacheEntry {
  value: unknown;
  expires: number;
}
const cache = new Map<string, CacheEntry>();

export function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return Promise.resolve(hit.value as T);

  return load().then((value) => {
    cache.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
    return value;
  });
}

async function request(source: string, url: string, headers: Record<string, string> = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, ...headers },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    const reason = (err as Error).name === "TimeoutError" ? `timed out after ${DEFAULT_TIMEOUT_MS}ms` : (err as Error).message;
    throw new UpstreamError(source, reason);
  }
  if (!res.ok) throw new UpstreamError(source, `returned ${res.status}`, res.status);
  return res;
}

export async function fetchJson<T>(source: string, url: string, headers?: Record<string, string>): Promise<T> {
  const res = await request(source, url, headers);
  try {
    return (await res.json()) as T;
  } catch {
    throw new UpstreamError(source, "returned a body that is not valid JSON");
  }
}

export async function fetchText(source: string, url: string, headers?: Record<string, string>): Promise<string> {
  const res = await request(source, url, headers);
  return res.text();
}

// Runs upstream calls concurrently and reports which ones failed instead of
// failing the whole response — used by the briefing, where one dead upstream
// should not sink the other four.
export async function settleAll<T extends Record<string, Promise<unknown>>>(
  tasks: T,
): Promise<{ [K in keyof T]: Awaited<T[K]> | null } & { failures: string[] }> {
  const keys = Object.keys(tasks) as (keyof T)[];
  const results = await Promise.allSettled(keys.map((k) => tasks[k]));
  const out = {} as Record<string, unknown>;
  const failures: string[] = [];

  results.forEach((result, i) => {
    const key = String(keys[i]);
    if (result.status === "fulfilled") {
      out[key] = result.value;
    } else {
      out[key] = null;
      failures.push(`${key}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
    }
  });

  return { ...out, failures } as never;
}
