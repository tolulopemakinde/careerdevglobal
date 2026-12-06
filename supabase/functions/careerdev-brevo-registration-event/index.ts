import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://careerdevglobal.com",
  "https://www.careerdevglobal.com",
  "http://localhost:3000",
]);

function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  // Permit only this Vercel project's preview domains, not arbitrary vercel.app sites.
  try {
    const url = new URL(origin);
    return url.protocol === "https:" &&
      /^careerdevglobal(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(url.hostname);
  } catch {
    return false;
  }
}
const OUTBOX = "brevo_registration_event_outbox";
const BREVO_BASE = "https://api.brevo.com/v3";

type RegistrationType = "client" | "coach";
type OutboxRow = {
  id: number;
  status: "pending" | "processing" | "sent" | "failed";
  attempts: number;
  locked_at: string | null;
};

function json(body: unknown, status = 200, origin?: string) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin && isAllowedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function brevoRequest(
  apiKey: string,
  path: string,
  init: RequestInit,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`${BREVO_BASE}${path}`, {
        ...init,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "api-key": apiKey,
          ...init.headers,
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (response.status !== 429 && response.status < 500) return response;
      lastError = new Error(`Brevo temporarily unavailable (${response.status}).`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error("Brevo request failed.");
}

async function markFailed(
  admin: ReturnType<typeof createClient>,
  id: number,
  reason: string,
) {
  await admin.from(OUTBOX).update({
    status: "failed",
    locked_at: null,
    last_error: reason.slice(0, 240),
    updated_at: new Date().toISOString(),
  }).eq("id", id);
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin") ?? undefined;

  if (request.method === "OPTIONS") {
    const headers = new Headers({
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    });
    if (origin && isAllowedOrigin(origin)) {
      headers.set("Access-Control-Allow-Origin", origin);
    }
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
  if (origin && !isAllowedOrigin(origin)) return json({ error: "Origin not allowed." }, 403, origin);

  const authorization = request.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+.+/i.test(authorization)) {
    return json({ error: "Authentication required." }, 401, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  const brevoApiKey = Deno.env.get("BREVO_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey || !brevoApiKey) {
    return json({ error: "Registration event delivery is not configured." }, 503, origin);
  }

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: { user }, error: authError } = await caller.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401, origin);
  if (!user.email || !(user.email_confirmed_at || user.confirmed_at)) {
    return json({ error: "A verified email address is required." }, 403, origin);
  }

  const metadata = user.user_metadata ?? {};
  const accountType = metadata.requested_account_type as RegistrationType;
  if (accountType !== "client" && accountType !== "coach") {
    return json({ ok: true, skipped: true, reason: "unsupported_account_type" }, 200, origin);
  }

  const email = user.email.trim().toLowerCase();
  const firstName = typeof metadata.first_name === "string" ? metadata.first_name.trim().slice(0, 80) : "";
  const lastName = typeof metadata.last_name === "string" ? metadata.last_name.trim().slice(0, 80) : "";
  const eventName = accountType === "client"
    ? "careerdev_client_account_created"
    : "careerdev_coach_account_created";
  const listId = accountType === "client" ? 8 : 9;
  const now = new Date();
  const nowIso = now.toISOString();
  const staleBefore = new Date(now.getTime() - 5 * 60 * 1000).toISOString();

  let row: OutboxRow | null = null;
  const inserted = await admin.from(OUTBOX).insert({
    user_id: user.id,
    event_name: eventName,
    event_date: nowIso,
    status: "pending",
    attempts: 0,
  }).select("id,status,attempts,locked_at").maybeSingle();

  if (!inserted.error) {
    row = inserted.data as OutboxRow | null;
  } else if (inserted.error.code === "23505") {
    const existing = await admin.from(OUTBOX)
      .select("id,status,attempts,locked_at")
      .eq("user_id", user.id)
      .eq("event_name", eventName)
      .maybeSingle();
    if (existing.error) return json({ error: "Could not read registration delivery state." }, 500, origin);
    row = existing.data as OutboxRow | null;
  } else {
    console.error("Brevo registration outbox insert failed:", inserted.error.message);
    return json({ error: "Could not record registration delivery state." }, 500, origin);
  }

  if (!row) return json({ error: "Registration delivery state is unavailable." }, 500, origin);
  if (row.status === "sent") {
    return json({ ok: true, duplicate: true, event_name: eventName }, 200, origin);
  }
  if (row.status === "processing" && row.locked_at && Date.parse(row.locked_at) > Date.parse(staleBefore)) {
    return json({ ok: true, processing: true, event_name: eventName }, 202, origin);
  }

  let claimQuery = admin.from(OUTBOX).update({
    status: "processing",
    locked_at: nowIso,
    attempts: row.attempts + 1,
    last_error: null,
    updated_at: nowIso,
  }).eq("id", row.id);

  if (row.status === "processing") {
    claimQuery = claimQuery.eq("status", "processing").lt("locked_at", staleBefore);
  } else {
    claimQuery = claimQuery.eq("status", row.status);
  }
  const claim = await claimQuery.select("id").maybeSingle();
  if (claim.error) return json({ error: "Could not claim registration event delivery." }, 500, origin);
  if (!claim.data) return json({ ok: true, processing: true, event_name: eventName }, 202, origin);

  try {
    const attributes: Record<string, string> = {};
    if (firstName) attributes.FIRSTNAME = firstName;
    if (lastName) attributes.LASTNAME = lastName;

    const contactResponse = await brevoRequest(brevoApiKey, "/contacts", {
      method: "POST",
      body: JSON.stringify({
        email,
        attributes,
        listIds: [listId],
        updateEnabled: true,
      }),
    });
    if (!contactResponse.ok) {
      await markFailed(admin, row.id, `contact_upsert_http_${contactResponse.status}`);
      return json({ error: "Brevo contact synchronization failed." }, 502, origin);
    }

    const eventResponse = await brevoRequest(brevoApiKey, "/events", {
      method: "POST",
      body: JSON.stringify({
        event_name: eventName,
        event_date: nowIso,
        identifiers: { email_id: email },
        event_properties: {
          account_type: accountType,
          pilot_opt_in: metadata.pilot_tester === true,
          platform: "CareerDev Global",
          registration_source: "supabase_auth_email_verification",
          account_created_at: user.created_at,
        },
      }),
    });
    if (!eventResponse.ok) {
      await markFailed(admin, row.id, `event_create_http_${eventResponse.status}`);
      return json({ error: "Brevo registration event submission failed." }, 502, origin);
    }

    const delivered = await admin.from(OUTBOX).update({
      status: "sent",
      locked_at: null,
      delivered_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    }).eq("id", row.id);
    if (delivered.error) {
      console.error("Brevo event delivered but outbox acknowledgement failed:", delivered.error.message);
      return json({ ok: true, event_name: eventName, acknowledgement_pending: true }, 202, origin);
    }

    return json({ ok: true, event_name: eventName, contact_list_id: listId }, 200, origin);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown_delivery_error";
    await markFailed(admin, row.id, reason);
    console.error("Brevo registration event delivery failed:", reason);
    return json({ error: "Brevo registration event delivery failed; it can be retried safely." }, 502, origin);
  }
});
