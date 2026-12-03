#!/usr/bin/env node
/**
 * scripts/x402-pay.mjs
 *
 * Makes a real x402 payment against this server's paid endpoints, which is what
 * gets them indexed on the Coinbase x402 Bazaar (and therefore listed on the
 * directories that crawl it, e.g. agentic.market). Passing agentic.market's
 * /validate checks proves the challenge is well-formed; only a payment the
 * facilitator verifies and settles registers the resource.
 *
 * THIS SPENDS REAL USDC from the wallet whose key you supply. One settled call
 * per resource is enough to get indexed — prices range from $0.10 to $2.00.
 *
 *   npm install
 *   export X402_PRIVATE_KEY=0x…                  # wallet funded with USDC on Base
 *   node scripts/x402-pay.mjs --list             # show prices, pay nothing
 *   node scripts/x402-pay.mjs --probe            # sign + submit, expect rejection (see below)
 *   node scripts/x402-pay.mjs weather --yes      # pay for one resource
 *   node scripts/x402-pay.mjs --cheapest --yes   # pay for the single cheapest ($0.10)
 *   node scripts/x402-pay.mjs --all --yes        # pay for all payable resources
 *
 * Without --yes the script stops after showing the exact amount it would spend.
 * --max-usd caps any single payment (default 2.00).
 *
 * --probe signs a real payment and lets the server's facilitator check it, but
 * is meant to be run with an EMPTY wallet: a correct signature from a wallet
 * with no USDC comes back rejected for funds, which confirms the payload is
 * well-formed without moving anything. Run it with a funded wallet and the
 * payment will settle for real.
 *
 * Note on client libraries: x402-fetch@1.2.0 (latest at time of writing) only
 * parses the x402 v1 challenge shape — enum network names, maxAmountRequired,
 * per-accepts resource/mimeType. This server emits v2 (CAIP-2 network, amount,
 * top-level resource), which is what every indexed resource in the Bazaar
 * corpus uses, so the payment payload is built here directly instead.
 */

import { randomBytes } from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";
import { getAddress } from "viem";

const ORIGIN = process.env.SERVER_URL?.replace(/\/+$/, "") ?? "https://hawaii-conditions.vercel.app";
const BAZAAR_DISCOVERY = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources?limit=200";
const USDC_DECIMALS = 6;
const X402_VERSION = 2;

// EIP-3009 authorization — the `exact` scheme's EVM signing payload.
const AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

// Each paid resource with a working example call, so the request a crawler
// replays from the Bazaar is the same one proven here.
const RESOURCES = [
  { name: "weather", path: "/gpt/weather", query: { island: "oahu" } },
  { name: "surf", path: "/gpt/surf", query: { island: "oahu" } },
  { name: "trails", path: "/gpt/trails", query: { island: "kauai" } },
  { name: "volcano", path: "/gpt/volcano", query: {} },
  { name: "ocean-safety", path: "/gpt/ocean-safety", query: { island: "maui" } },
  { name: "briefing", path: "/gpt/briefing", query: { island: "big-island" } },
  { name: "restaurants", path: "/gpt/restaurants", query: { location: "Waikiki", cuisine: "Hawaiian" } },
  // get_restaurant_details needs a place_id from a prior search_restaurants
  // call, so it is not payable unattended; pass one with --place-id to include it.
  { name: "restaurant", path: "/gpt/restaurant", query: {}, needs: "place_id" },
];

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { targets: [], yes: false, list: false, all: false, cheapest: false, probe: false, maxUsd: 2.0, placeId: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--yes") opts.yes = true;
    else if (arg === "--list") opts.list = true;
    else if (arg === "--all") opts.all = true;
    else if (arg === "--cheapest") opts.cheapest = true;
    else if (arg === "--probe") opts.probe = true;
    else if (arg === "--max-usd") opts.maxUsd = Number(argv[++i]);
    else if (arg === "--place-id") opts.placeId = argv[++i];
    else if (arg.startsWith("--")) fail(`Unknown flag: ${arg}`);
    else opts.targets.push(arg);
  }
  return opts;
}

function urlFor(resource, placeId) {
  const url = new URL(ORIGIN + resource.path);
  for (const [k, v] of Object.entries(resource.query)) url.searchParams.set(k, String(v));
  if (resource.needs === "place_id" && placeId) url.searchParams.set("place_id", placeId);
  return url.toString();
}

