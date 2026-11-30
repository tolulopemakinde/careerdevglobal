import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;
const readJsonKey = (name: string, fallback?: string) => {
  const raw = Deno.env.get(name);
  if (!raw) return fallback;
  try { return JSON.parse(raw).default ?? fallback; } catch { return fallback; }
};
const service = readJsonKey("SUPABASE_SECRET_KEYS", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
const secret = Deno.env.get("PAYSTACK_SECRET_KEY");
const PILOT_START = new Date("2026-12-01T00:00:00+01:00");
const PILOT_END = new Date("2027-01-01T00:00:00+01:00");
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  try {
    if (!url || !anon || !service || !secret) return reply({ error: "Payment verification is not configured" }, 503);
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return reply({ error: "Authentication required" }, 401);

    const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return reply({ error: "Invalid authentication" }, 401);

    const body = await req.json();
    const reference = String(body?.reference ?? "").trim();
    if (!reference) return reply({ error: "reference is required" }, 400);

    const admin = createClient(url, service);
    const { data: sub, error: subError } = await admin
      .from("ai_agent_subscriptions")
      .select("*")
      .eq("paystack_transaction_reference", reference)
      .eq("user_id", user.id)
      .maybeSingle();
    if (subError || !sub) return reply({ error: "Subscription payment record not found" }, 404);

    const pilotMode = sub.metadata?.careerdev_ai_pilot === true;
    if (pilotMode && !secret.startsWith("sk_test_")) {
      return reply({ error: "Pilot payment verification requires a Paystack Test-mode secret key." }, 503);
    }

    const response = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
      headers: { Authorization: "Bearer " + secret },
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => ({}));
    const payment = result?.data;
    if (!response.ok || result?.status !== true || payment?.status !== "success") {
      return reply({ error: "Payment has not been verified as successful", detail: result?.message ?? payment?.status ?? "pending" }, 409);
    }

    const expectedMinorUnits = Math.round(Number(sub.amount) * 100);
    if (payment.reference !== reference
      || !Number.isSafeInteger(expectedMinorUnits)
      || Number(payment.amount) !== expectedMinorUnits
      || String(payment.currency ?? "").toUpperCase() !== String(sub.currency).toUpperCase()) {
      return reply({ error: "Verified payment amount, currency, or reference does not match the subscription." }, 409);
    }

    if (pilotMode) {
      const metadata = payment.metadata ?? {};
      const paidAt = payment.paid_at ? new Date(payment.paid_at) : new Date();
      if (payment.domain !== "test"
        || sub.plan_key !== "elite"
        || sub.billing_interval !== "monthly"
        || sub.currency !== "NGN"
        || metadata.careerdev_ai_pilot !== true
        || String(metadata.careerdev_ai_subscription_id ?? "") !== sub.id
        || paidAt < PILOT_START
        || paidAt >= PILOT_END) {
        return reply({ error: "This transaction does not qualify for the December Controlled Pilot." }, 409);
      }

      const { error: updateError } = await admin.from("ai_agent_subscriptions").update({
        status: "active",
        current_period_start: paidAt.toISOString(),
        current_period_end: PILOT_END.toISOString(),
        metadata: {
          ...(sub.metadata ?? {}),
          verified_by: "careerdev-ai-subscription-verify",
          paystack_status: payment.status,
          paystack_domain: payment.domain,
          pilot_access_expires_at: PILOT_END.toISOString(),
          recurring_billing: false,
        },
        updated_at: new Date().toISOString(),
      }).eq("id", sub.id).eq("user_id", user.id);
      if (updateError) return reply({ error: "Payment was verified, but pilot access could not be activated. Please contact support." }, 500);

      return reply({
        status: "active",
        subscription_id: sub.id,
        plan_key: sub.plan_key,
        included_agent_count: 16,
        current_period_end: PILOT_END.toISOString(),
        pilot_mode: true,
      });
    }

    const paidAt = payment.paid_at ? new Date(payment.paid_at) : new Date();
    const end = new Date(paidAt);
    if (sub.billing_interval === "monthly") end.setMonth(end.getMonth() + 1);
    else end.setFullYear(end.getFullYear() + 1);
    const subscriptionCode = String(payment?.subscription?.subscription_code ?? payment?.subscription_code ?? "").trim() || null;
    const customerCode = String(payment?.customer?.customer_code ?? "").trim() || null;
    const { error: updateError } = await admin.from("ai_agent_subscriptions").update({
      status: "active",
      paystack_subscription_code: subscriptionCode,
      paystack_customer_code: customerCode,
      current_period_start: paidAt.toISOString(),
      current_period_end: end.toISOString(),
      metadata: { ...(sub.metadata ?? {}), verified_by: "careerdev-ai-subscription-verify", paystack_status: payment.status },
      updated_at: new Date().toISOString(),
    }).eq("id", sub.id).eq("user_id", user.id);
    if (updateError) return reply({ error: "Payment was verified, but subscription access could not be activated." }, 500);

    return reply({
      status: "active",
      subscription_id: sub.id,
      plan_key: sub.plan_key,
      billing_interval: sub.billing_interval,
      current_period_end: end.toISOString(),
    });
  } catch {
    return reply({ error: "Subscription verification failed. Please retry or contact support." }, 500);
  }
});
