import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const checkout = await readFile(new URL('../supabase/functions/careerdev-ai-subscription-checkout/index.ts', import.meta.url), 'utf8');
const verify = await readFile(new URL('../supabase/functions/careerdev-ai-subscription-verify/index.ts', import.meta.url), 'utf8');
const webhook = await readFile(new URL('../supabase/functions/careerdev-paystack-webhook/index.ts', import.meta.url), 'utf8');
const migration = await readFile(new URL('../supabase/migrations/20261130120000_enforce_ai_subscription_period_expiry.sql', import.meta.url), 'utf8');
const grants = await readFile(new URL('../supabase/migrations/20261130130000_restrict_ai_credit_rpc_grants.sql', import.meta.url), 'utf8');
const pricing = await readFile(new URL('../app/pricing/page.tsx', import.meta.url), 'utf8');

test('December pilot checkout is limited to Elite monthly NGN and requires a Paystack Test secret', () => {
  assert.match(checkout, /paystackSecret\.startsWith\("sk_test_"\)/);
  assert.match(checkout, /planKey !== "elite"/);
  assert.match(checkout, /interval !== "monthly"/);
  assert.match(checkout, /currency !== "NGN"/);
  assert.match(checkout, /current_period_end\.is\.null,current_period_end\.gt/);
});

test('December pilot checkout is a one-time transaction and never attaches a recurring Paystack plan', () => {
  assert.match(checkout, /checkout_type: "one_time_test_payment"/);
  assert.match(checkout, /\(pilotMode \? \{/);
  assert.match(checkout, /careerdev_ai_pilot: true,[\s\S]*pilot_period_start: PILOT_START\.toISOString\(\),[\s\S]*pilot_period_end: PILOT_END_ISO,[\s\S]*checkout_type: "one_time_test_payment"/);
  assert.match(checkout, /if \(!pilotMode && planCode\) initializePayload\.plan = planCode/);
  assert.match(checkout, /CDG-AI-PILOT-/);
});

test('Pilot verification validates Test domain, amount, currency, reference, and subscription metadata', () => {
  assert.match(verify, /payment\.domain !== "test"/);
  assert.match(verify, /Number\(payment\.amount\) !== expectedMinorUnits/);
  assert.match(verify, /payment\.reference !== reference/);
  assert.match(verify, /metadata\.careerdev_ai_pilot !== true/);
  assert.match(verify, /metadata\.careerdev_ai_subscription_id/);
});

test('Pilot access has the fixed Nigeria-time December 31 expiry', () => {
  assert.match(checkout, /2027-01-01T00:00:00\+01:00/);
  assert.match(verify, /2027-01-01T00:00:00\+01:00/);
  assert.match(webhook, /2027-01-01T00:00:00\+01:00/);
});

test('AI pilot charge.success webhooks are validated and routed separately from marketplace payments', () => {
  assert.match(webhook, /type==="charge\.success"&&ref\.startsWith\("CDG-AI-PILOT-"\)/);
  assert.match(webhook, /Fall through to the legacy signature only/);
  assert.match(webhook, /eq\(await hmac\(secret,raw\),legacy\)/);
  assert.match(webhook, /d\?\.domain!=="test"/);
  assert.match(webhook, /Number\(d\?\.amount\)!==expectedMinorUnits/);
});

test('Credit status and reservations stop when a subscription period expires', () => {
  assert.match(migration, /current_period_end IS NULL OR current_period_end > now\(\)/i);
  assert.match(migration, /Check the active subscription before the idempotency shortcut/i);
});

test('AI credit SECURITY DEFINER RPCs are not executable by anon', () => {
  assert.match(grants, /REVOKE ALL ON FUNCTION public\.get_my_ai_credit_status\(\) FROM PUBLIC, anon/i);
  assert.match(grants, /REVOKE ALL ON FUNCTION public\.reserve_ai_credits\(text, uuid, uuid, text, jsonb\) FROM PUBLIC, anon/i);
  assert.match(grants, /GRANT EXECUTE ON FUNCTION public\.get_my_ai_credit_status\(\) TO authenticated/i);
  assert.match(grants, /GRANT EXECUTE ON FUNCTION public\.reserve_ai_credits\(text, uuid, uuid, text, jsonb\) TO authenticated/i);
});

test('Pricing shows only the Elite plan and one-time Test checkout during the controlled pilot', () => {
  assert.match(pricing, /plans\.filter\(p=>p\.plan_key==='elite'\)/);
  assert.match(pricing, /one-time Paystack Test-mode transaction only/);
  assert.match(pricing, /!controlledPilot&&<button onClick=\{\(\)=>setInterval\('annual'\)\}/);
});
