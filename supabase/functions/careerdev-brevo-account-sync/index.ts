import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const TRUSTED_PROJECT_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BREVO_API_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const ALLOWED_ORIGINS = new Set([
  "https://careerdevglobal.com",
  "https://www.careerdevglobal.com",
  "http://localhost:3000",
]);

type Profile = {
  id: string; role: string; full_name: string; email: string | null;
  phone: string | null; country: string | null; timezone: string | null;
  status: string; created_at: string;
};

function json(body: unknown, status = 200, origin?: string) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(JSON.stringify(body), { status, headers });
}

function bearerToken(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
}

function isServiceRoleKey(apiKey: string) {
  return Boolean(TRUSTED_PROJECT_KEY && apiKey === TRUSTED_PROJECT_KEY);
}

async function requireCaller(token: string, apiKey: string) {
  if (isServiceRoleKey(apiKey)) return { service: true, userId: null as string | null, role: null as string | null };
  if (!token) throw new Error("AUTH_REQUIRED");
  const auth = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user) throw new Error("INVALID_SESSION");
  const admin = createClient(SUPABASE_URL, TRUSTED_PROJECT_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: profile, error: profileError } = await admin
    .from("profiles").select("role,status").eq("id", data.user.id).maybeSingle();
  if (profileError || !profile || !["admin", "staff"].includes(profile.role) || profile.status !== "active") {
    throw new Error("ADMIN_REQUIRED");
  }
  return { service: false, userId: data.user.id, role: profile.role as string };
}

