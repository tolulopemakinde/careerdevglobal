import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const AIRTABLE_BASE_ID = "appORPI1SBU9qrIwT";
const AIRTABLE_CLIENTS_TABLE_ID = "tbl813lCszzlIaFrX";
const AIRTABLE_COACHES_TABLE_ID = "tbls8LdySt4a0ZuDw";
const ALLOWED_ORIGINS = new Set([
  "https://careerdevglobal.com",
  "https://www.careerdevglobal.com",
  "http://localhost:3000",
]);

type RecordType = "client" | "coach";

function json(body: unknown, status = 200, origin?: string) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(JSON.stringify(body), { status, headers });
}

function dateOnly(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10);
}

function clientOnboardingStatus(_status: string | null | undefined): string {
  // The current database trigger sets a client row to active at account creation.
  // That is not proof that the onboarding journey is complete, so do not infer completion.
  return "Registered";
}

function coachApplicationStatus(value: string | null | undefined): string {
  const status = (value ?? "").trim().toLowerCase();
  const map: Record<string, string> = {
    submitted: "Application Received",
    pending: "Application Received",
    under_review: "Under Review",
    verification: "Verification in Progress",
    approved: "Approved",
    rejected: "Rejected",
    withdrawn: "Withdrawn",
  };
  return map[status] ?? "Application Received";
}

async function upsertAirtable(token: string, tableId: string, fields: Record<string, unknown>) {
  const url = new URL(`https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${tableId}`);
  url.searchParams.set("performUpsert", JSON.stringify({ fieldsToMergeOn: ["Platform User ID"] }));
  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      performUpsert: { fieldsToMergeOn: ["Platform User ID"] },
      records: [{ fields }],
      typecast: true,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const airtableType = typeof payload?.error?.type === "string" ? payload.error.type : "AIRTABLE_REQUEST_FAILED";
    throw new Error(`Airtable rejected the onboarding sync (${response.status}; ${airtableType}).`);
  }
  const record = Array.isArray(payload?.records) ? payload.records[0] : undefined;
  if (!record?.id) throw new Error("Airtable returned no record identifier.");
  return { id: record.id as string, created: Boolean(record.createdTime) };
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin") ?? undefined;
  if (request.method === "OPTIONS") {
    const headers = new Headers({
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    });
    if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed." }, 403);

  const authorization = request.headers.get("Authorization") ?? "";
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return json({ error: "Authentication required." }, 401, origin);

  let body: { recordType?: unknown };
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 8_192) return json({ error: "Request too large." }, 413, origin);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid request body." }, 400, origin);
  }
  if (body.recordType !== "client" && body.recordType !== "coach") {
    return json({ error: "Unsupported onboarding record type." }, 400, origin);
  }
  const recordType = body.recordType as RecordType;

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const airtableToken = Deno.env.get("AIRTABLE_ACCESS_TOKEN");
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !airtableToken) {
    console.error("Airtable onboarding sync configuration is incomplete.");
    return json({ error: "Onboarding synchronization is not configured." }, 503, origin);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(bearer);
  if (authError || !authData.user) return json({ error: "Invalid or expired session." }, 401, origin);
  const user = authData.user;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("id,role,full_name,email,phone,country,created_at")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw new Error("Unable to retrieve the platform profile.");
    if (!profile) return json({ ok: true, skipped: true, reason: "profile_not_ready" }, 202, origin);

    if (recordType === "client") {
      if (profile.role !== "client") return json({ error: "Client account required." }, 403, origin);
      const { data: client, error: clientError } = await admin
        .from("clients")
        .select("id,status,created_at")
        .eq("profile_id", user.id)
        .maybeSingle();
      if (clientError) throw new Error("Unable to retrieve the client onboarding record.");
      if (!client) return json({ ok: true, skipped: true, reason: "client_record_not_ready" }, 202, origin);

      const fullName = profile.full_name?.trim() || [user.user_metadata?.first_name, user.user_metadata?.last_name].filter(Boolean).join(" ") || user.email?.split("@")[0] || "CareerDev Client";
      const fields: Record<string, unknown> = {
        "Client Record": `Client — ${fullName}`,
        "Platform User ID": user.id,
        "Full Name": fullName,
        "Email": profile.email || user.email || "",
        "Registration Date": dateOnly(profile.created_at) || dateOnly(user.created_at),
        "Onboarding Status": clientOnboardingStatus(client.status),
        "Profile Complete": false,
        "Orientation Complete": false,
      };
      if (profile.phone) fields["Phone"] = profile.phone;
      const synced = await upsertAirtable(airtableToken, AIRTABLE_CLIENTS_TABLE_ID, fields);
      return json({ ok: true, recordType, airtableRecordId: synced.id }, 200, origin);
    }

    if (profile.role !== "coach" && user.user_metadata?.requested_account_type !== "coach") {
      return json({ error: "Coach account required." }, 403, origin);
    }
    const { data: application, error: applicationError } = await admin
      .from("coach_marketplace_applications")
      .select("id,display_name,headline,bio,professional_title,professional_bio,application_status,credentials,created_at")
      .eq("applicant_user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (applicationError) throw new Error("Unable to retrieve the coach application.");
    if (!application) return json({ ok: true, skipped: true, reason: "coach_application_not_submitted" }, 202, origin);

    const fullName = application.display_name?.trim() || profile.full_name?.trim() || user.email?.split("@")[0] || "CareerDev Coach";
    const status = coachApplicationStatus(application.application_status);
    const profileComplete = Boolean(
      application.display_name?.trim() &&
      application.headline?.trim() &&
      application.bio?.trim() &&
      application.professional_title?.trim()
    );
    const fields: Record<string, unknown> = {
      "Coach Record": `Coach — ${fullName}`,
      "Platform User ID": user.id,
      "Full Name": fullName,
      "Email": profile.email || user.email || "",
      "Application Date": dateOnly(application.created_at),
      "Application Status": status,
      "Credential Verification": "Not Started",
      "Professional Profile Complete": profileComplete,
      "Onboarding Video Sent": false,
      "Marketplace Readiness": "Not Ready",
    };
    if (application.professional_bio?.trim()) fields["Internal Review Notes"] = "Professional bio submitted with coach application; verify credentials and profile during admin review.";
    const synced = await upsertAirtable(airtableToken, AIRTABLE_COACHES_TABLE_ID, fields);
    return json({ ok: true, recordType, airtableRecordId: synced.id }, 200, origin);
  } catch (error) {
    console.error("CareerDev Airtable onboarding sync failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Onboarding synchronization failed. The platform registration remains saved." }, 502, origin);
  }
});
