import { NextResponse } from "next/server";
import { toRequestBody, sharedAuthHeader, inputSchema, TOOL_OUTPUT_SCHEMAS } from "@/lib/tool-schemas";
import { X402_ENABLED } from "@/lib/x402";

export async function GET() {
  const paymentLink = process.env.STRIPE_PAYMENT_LINK ?? "";
  const toolName = process.env.MCP_TOOL_NAME ?? "NYCConditions";
  const rawServerUrl = process.env.SERVER_URL ?? "https://nyc-conditions.vercel.app";
  const serverUrl = rawServerUrl.replace(/\/+$/, "");
  const hostname = new URL(serverUrl).hostname;
  // Recommended by x402scan for origin-ownership verification and merchant
  // page customization (info.contact.email is served publicly by design).
  const contactEmail = process.env.CONTACT_EMAIL ?? "wilfred.leeux9@gmail.com";

  const islandParam = {
    name: "island",
    in: "query" as const,
    required: false,
    schema: { type: "string", enum: ["manhattan", "brooklyn", "queens", "bronx", "staten-island"], default: "manhattan" },
    description: "New York City borough to query",
  };

  // Paid tools declare `island` as required in TOOL_INPUT_SCHEMAS, and
  // x402scan's spec requires required query params to be marked required:true
  // so its automated probes send them. Free routes keep the optional variant.
  const islandParamRequired = { ...islandParam, required: true };

  // Paid operations: the first request can be anonymous (empty requirement
  // `{}` — OpenAPI 3.1 §4.8.30 permits this to explicitly allow unauthenticated
  // access), then satisfied by EITHER the prepaid X-MCP-Account key OR a
  // signed x402 X-PAYMENT header. Array entries are OR'd, so this documents
  // all three real paths instead of leaving `security` undefined (which
  // scanners can't map to any auth mode) or `security: []` (which would
  // misrepresent these as always-public).
  const paidSecurity = [
    {},
    { McpPrepaidAccount: [] as string[] },
    ...(X402_ENABLED ? [{ x402Payment: [] as string[] }] : []),
  ];

  // Optional: paid endpoints accept EITHER a prepaid account key here OR an
  // on-chain X-PAYMENT header (x402, no account needed) — so no header is
  // strictly required to reach the 402 challenge or to pay.
  const mcpAccountParam = {
    name: "X-MCP-Account",
    in: "header" as const,
    required: false,
    schema: sharedAuthHeader["X-MCP-Account"],
    description: sharedAuthHeader["X-MCP-Account"].description,
  };

  const mcpJsonRpcSchema = {
    type: "object",
    description: "MCP JSON-RPC 2.0 message",
    properties: {
      jsonrpc: { type: "string", example: "2.0" },
      id: { oneOf: [{ type: "string" }, { type: "number" }] },
      method: { type: "string" },
      params: { type: "object", additionalProperties: true },
    },
    required: ["jsonrpc", "method"],
  };

  const paymentChallenge402 = {
    description: "Payment Required — register an account and add funds to continue",
    headers: {
      "WWW-Authenticate": {
        schema: { type: "string" },
        description: `MPP challenge (draft-ryan-httpauth-payment): Payment id="...", realm="${hostname}", method="stripe-card-prepaid", intent="fund", request="<base64url-encoded JSON>", expires="<RFC 3339 timestamp>". Register an account at ${serverUrl}/mcp.`,
      },
      ...(X402_ENABLED
        ? {
            "PAYMENT-REQUIRED": {
              schema: { type: "string" },
              description: "Base64-encoded x402 v2 PaymentRequired object (x402Version, resource, accepts) — protocol fields only. The full challenge, including bazaar schemas and funding instructions, is in the JSON body.",
            },
          }
        : {}),
    },
    content: {
      "application/json": {
        schema: {
          type: "object",
          required: ["error", "payment"],
          properties: {
            error: { type: "string", enum: ["payment_required"] },
            input_schema: {
              type: "object",
              description: "JSON Schema of the tool's input parameters",
            },
            payment: {
              type: "object",
              required: ["provider", "payment_method", "model", "currency", "funding_amounts", "account_header", "register_endpoint", "funding_tools"],
              properties: {
                provider:          { type: "string", example: "stripe" },
                payment_method:    { type: "string", example: "card" },
                model:             { type: "string", example: "prepaid_balance" },
                currency:          { type: "string", example: "usd" },
                funding_amounts:   { type: "array", items: { type: "string" }, example: ["5.00", "10.00", "20.00"] },
                account_header:    { type: "string", example: "X-MCP-Account" },
                register_endpoint: { type: "string", example: "/mcp" },
                funding_tools:     { type: "array", items: { type: "string" }, example: ["add_funds_5", "add_funds_10", "add_funds_20"] },
                checkout_url:      { type: "string", format: "uri", example: paymentLink },
              },
            },
          },
        },
      },
    },
  };

  // AgentCash/x402 marketplaces recognize `protocols` as an array of protocol
  // *objects* (e.g. `[{ "x402": {} }]`), not the plain protocol-name strings
  // used elsewhere in this file for mppscan-style tooling — so this field is
  // computed separately from the legacy `protocol`/`billing` metadata below,
  // which stays as-is for backward compatibility (the two don't collide).
  const agentPaymentProtocols = X402_ENABLED ? [{ x402: {} }] : [];

  // x402scan's spec (x402scan.com/discovery/spec) requires `price` to be a
  // pricing-mode object — { mode: "fixed", currency, amount } — rather than a
  // plain amount string. Legacy string metadata stays alongside for
  // mppscan-style tooling that predates the structured form. Free operations
  // carry no x-payment-info at all: its presence classifies an operation as
  // paid, and the scanner then probes it expecting a 402.
  const stripePrepaidInfo = (amount: string, billing = "prepaid_balance") => ({
    authMode: X402_ENABLED ? "paid" : "apiKey",
    price: { mode: "fixed", currency: "USD", amount },
    priceUsd: amount,
    currency: "USD",
    protocol: "stripe-card-prepaid",
    protocols: agentPaymentProtocols,
    pricingMode: "fixed",
    billing,
    accountHeader: "X-MCP-Account",
    options: [
      {
        authMode: X402_ENABLED ? "paid" : "apiKey",
        price: { mode: "fixed", currency: "USD", amount },
        priceUsd: amount,
        currency: "USD",
        protocol: "stripe-card-prepaid",
        protocols: agentPaymentProtocols,
        pricingMode: "fixed",
        billing,
        accountHeader: "X-MCP-Account",
      },
    ],
  });

  // Response schemas come from lib/tool-schemas.ts (TOOL_OUTPUT_SCHEMAS), the
  // shared source of truth also used for Bazaar outputSchema in x402
  // challenges — so the OpenAPI document and runtime 402s cannot drift.
  const weatherResponseSchema = TOOL_OUTPUT_SCHEMAS.get_weather;
  const surfResponseSchema = TOOL_OUTPUT_SCHEMAS.get_surf_conditions;
  const oceanSafetyResponseSchema = TOOL_OUTPUT_SCHEMAS.get_ocean_safety;
  const sunTimesResponseSchema = TOOL_OUTPUT_SCHEMAS.get_sun_times;
  const moonPhaseResponseSchema = TOOL_OUTPUT_SCHEMAS.get_moon_phase;
  const briefingResponseSchema = TOOL_OUTPUT_SCHEMAS.get_full_briefing;
  const restaurantsResponseSchema = TOOL_OUTPUT_SCHEMAS.search_restaurants;
  const restaurantDetailsResponseSchema = TOOL_OUTPUT_SCHEMAS.get_restaurant_details;

  function ok(description: string, schema: Record<string, unknown>) {
    return { description, content: { "application/json": { schema } } };
  }

  const p10 = stripePrepaidInfo("0.10");
  const p15 = stripePrepaidInfo("0.15");
  const p25 = stripePrepaidInfo("0.25");
  const p50 = stripePrepaidInfo("0.50");
  const p200 = stripePrepaidInfo("2.00");

  // Paid operations declare `security: paidSecurity` (an anonymous `{}`
  // option alongside the real credential schemes below) rather than omitting
  // `security` entirely — per OpenAPI 3.1 §4.8.30, an operation with no
  // `security` key inherits the top-level default, which is undefined here,
  // so scanners can't map it to any auth mode. Combined with `x-payment-info`
  // + `responses.402`, this reads as "paid" (or "apiKey+paid" once the
  // McpPrepaidAccount alternative is counted).

  const spec = {
    openapi: "3.1.0",
    info: {
      title: toolName,
      version: "1.0.0",
      description: `${toolName} is a real-time conditions API for New York City, built for AI travel agents, concierge bots, itinerary planners, hotel assistants, tourism apps, and personal AI assistants. Use it to help users plan safer beach days, surfing sessions, and restaurant outings across Manhattan, Brooklyn, Queens, the Bronx, and Staten Island. Available data: current weather, surf conditions, ocean safety advisories, sunrise/sunset times, moon phase, restaurant search, restaurant details, and full borough briefings. Paid tools accept a Stripe prepaid balance via X-MCP-Account header${X402_ENABLED ? ", or on-chain USDC via the x402 protocol (see /api/x402)" : ""}.`,
      "x-guidance": `Use get_full_briefing for a complete location overview before building a day-by-day itinerary. Use search_restaurants to find dining options by location, cuisine, or price range, then get_restaurant_details for hours, ratings, and contact info. Use get_weather, get_surf_conditions, and get_ocean_safety to refine plans for specific activities. Use get_sun_times (free) and get_moon_phase (free) to anchor sunrise, sunset, and lunar context into itineraries. Paid tools accept either an X-MCP-Account header (Stripe prepaid balance; register via register_agent at ${serverUrl}/mcp)${X402_ENABLED ? " or a signed X-PAYMENT header (on-chain USDC via x402; see /api/x402 for the resource catalog)" : ""}. No credential → 402 challenge listing both options.`,
      ...(contactEmail ? { contact: { email: contactEmail } } : {}),
    },
    "x-discovery": {
      ownershipProofs: [] as string[],
    },
    paths: {
      "/api/mcp": {
        // The MCP transport itself is free to call (payment happens per-tool
        // inside the JSON-RPC layer), so these operations are declared free
        // (`security: []`, no x-payment-info) per the x402scan spec — a naive
        // unauthenticated probe here would get a 200, not a 402.
        get: {
          operationId: "mcp_info",
          summary: "MCP server info and tool list",
          tags: ["MCP"],
          "x-input-schema": mcpJsonRpcSchema,
          parameters: [mcpAccountParam],
          security: [],
          responses: {
            "200": { description: "Server info and tools", content: { "application/json": {} } },
          },
        },
        post: {
          operationId: "mcp_message",
          summary: "Send MCP JSON-RPC 2.0 message (paid tools require X-MCP-Account)",
          tags: ["MCP"],
          "x-input-schema": mcpJsonRpcSchema,
          parameters: [mcpAccountParam],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: mcpJsonRpcSchema,
              },
            },
          },
          responses: {
            "200": { description: "Message processed" },
            "402": paymentChallenge402,
          },
          security: [],
        },
      },

      "/gpt/weather": {
        get: {
          operationId: "get_weather",
          summary: "Get current New York City weather conditions",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p10,
          "x-input-schema": inputSchema("get_weather"),
          parameters: [mcpAccountParam, islandParamRequired],
          responses: {
            "200": ok("Current weather conditions", weatherResponseSchema),
            "402": paymentChallenge402,
          },
        },
        post: {
          operationId: "post_weather",
          summary: "Get current New York City weather conditions (POST)",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p10,
          "x-input-schema": inputSchema("get_weather"),
          parameters: [mcpAccountParam],
          requestBody: toRequestBody("get_weather"),
          responses: {
            "200": ok("Current weather conditions", weatherResponseSchema),
            "402": paymentChallenge402,
          },
        },
      },

      "/gpt/surf": {
        get: {
          operationId: "get_surf",
          summary: "Get New York City surf conditions",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p10,
          "x-input-schema": inputSchema("get_surf_conditions"),
          parameters: [mcpAccountParam, islandParamRequired],
          responses: {
            "200": ok("Surf conditions", surfResponseSchema),
            "402": paymentChallenge402,
          },
        },
        post: {
          operationId: "post_surf",
          summary: "Get New York City surf conditions (POST)",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p10,
          "x-input-schema": inputSchema("get_surf_conditions"),
          parameters: [mcpAccountParam],
          requestBody: toRequestBody("get_surf_conditions"),
          responses: {
            "200": ok("Surf conditions", surfResponseSchema),
            "402": paymentChallenge402,
          },
        },
      },



      "/gpt/ocean-safety": {
        get: {
          operationId: "get_ocean_safety",
          summary: "Get New York City ocean safety conditions",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p50,
          "x-input-schema": inputSchema("get_ocean_safety"),
          parameters: [mcpAccountParam, islandParamRequired],
          responses: {
            "200": ok("Ocean safety conditions", oceanSafetyResponseSchema),
            "402": paymentChallenge402,
          },
        },
        post: {
          operationId: "post_ocean_safety",
          summary: "Get New York City ocean safety conditions (POST)",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p50,
          "x-input-schema": inputSchema("get_ocean_safety"),
          parameters: [mcpAccountParam],
          requestBody: toRequestBody("get_ocean_safety"),
          responses: {
            "200": ok("Ocean safety conditions", oceanSafetyResponseSchema),
            "402": paymentChallenge402,
          },
        },
      },

      "/gpt/sun-times": {
        get: {
          operationId: "get_sun_times",
          summary: "Get New York City sunrise and sunset times — Free",
          tags: ["NYC Conditions"],
          "x-input-schema": {
            type: "object",
            properties: {
              island: { type: "string", enum: ["oahu", "maui", "big-island", "kauai", "molokai", "lanai"] },
              date: { type: "string", format: "date" },
            },
          },
          security: [],
          parameters: [
            islandParam,
            { name: "date", in: "query", required: false, schema: { type: "string", format: "date" }, description: "Date YYYY-MM-DD" },
          ],
          responses: {
            "200": ok("Sunrise and sunset times", sunTimesResponseSchema),
          },
        },
        post: {
          operationId: "post_sun_times",
          summary: "Get New York City sunrise and sunset times (POST) — Free",
          tags: ["NYC Conditions"],
          "x-input-schema": {
            type: "object",
            properties: {
              island: { type: "string", enum: ["oahu", "maui", "big-island", "kauai", "molokai", "lanai"] },
              date: { type: "string", format: "date" },
            },
          },
          security: [],
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    island: { type: "string", enum: ["oahu", "maui", "big-island", "kauai", "molokai", "lanai"] },
                    date: { type: "string", format: "date" },
                  },
                },
              },
            },
          },
          responses: {
            "200": ok("Sunrise and sunset times", sunTimesResponseSchema),
          },
        },
      },

      "/gpt/moon-phase": {
        get: {
          operationId: "get_moon_phase",
          summary: "Get New York City moon phase — Free",
          tags: ["NYC Conditions"],
          "x-input-schema": {
            type: "object",
            properties: {
              island: { type: "string", enum: ["oahu", "maui", "big-island", "kauai", "molokai", "lanai"] },
              date: { type: "string", format: "date" },
            },
          },
          security: [],
          parameters: [
            islandParam,
            { name: "date", in: "query", required: false, schema: { type: "string", format: "date" }, description: "Date YYYY-MM-DD" },
          ],
          responses: {
            "200": ok("Moon phase data", moonPhaseResponseSchema),
          },
        },
        post: {
          operationId: "post_moon_phase",
          summary: "Get New York City moon phase (POST) — Free",
          tags: ["NYC Conditions"],
          "x-input-schema": {
            type: "object",
            properties: {
              island: { type: "string", enum: ["oahu", "maui", "big-island", "kauai", "molokai", "lanai"] },
              date: { type: "string", format: "date" },
            },
          },
          security: [],
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    island: { type: "string", enum: ["oahu", "maui", "big-island", "kauai", "molokai", "lanai"] },
                    date: { type: "string", format: "date" },
                  },
                },
              },
            },
          },
          responses: {
            "200": ok("Moon phase data", moonPhaseResponseSchema),
          },
        },
      },

      "/gpt/briefing": {
        get: {
          operationId: "get_briefing",
          summary: "Get full New York City conditions briefing",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p200,
          "x-input-schema": inputSchema("get_full_briefing"),
          parameters: [mcpAccountParam, islandParamRequired],
          responses: {
            "200": ok("Full conditions briefing", briefingResponseSchema),
            "402": paymentChallenge402,
          },
        },
        post: {
          operationId: "post_briefing",
          summary: "Get full New York City conditions briefing (POST)",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p200,
          "x-input-schema": inputSchema("get_full_briefing"),
          parameters: [mcpAccountParam],
          requestBody: toRequestBody("get_full_briefing"),
          responses: {
            "200": ok("Full conditions briefing", briefingResponseSchema),
            "402": paymentChallenge402,
          },
        },
      },

      "/gpt/restaurants": {
        get: {
          operationId: "get_restaurants",
          summary: "Search New York City restaurants",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p25,
          "x-input-schema": inputSchema("search_restaurants"),
          parameters: [
            mcpAccountParam,
            { name: "location", in: "query", required: true,  schema: { type: "string" }, description: "Location to search (e.g. Waikiki, Kailua, Lahaina)" },
            { name: "cuisine",  in: "query", required: false, schema: { type: "string" }, description: "Cuisine type (e.g. Italian, Japanese, Mexican)" },
            { name: "price",    in: "query", required: false, schema: { type: "string", enum: ["$", "$$", "$$$", "$$$$"] }, description: "Price range" },
            { name: "open_now", in: "query", required: false, schema: { type: "boolean" }, description: "Filter for currently open restaurants" },
          ],
          responses: {
            "200": ok("Restaurant list", restaurantsResponseSchema),
            "402": paymentChallenge402,
          },
        },
        post: {
          operationId: "post_restaurants",
          summary: "Search New York City restaurants (POST)",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p25,
          "x-input-schema": inputSchema("search_restaurants"),
          parameters: [mcpAccountParam],
          requestBody: toRequestBody("search_restaurants"),
          responses: {
            "200": ok("Restaurant list", restaurantsResponseSchema),
            "402": paymentChallenge402,
          },
        },
      },

      "/gpt/restaurant": {
        get: {
          operationId: "get_restaurant",
          summary: "Get details for a specific New York City restaurant",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p15,
          "x-input-schema": inputSchema("get_restaurant_details"),
          parameters: [
            mcpAccountParam,
            { name: "place_id", in: "query", required: true, schema: { type: "string" }, description: "Google place_id returned from search_restaurants" },
          ],
          responses: {
            "200": ok("Restaurant details", restaurantDetailsResponseSchema),
            "402": paymentChallenge402,
          },
        },
        post: {
          operationId: "post_restaurant",
          summary: "Get details for a specific New York City restaurant (POST)",
          tags: ["NYC Conditions"],
          security: paidSecurity,
          "x-payment-info": p15,
          "x-input-schema": inputSchema("get_restaurant_details"),
          parameters: [mcpAccountParam],
          requestBody: toRequestBody("get_restaurant_details"),
          responses: {
            "200": ok("Restaurant details", restaurantDetailsResponseSchema),
            "402": paymentChallenge402,
          },
        },
      },
    },
    components: {
      securitySchemes: {
        McpPrepaidAccount: {
          type: "apiKey",
          in: "header",
          name: "X-MCP-Account",
          description: `Stripe card-funded prepaid MCP account key (format: mcp_live_…). Register via register_agent tool at ${serverUrl}/mcp`,
        },
        MppPayment: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "MPP",
          description: "MPP payment credential or payment proof used after receiving a 402 Payment Required challenge.",
        },
        x402Payment: {
          type: "apiKey",
          in: "header",
          name: "X-PAYMENT",
          description: "Base64-encoded, signed x402 `exact`-scheme USDC payment payload. Obtained by signing the requirements in a prior 402 response's `accepts[0]` (or `PAYMENT-REQUIRED` header) and resending the request with this header.",
        },
      },
    },
  };

  return NextResponse.json(spec);
}
