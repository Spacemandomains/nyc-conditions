import { NextRequest, NextResponse } from "next/server";
import { placesConfigured } from "@/lib/sources/restaurants";
import { X402_ENABLED, facilitatorInfo } from "@/lib/x402";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Trailing slashes here previously produced "…//mcp", and the path was wrong
// besides — the MCP transport is served at /api/mcp.
const SERVER_URL = (process.env.SERVER_URL ?? "https://nyc-conditions.vercel.app").replace(/\/+$/, "");

// Which tools can actually serve, and why not when they can't. Reports only
// whether a credential is present — never any part of its value.
//
// Worth knowing when reading this: Vercel binds environment variables at build
// time, so adding a key in the dashboard does not reach the running deployment
// until it is redeployed. A key that is set but reported missing here almost
// always means the deployment predates it.
function upstreams() {
  const places = placesConfigured();
  return {
    open_meteo: { configured: true, key_required: false, tools: ["get_weather", "get_sun_times", "get_surf_conditions"] },
    ndbc: { configured: true, key_required: false, tools: ["get_surf_conditions", "get_ocean_safety"] },
    nws: { configured: true, key_required: false, tools: ["get_ocean_safety"] },
    google_places: {
      configured: places,
      key_required: true,
      env: "GOOGLE_MAPS_API_KEY",
      tools: ["search_restaurants", "get_restaurant_details"],
      ...(places ? {} : { note: "Restaurant tools return 502 upstream_unavailable until this is set and the project redeployed." }),
    },
  };
}

// Optional live probe of the two credentialed upstreams: ?deep=1
//
// The Google Places probe issues one billable Text Search request,
// so it runs only when explicitly asked for.
async function probe() {
  const results: Record<string, unknown> = {};


  if (placesConfigured()) {
    try {
      const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY ?? "",
          "X-Goog-FieldMask": "places.id",
        },
        body: JSON.stringify({ textQuery: "restaurant in Brooklyn New York", maxResultCount: 1 }),
        signal: AbortSignal.timeout(8000),
      });
      results.google_places = res.ok
        ? { ok: true, status: res.status, billed: "one Places Text Search request" }
        : { ok: false, status: res.status, detail: (await res.text()).slice(0, 200) };
    } catch (err) {
      results.google_places = { ok: false, detail: (err as Error).message };
    }
  } else {
    results.google_places = { ok: false, detail: "GOOGLE_MAPS_API_KEY not configured" };
  }

  return results;
}

export async function GET(req: NextRequest) {
  const deep = req.nextUrl.searchParams.get("deep");
  const up = upstreams();
  const blocked = Object.entries(up)
    .filter(([, v]) => !v.configured)
    .flatMap(([, v]) => v.tools);

  return NextResponse.json(
    {
      status: blocked.length === 0 ? "ok" : "degraded",
      server: "NYCConditions",
      version: "1.0.0",
      timestamp: new Date().toISOString(),
      endpoint: `${SERVER_URL}/api/mcp`,
      transport: "streamable-http",
      upstreams: up,
      tools_blocked: blocked,
      x402: facilitatorInfo(),
      x402_enabled: X402_ENABLED,
      ...(deep
        ? { probe: await probe() }
        : { probe_hint: "Add ?deep=1 to live-probe NPS and Google Places (the Places probe issues one billable request)." }),
    },
    { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } },
  );
}
