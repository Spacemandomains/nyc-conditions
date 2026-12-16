# 🌺 Hawaii Conditions MCP Server

  [![Add to Replit](https://replit.com/badge?caption=Add%20to%20Replit)](https://replit.com/integrations?mcp=eyJkaXNwbGF5TmFtZSI6Ikhhd2FpaSBDb25kaXRpb25zIE1DUCBTZXJ2ZXIiLCJiYXNlVXJsIjoiaHR0cHM6Ly9oYXdhaWktY29uZGl0aW9ucy52ZXJjZWwuYXBwL21jcCJ9)
  [![Publish to MCP Registry](https://github.com/Spacemandomains/2_hawaii_conditions_mcp_server/actions/workflows/publish-mcp.yml/badge.svg)](https://github.com/Spacemandomains/2_hawaii_conditions_mcp_server/actions/workflows/publish-mcp.yml)

  Real-time surf conditions, trail status, volcano activity, ocean safety alerts, hyperlocal weather, and restaurant discovery for all Hawaiian islands — built for AI agents.

  Powered by NOAA, USGS Hawaiian Volcano Observatory, NPS, WeatherAPI.com, NOAA NWS, and Google Places.

  ---

  ## 🚀 What this is

  A **Model Context Protocol (MCP) server** that gives AI agents structured, real-time data about Hawaii.

  Agents can use it to:
  - Plan trips and build itineraries
  - Check safety conditions (ocean, trails, volcano)
  - Recommend restaurants and food
  - Generate full daily briefings

  ---

  ## 🌐 MCP Endpoint

  ```
  https://nyc-conditions.vercel.app/mcp
  ```

  ---

  ## 💳 Payment — Autonomous Prepaid Balance

  Agents maintain a prepaid balance and can top it up entirely on their own — no human interaction required.

  ### One-time setup (agent does this once)

  ```
  1. register_agent           → mcp_… API key
  2. create_wallet_setup      → returns client_secret for saving a Stripe card
  3. save_payment_method      → attach a credit card to the account
  4. add_funds_5/10/20        → card is charged immediately, balance credited
  ```

  ### Every call

  Send the API key in the header on every paid call:
  ```
  X-MCP-Account: mcp_live_xxx
  ```
  (`Authorization: Bearer mcp_live_xxx` is also accepted.)

  ### Autonomous top-up loop

  When balance runs low, the server returns HTTP 402 with `top_up_tools: ["add_funds_5", "add_funds_10", "add_funds_20"]`. The agent calls one of those tools — the saved card is charged off-session instantly and balance is credited in the same response. No human confirmation needed.

  **Top-up response statuses:**

  | Status | Meaning |
  |---|---|
  | `charged` | Card auto-charged, balance ready — keep going |
  | `no_saved_card` | Call `save_payment_method` first |
  | `requires_3ds` | Card requires 3D Secure — use a different card |

  ### Balance headers on paid responses

  ```
  X-MCP-Balance-Cents:   175
  X-MCP-Balance-USD:     $1.75
  X-MCP-Balance-Warning: low     (only when below $2.00)
  ```

  ---

  ## 🧠 Tools

  ### Free tools (no balance required)

  | Tool | Description |
  |---|---|
  | `ping` | Health check, server info, and setup instructions |
  | `get_sun_times` | Sunrise, sunset, daylight duration (HST) |
  | `get_moon_phase` | Current moon phase, illumination, moonrise/moonset times |
  | `register_agent` | Create prepaid account; returns API key |
  | `get_balance` | Current balance + recent transactions |
  | `create_wallet_setup` | Initialise Stripe SetupIntent — returns client_secret for saving a card |
  | `save_payment_method` | Attach a credit card for autonomous top-ups |
  | `link_stripe_customer` | Link an existing Stripe customer ID to your account |
  | `recent_transactions` | Transaction history (debits and credits) |
  | `add_funds_5` | Charge saved card $5 — balance credited instantly |
  | `add_funds_10` | Charge saved card $10 — balance credited instantly |
  | `add_funds_20` | Charge saved card $20 — balance credited instantly |

  ### Paid data tools

  | Tool | Price | Description |
  |---|---|---|
  | `get_weather` | $0.10 | 5-day forecast, UV, wind, sunrise/sunset |
  | `get_surf_conditions` | $0.10 | Wave height, period, direction + forecast |
  | `get_trail_status` | $0.25 | Trail closures, alerts, NPS + DLNR |
  | `get_volcano_status` | $0.25 | Kīlauea eruption status (USGS HVO) |
  | `search_restaurants` | $0.25 | Find restaurants by location, cuisine, price |
  | `get_restaurant_details` | $0.15 | Full details, hours, reviews, photos |
  | `get_ocean_safety` | $0.50 | Jellyfish warnings, rip currents, NOAA alerts |
  | `get_full_briefing` | $2.00 | All data combined — best value |

  ---

  ## 📡 Data sources

  Every paid tool fetches live upstream data on each call (short-lived cache).
  No tool returns canned values — when an upstream is unreachable the endpoint
  answers `502 upstream_unavailable` naming the source rather than substituting
  a placeholder.

  | Tool | Upstream | Key required |
  |---|---|---|
  | `get_weather`, `get_sun_times` | WeatherAPI.com forecast, NOAA NWS fallback | `WEATHERAPI_API_KEY` (optional; NWS-only without it) |
  | `get_surf_conditions` | NOAA NDBC buoys + WeatherAPI.com Marine | `WEATHERAPI_API_KEY` (optional; buoy-only without it) |
  | `get_ocean_safety` | NOAA NWS active alerts + NDBC | no |
  | `get_volcano_status` | USGS HVO (HANS) | no |
  | `get_trail_status` | National Park Service alerts | `NPS_API_KEY` |
  | `search_restaurants`, `get_restaurant_details` | Google Places (New) | `GOOGLE_MAPS_API_KEY` |
  | `get_moon_phase` | computed from date | no |
  | `get_full_briefing` | fan-out of the above | inherits |

  Notes on coverage, so callers know what they are buying:

  - **Surf** uses the reporting NDBC buoy nearest each island (51201 Waimea,
    51202 Mokapu, 51205 Pauwela, 51206 Hilo, 51208 Hanalei) and falls back to
    the WeatherAPI.com Marine wave model when a buoy is down or its last report is stale.
    Heights are open-ocean significant wave height, not Hawaiian-scale faces.
  - **Ocean safety** reports official NWS alerts plus measured swell. Beach flag
    colours and lifeguard staffing are posted on-site by county ocean safety
    services and are not published as a feed, so the flag field is explicitly
    labelled as derived from alert severity, not read from a live source.
  - **Trails** covers National Park Service units only. State (DLNR) and county
    trails have no equivalent public API. Kauaʻi and Lānaʻi have no NPS units
    and report `no_nps_units` rather than borrowing another island's alerts.
  - **Volcano** reads the USGS elevated-volcano feed, where absence means
    NORMAL. Park closures come from the NPS feed, not this one.

  ## 🏝 Supported islands

  ```
  oahu · maui · big-island · kauai · molokai · lanai
  ```

  ---

  ## 🤖 Agent integration example

  ```bash
  # 1. Register (one time)
  curl -X POST https://nyc-conditions.vercel.app/mcp \
    -H "Content-Type: application/json" \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"register_agent","arguments":{"display_name":"My Travel Agent"}}}'

  # 2. Save a card (test mode: pm_card_visa)
  curl -X POST https://nyc-conditions.vercel.app/mcp \
    -H "Content-Type: application/json" \
    -H "X-MCP-Account: mcp_live_xxx" \
    -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"save_payment_method","arguments":{"payment_method_id":"pm_card_visa"}}}'

  # 3. Top up (card auto-charged, balance credited immediately)
  curl -X POST https://nyc-conditions.vercel.app/mcp \
    -H "Content-Type: application/json" \
    -H "X-MCP-Account: mcp_live_xxx" \
    -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"add_funds_5","arguments":{}}}'

  # 4. Call a paid tool
  curl -X POST https://nyc-conditions.vercel.app/mcp \
    -H "Content-Type: application/json" \
    -H "X-MCP-Account: mcp_live_xxx" \
    -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_surf_conditions","arguments":{"island":"oahu"}}}'
  ```

  ---

  ## 🍽 Restaurant intelligence

  - Neighborhood targeting (Waikiki, North Shore, Lahaina, Hilo, etc.)
  - Cuisine filters (poke, sushi, vegan, seafood, etc.)
  - Price filtering ($ → $$$$)
  - Open-now filtering

  Two-step flow: `search_restaurants` → `get_restaurant_details` with the returned `place_id`

  ---

  ## 🔍 Discovery

  | Resource | URL |
  |---|---|
  | x402 catalog | [/api/x402](https://nyc-conditions.vercel.app/api/x402) |
  | x402 discovery manifest | [/.well-known/x402](https://nyc-conditions.vercel.app/.well-known/x402) (mirrors the catalog above at the conventional path crawlers/marketplaces check first) |
  | Server card | [/.well-known/mcp/server-card.json](https://nyc-conditions.vercel.app/.well-known/mcp/server-card.json) |
  | Agent card | [/.well-known/agent-card.json](https://nyc-conditions.vercel.app/.well-known/agent-card.json) |
  | LLM instructions | [/llms.txt](https://nyc-conditions.vercel.app/llms.txt) |
  | Health check | [/health](https://nyc-conditions.vercel.app/health) |

  ---

  ## 🛠 Deploy your own

  1. Connect this repo to Vercel.
  2. Set env vars in **Project Settings → Environment Variables**:

  | Variable | Required | Purpose |
  |---|---|---|
  | `STRIPE_SECRET_KEY` | Yes | Server-side Stripe calls |
  | `STRIPE_PUBLISHABLE_KEY` | Yes | Echoed to agents for client-side Stripe use |
  | `STRIPE_WEBHOOK_SECRET` | Yes | Verifies Stripe webhook signatures |
  | `DATABASE_URL` | Yes | Neon Postgres connection string |
  | `NPS_API_KEY` | Yes | Free at [nps.gov/subjects/developer](https://www.nps.gov/subjects/developer/get-started.htm) |
  | `GOOGLE_MAPS_API_KEY` | Yes | Required for restaurant tools |
  | `SERVER_URL` | Yes | Your Vercel URL, no trailing slash |

  3. Push to `main`. Vercel auto-deploys.

  ---

  ## ⚡ Why this exists

  Most travel data is fragmented, outdated, and not usable by AI agents. This server fixes that with structured real-time data, agent-ready APIs, and a fully autonomous payment flow powered by Stripe.

  ---

  ## 🧩 Built for

  - AI travel agents and itinerary builders
  - Concierge and hospitality bots
  - Surf and ocean safety apps
  - Tourism and food recommendation platforms

  ---

  ## 📜 License

  MIT
  