# CareerDev Global — December 2026 Controlled Pilot

## Dates and access

- Pilot window: 1 December 2026 through 31 December 2026.
- Time zone: Africa/Lagos (WAT, UTC+01:00).
- Eligible roles: active Client accounts and approved Coach accounts.
- AI plan: Elite, NGN monthly display price ₦75,000.
- Entitlement: all 16 Client/Coach AI agents and the plan's 1,000 monthly AI credits.
- Access cutoff: 1 January 2027 at 00:00 WAT.
- Checkout: one-time Paystack Test-mode transaction. No recurring Paystack plan is attached.

## Payment safety

- The server-side `PAYSTACK_SECRET_KEY` must begin with `sk_test_` during the pilot window. Checkout and pilot verification reject a non-Test key.
- Paystack's verified transaction response must report `domain: test`, successful status, the expected amount, NGN currency, matching reference, and matching pilot metadata before access is granted.
- The Test-mode Paystack webhook must point to:
  `https://ufmhrmzumqkjvaezrmxf.supabase.co/functions/v1/careerdev-paystack-webhook`
- Test and Live webhook settings are separate in Paystack. Configure and test the endpoint in Test mode.
- Do not use real card details. Use only Paystack's published Test card details.
- Coach payout transfers remain disabled during the controlled pilot.
- Test transactions are simulated and do not represent revenue or settlement.

## Participant checkout

1. Register and verify a Client account, or apply for Coach access and wait for Admin approval.
2. Sign in and open AI Agent Pricing.
3. During the pilot window, only the NGN monthly Elite plan is offered.
4. Complete the Paystack Test checkout using Test card details.
5. Return to CareerDev Global. The server verifies the payment before activating access.
6. Open the AI Agent Workspace. Confirm that all 16 Client/Coach agents are included.
7. Monitor the 1,000-credit monthly allowance in the workspace.

Paystack's documented successful Test card is `4084 0840 8408 4081`, CVV `408`, with any future expiry date. Use only in Test mode.

## Operational checks

- Confirm the Test secret key prefix without copying or sharing the key.
- Confirm Test-mode webhook delivery and signature verification.
- Verify successful and declined Test transactions.
- Verify duplicate webhook handling.
- Confirm payment amount, currency, reference and metadata checks.
- Confirm AI credit reservation and exhaustion behavior.
- Confirm an expired subscription cannot reserve credits.
- Confirm the pilot subscription expires at the fixed WAT cutoff.
- Confirm no recurring plan was attached to pilot transactions.
- Keep Staff/Admin agents separate from the 16 Client/Coach agents.
- Do not enable coach payouts or Live payment keys for this pilot.

## January transition

The December pilot entitlement ends automatically at 00:00 WAT on 1 January 2027. The January Open Pilot is a separate release decision; do not infer that December Test subscriptions should carry forward or convert into Live subscriptions.
