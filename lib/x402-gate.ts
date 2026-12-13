// x402 settlement gate for paid data routes.
//
// Paid /gpt/* routes advertise x402 in their 402 challenges, so they must also
// honor a payment header (`PAYMENT-SIGNATURE` on v2, `X-PAYMENT` on v1): verify
// + settle on-chain, then serve the live data with settlement echoed in
// `X-PAYMENT-RESPONSE`. Without this, a paying agent would be re-challenged
// after a valid payment.

import { X402_ENABLED, buildPaymentRequiredHeader, readPaymentHeader, settleFromHeader } from "./x402";
import { x402ChallengeFor } from "./x402-catalog";
import { TOOL_PRICES } from "./payment-challenge";
import { logPayment } from "./payment-log";

export type X402Gate =
  | { ok: true; paid: boolean; headers: Record<string, string> }
  | { ok: false; response: Response };

export async function settleX402(req: Request, toolName: string): Promise<X402Gate> {
  const paymentHeader = readPaymentHeader(req.headers);
  if (!X402_ENABLED || !paymentHeader) {
    return { ok: true, paid: false, headers: {} };
  }

  const method = req.method === "POST" ? "POST" : "GET";
  const challenge = x402ChallengeFor(toolName, undefined, method);
  const outcome = await settleFromHeader({ paymentHeader, challenge });

  if (!outcome.paid) {
    const paymentRequiredHeader = buildPaymentRequiredHeader(challenge, outcome.body.error);
    return {
      ok: false,
      response: new Response(JSON.stringify(outcome.body), {
        status: 402,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "PAYMENT-REQUIRED": paymentRequiredHeader,
          "Access-Control-Expose-Headers": "PAYMENT-REQUIRED",
        },
      }),
    };
  }

  await logPayment(req.headers, toolName, TOOL_PRICES[toolName] ?? 0, outcome.payer);
  return { ok: true, paid: true, headers: { "X-PAYMENT-RESPONSE": outcome.settlementHeader } };
}