const atomicToUsd = (amount) => Number(BigInt(amount)) / 10 ** USDC_DECIMALS;

// CAIP-2 ("eip155:8453") → chain id, which is what EIP-712 signs over.
function chainIdFrom(network) {
  const match = /^eip155:(\d+)$/.exec(network ?? "");
  if (!match) fail(`Challenge advertised a non-EVM or malformed network: ${network}`);
  return Number(match[1]);
}

// Read the 402 challenge without paying: price, recipient, network, asset.
async function challengeFor(url) {
  const res = await fetch(url);
  if (res.status !== 402) return { error: `expected 402, got ${res.status}` };
  const body = await res.json().catch(() => null);
  const accept = body?.accepts?.[0];
  if (!accept) return { error: "402 carried no accepts entry" };
  if (accept.scheme !== "exact") return { error: `unsupported scheme: ${accept.scheme}` };
  return { accept, resource: body.resource, priceUsd: atomicToUsd(accept.amount ?? accept.maxAmountRequired ?? "0") };
}

async function buildPaymentHeader(account, accept, resource) {
  const now = Math.floor(Date.now() / 1000);
  const authorization = {
    from: account.address,
    to: getAddress(accept.payTo),
    // v2 names this `amount`; older servers send `maxAmountRequired`.
    value: String(accept.amount ?? accept.maxAmountRequired),
    validAfter: String(now - 600), // backdated, tolerating clock skew
    validBefore: String(now + (accept.maxTimeoutSeconds ?? 60)),
    nonce: `0x${randomBytes(32).toString("hex")}`,
  };

  const signature = await account.signTypedData({
    types: AUTHORIZATION_TYPES,
    primaryType: "TransferWithAuthorization",
    domain: {
      name: accept.extra?.name,
      version: accept.extra?.version,
      chainId: chainIdFrom(accept.network),
      verifyingContract: getAddress(accept.asset),
    },
    message: {
      from: getAddress(authorization.from),
      to: authorization.to,
      value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter),
      validBefore: BigInt(authorization.validBefore),
      nonce: authorization.nonce,
    },
  });

  // v2 PaymentPayload: the chosen accepts entry is echoed back in `accepted`.
  // The CDP facilitator rejects the payload outright without it —
  // "x402V2PaymentPayload requires 'accepted'".
  const payload = {
    x402Version: X402_VERSION,
    ...(resource ? { resource } : {}),
    accepted: accept,
    payload: { signature, authorization },
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

function decodeSettlement(header) {
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

async function payFor(account, url, challenge) {
  const paymentHeader = await buildPaymentHeader(account, challenge.accept, challenge.resource);
  const res = await fetch(url, { headers: { "X-PAYMENT": paymentHeader } });
  const settlementHeader = res.headers.get("X-PAYMENT-RESPONSE");
  const text = await res.text();

  if (res.status === 402) {
    const body = JSON.parse(text || "{}");
    return { ok: false, rejected: true, reason: body.error ?? "payment rejected" };
  }
  if (!res.ok) return { ok: false, reason: `HTTP ${res.status}: ${text.slice(0, 300)}` };
  if (!settlementHeader) {
    // 200 without settlement means some other rail served the request — nothing
    // was paid on-chain, so nothing was registered with the facilitator.
    return { ok: false, reason: "no X-PAYMENT-RESPONSE — payment did not settle on-chain" };
  }
  return { ok: true, settlement: decodeSettlement(settlementHeader) };
}

async function bazaarStatus() {
  try {
    const res = await fetch(BAZAAR_DISCOVERY);
    if (!res.ok) return { error: `discovery returned ${res.status}` };
    const json = await res.json();
    const items = json.items ?? [];
    return { total: items.length, ours: items.filter((i) => String(i.resource).startsWith(ORIGIN)) };
  } catch (err) {
    return { error: err.message };
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  let selected = RESOURCES.filter((r) => opts.targets.includes(r.name));
  if (opts.all) selected = RESOURCES.slice();
  if (!selected.length && !opts.cheapest && !opts.list && !opts.probe) {
    fail(`Pick a resource by name, or pass --list, --probe, --cheapest, or --all.\n  Available: ${RESOURCES.map((r) => r.name).join(", ")}`);
  }

  // Every run starts by reading the live challenges — no key needed for this.
  console.log(`Reading 402 challenges from ${ORIGIN}\n`);
  const survey = opts.list || opts.cheapest || opts.probe ? RESOURCES : selected;
  const rows = [];
  for (const resource of survey) {
    const url = urlFor(resource, opts.placeId);
    const challenge = await challengeFor(url);
    rows.push({ resource, url, challenge });
    const price = challenge.error ? `ERROR: ${challenge.error}` : `$${challenge.priceUsd.toFixed(2)}`;
    const blocked = resource.needs === "place_id" && !opts.placeId ? "  (needs --place-id)" : "";
    console.log(`  ${resource.name.padEnd(14)} ${price.padStart(8)}  ${challenge.accept?.network ?? ""}${blocked}`);
  }

  const status = await bazaarStatus();
  console.log(
    status.error
      ? `\nBazaar index: could not read (${status.error})`
      : `\nBazaar index: ${status.ours.length} of this server's resources listed (of ${status.total} scanned)`,
  );

  if (opts.list) {
    console.log("\n--list only; nothing was paid.");
    return;
  }

  const payable = rows.filter((r) => !r.challenge.error && !(r.resource.needs === "place_id" && !opts.placeId));

  if (opts.probe) {
    const key = process.env.X402_PRIVATE_KEY;
    if (!key) fail("X402_PRIVATE_KEY is not set.");
    const account = privateKeyToAccount(key);
    const target = payable[0];
    console.log(`\nProbing ${target.resource.name} with a signed payment from ${account.address}.`);
    console.log("An empty wallet should come back rejected for funds — that confirms the payload is well-formed.");
    const result = await payFor(account, target.url, target.challenge);
    if (result.ok) {
      console.log(`\n⚠ Payment SETTLED — that wallet was funded. tx ${result.settlement?.transaction}`);
    } else if (result.rejected) {
      console.log(`\nServer rejected the payment: ${result.reason}`);
    } else {
      console.log(`\nRequest failed: ${result.reason}`);
    }
    return;
  }

  if (opts.cheapest) {
    if (!payable.length) fail("No payable resource found.");
    const cheapest = [...payable].sort((a, b) => a.challenge.priceUsd - b.challenge.priceUsd)[0];
    selected = [cheapest.resource];
  }

  const plan = rows.filter((r) => selected.includes(r.resource));
  for (const row of plan) {
    if (row.challenge.error) fail(`${row.resource.name}: ${row.challenge.error}`);
    if (row.challenge.priceUsd > opts.maxUsd) {
      fail(`${row.resource.name} costs $${row.challenge.priceUsd.toFixed(2)}, above --max-usd $${opts.maxUsd.toFixed(2)}`);
    }
    if (row.resource.needs === "place_id" && !opts.placeId) {
      fail(`${row.resource.name} needs --place-id <google place_id> (from a paid /gpt/restaurants call)`);
    }
  }

  const total = plan.reduce((sum, r) => sum + r.challenge.priceUsd, 0);
  console.log(`\nWould pay $${total.toFixed(2)} USDC across ${plan.length} resource(s) on ${plan[0].challenge.accept.network}.`);
  console.log(`Recipient: ${plan[0].challenge.accept.payTo}`);

  if (!opts.yes) {
    console.log("\nDry run — nothing was paid. Re-run with --yes to spend real USDC.");
    return;
  }

  const key = process.env.X402_PRIVATE_KEY;
  if (!key) fail("X402_PRIVATE_KEY is not set — export the key of a wallet holding USDC on Base.");
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) fail("X402_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key.");
  const account = privateKeyToAccount(key);
  console.log(`\nPaying from ${account.address}…\n`);

  let settled = 0;
  for (const row of plan) {
    process.stdout.write(`  ${row.resource.name.padEnd(14)} `);
    const result = await payFor(account, row.url, row.challenge);
    if (!result.ok) {
      console.log(`FAILED — ${result.reason}`);
      continue;
    }
    settled++;
    const tx = result.settlement?.transaction;
    console.log(`settled  tx ${tx}`);
    if (tx) console.log(`  ${" ".repeat(14)} https://basescan.org/tx/${tx}`);
  }

  console.log(`\n${settled} of ${plan.length} payment(s) settled on-chain.`);
  if (settled > 0) {
    console.log("The facilitator registers settled resources with the Bazaar; indexing usually appears within a few minutes.");
    console.log("Re-run with --list to check, or validate at https://agentic.market/validate");
  }
}

main().catch((err) => fail(err.stack ?? err.message));