async function brevoUpsert(email: string, attributes: Record<string, string | boolean>) {
  const response = await fetch("https://api.brevo.com/v3/contacts", {
    method: "POST",
    headers: { "api-key": BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email, attributes, updateEnabled: true }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const code = typeof body?.code === "string" ? body.code : "BREVO_REQUEST_FAILED";
    throw new Error(`Brevo rejected contact sync (${response.status}; ${code}).`);
  }
}

async function buildAttributes(admin: ReturnType<typeof createClient>, profile: Profile) {
  const email = (profile.email ?? "").trim().toLowerCase();
  const [clientResult, coachResult, staffResult, preferenceResult, pilotResult] = await Promise.all([
    admin.from("clients").select("status").eq("profile_id", profile.id).maybeSingle(),
    admin.from("coaches").select("application_status,verified_at,approved_at").eq("profile_id", profile.id).maybeSingle(),
    admin.from("staff").select("active,department,job_title").eq("profile_id", profile.id).maybeSingle(),
    admin.from("marketplace_notification_preferences").select("marketing_enabled,email_enabled").eq("profile_id", profile.id).maybeSingle(),
    email ? admin.from("pilot_signups").select("pilot_consent").ilike("email", email).order("created_at", { ascending: false }).limit(1).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  for (const result of [clientResult, coachResult, staffResult, preferenceResult, pilotResult]) {
    if (result.error) throw new Error("Unable to read account synchronization attributes.");
  }

  const userType = profile.role === "admin" || profile.role === "staff" ? "Staff" :
    profile.role === "coach" ? "Coach" : "Client";
  const marketingConsent = preferenceResult.data?.marketing_enabled === true;
  const { data: authUserResult, error: authUserError } = await admin.auth.admin.getUserById(profile.id);
  if (authUserError) throw new Error("Unable to read account consent metadata.");
  const pilotConsent = pilotResult.data?.pilot_consent === true ||
    authUserResult.user?.user_metadata?.pilot_tester === true;
  const attributes: Record<string, string | boolean> = {
    CDG_USER_TYPE: userType === "Client" ? "1" : userType === "Coach" ? "2" : "3",
    CDG_ACCOUNT_STATUS: profile.status,
    CDG_MARKETING_CONSENT: marketingConsent,
    CDG_PILOT_CONSENT: pilotConsent,
  };
  if (profile.full_name) {
    const parts = profile.full_name.trim().split(/\s+/);
    attributes.FIRSTNAME = parts.shift() ?? "";
    if (parts.length) attributes.LASTNAME = parts.join(" ");
  }
  if (profile.phone) attributes.SMS = profile.phone;
  if (profile.timezone) attributes.CONTACT_TIMEZONE = profile.timezone;
  if (clientResult.data) attributes.CDG_ONBOARDING_STATUS = clientResult.data.status;
  if (coachResult.data) {
    attributes.CDG_APPLICATION_STATUS = coachResult.data.application_status;
    attributes.CDG_COACH_VERIFIED = Boolean(coachResult.data.verified_at);
    attributes.CDG_COACH_APPROVED = Boolean(coachResult.data.approved_at);
  }
  if (staffResult.data) {
    attributes.CDG_STAFF_ACTIVE = Boolean(staffResult.data.active);
    if (staffResult.data.department) attributes.CDG_DEPARTMENT = staffResult.data.department;
    if (staffResult.data.job_title) attributes.CDG_JOB_TITLE = staffResult.data.job_title;
  }
  if (preferenceResult.data) attributes.CDG_EMAIL_NOTIFICATIONS = preferenceResult.data.email_enabled === true;
  return attributes;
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
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed." }, 403, origin);
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !TRUSTED_PROJECT_KEY || !BREVO_API_KEY) {
    return json({ error: "Account synchronization is not configured." }, 503, origin);
  }

  try {
    const caller = await requireCaller(bearerToken(request), request.headers.get("apikey") ?? "");
    const body = await request.json().catch(() => ({}));
    const mode = body?.mode;
    if (mode !== "dry_run" && mode !== "process_queue") {
      return json({ error: "A valid synchronization mode is required." }, 400, origin);
    }
    const admin = createClient(SUPABASE_URL, TRUSTED_PROJECT_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (mode === "dry_run") {
      if (caller.service) return json({ error: "Use process_queue for service calls." }, 400, origin);
      const requestedId = typeof body?.profileId === "string" ? body.profileId : caller.userId;
      if (requestedId !== caller.userId && caller.role !== "admin") {
        return json({ error: "Administrator access is required to preview another account." }, 403, origin);
      }
      const { data: profile, error } = await admin.from("profiles")
        .select("id,role,full_name,email,phone,country,timezone,status,created_at")
        .eq("id", requestedId).maybeSingle();
      if (error || !profile) return json({ error: "Profile not found." }, 404, origin);
      const attributes = await buildAttributes(admin, profile as Profile);
      return json({ ok: true, mode, emailPresent: Boolean(profile.email), attributes, writesPerformed: false, emailsSent: 0 }, 200, origin);
    }

    if (!caller.service) return json({ error: "Service authorization required for queue processing." }, 403, origin);
    const { data: jobs, error: claimError } = await admin.rpc("claim_brevo_contact_sync_jobs", { p_limit: 20 });
    if (claimError) throw new Error("Unable to claim contact synchronization jobs.");
    const results: Array<{ id: number; status: string }> = [];
    for (const job of jobs ?? []) {
      try {
        const { data: profile, error } = await admin.from("profiles")
          .select("id,role,full_name,email,phone,country,timezone,status,created_at")
          .eq("id", job.profile_id).maybeSingle();
        if (error) throw new Error("Profile lookup failed.");
        if (!profile?.email) throw new Error("Profile has no email address.");
        const attributes = await buildAttributes(admin, profile as Profile);
        await brevoUpsert(profile.email.trim().toLowerCase(), attributes);
        await admin.rpc("finish_brevo_contact_sync_job", { p_id: job.id, p_error: null });
        results.push({ id: job.id, status: "synced" });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown synchronization error.";
        await admin.rpc("finish_brevo_contact_sync_job", { p_id: job.id, p_error: message });
        results.push({ id: job.id, status: "retry_scheduled" });
      }
    }
    return json({ ok: true, processed: results.length, results, emailsSent: 0, listMembershipChanged: false }, 200, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error.";
    const status = message === "AUTH_REQUIRED" || message === "INVALID_SESSION" ? 401 :
      message === "ADMIN_REQUIRED" ? 403 : 500;
    return json({ error: status === 401 ? "Valid authentication is required." :
      status === 403 ? "Active staff or administrator access is required." : "Contact synchronization failed." }, status, origin);
  }
});
