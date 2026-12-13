// Report a settled x402 payment to Wilfred's central payment log so revenue
// can be attributed to the exact endpoint (all services share one payout
// wallet, so each paid call must self-report).
//
// Awaited with a ~1500ms timeout race: an un-awaited fetch is killed in
// Vercel serverless once the response returns. All errors are caught —
// logging must never fail or meaningfully delay the paid response.

const LOG_URL =
  process.env.PAYMENT_LOG_URL ?? "https://coolafapp.vercel.app/api/payment-log";
const SERVICE = "nyc-conditions";

export async function logPayment(
  headers: Headers,
  tool: string,
  fallbackPriceUsd: number,
  payerHint?: string,
): Promise<void> {
  try {
    const header =
      headers.get("payment-signature") ?? headers.get("x-payment") ?? "";
    let payer = payerHint ?? "";
    let amount = fallbackPriceUsd;
    if (header) {
      const decoded = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
      const auth = decoded?.payload?.authorization ?? decoded?.payload ?? {};
      if (typeof auth.from === "string" && auth.from) payer = auth.from;
      const value = Number(auth.value);
      if (value > 0) amount = value / 1_000_000; // USDC has 6 decimals
    }
    if (!payer || !(amount > 0)) return;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      await Promise.race([
        fetch(LOG_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            endpoint: `${SERVICE}/${tool}`,
            amount_usdc: amount,
            payer,
            network: process.env.X402_NETWORK ?? "",
          }),
          signal: controller.signal,
        }).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // logging must never break a paid call
  }
}
