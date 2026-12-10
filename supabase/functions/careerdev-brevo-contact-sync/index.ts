import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const BASE_ID = "appORPI1SBU9qrIwT";
const TABLES = {
  clients: "tbl813lCszzlIaFrX",
  coaches: "tbls8LdySt4a0ZuDw",
  staff: "tblFaBHYhbvLUCj0v",
  tasks: "tblkNjTKcgVQHFVvA",
  communications: "tbl0xyL1tLAnsD8MY",
};
const ALLOWED_ORIGINS = new Set([
  "https://careerdevglobal.com",
  "https://www.careerdevglobal.com",
  "http://localhost:3000",
]);
const ATTRIBUTES = [
  "CDG_USER_TYPE",
  "CDG_PROFILE_COMPLETE",
  "CDG_ONBOARDING_STATUS",
  "CDG_APPLICATION_STATUS",
  "CDG_CREDENTIAL_STATUS",
  "CDG_OUTSTANDING_TASKS",
  "CDG_REMINDER_ELIGIBLE",
  "CDG_LAST_REMINDER_AT",
] as const;

type AirtableRecord = { id: string; fields: Record<string, unknown> };
type ContactPlan = {
  email: string;
  userType: "Client" | "Coach" | "Staff";
  attributes: Record<string, string | number | boolean>;
  reminderEligible: boolean;
  outstandingTasks: number;
  lastReminderAt?: string;
};

function json(body: unknown, status = 200, origin?: string) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(JSON.stringify(body), { status, headers });
}

function linkedIds(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function bool(value: unknown): boolean {
  return value === true;
}

function emailKey(value: unknown): string {
  return text(value).toLowerCase();
}

function successfulReminderStatus(value: unknown): boolean {
  return value === "Sent" || value === "Delivered";
}

async function fetchWithRetry(url: string, init: RequestInit, label: string): Promise<Response> {
  let lastResponse: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    if (response.status !== 429 && response.status < 500) return response;
    lastResponse = response;
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
  }
  throw new Error(`${label} temporarily unavailable (${lastResponse?.status ?? "network error"}).`);
}

async function listAirtableRecords(
  token: string,
  tableId: string,
  fieldNames: string[],
): Promise<AirtableRecord[]> {
  const records: AirtableRecord[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${BASE_ID}/${tableId}`);
    url.searchParams.set("pageSize", "100");
    for (const field of fieldNames) url.searchParams.append("fields[]", field);
    if (offset) url.searchParams.set("offset", offset);
    const response = await fetchWithRetry(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    }, "Airtable read");
    if (!response.ok) throw new Error(`Airtable read failed (${response.status}).`);
    const payload = await response.json();
    if (!Array.isArray(payload.records)) throw new Error("Airtable returned an invalid records response.");
    records.push(...payload.records);
    offset = typeof payload.offset === "string" ? payload.offset : undefined;
    if (records.length > 5000) throw new Error("Sync stopped: more than 5,000 Airtable records require a reviewed batch strategy.");
  } while (offset);
  return records as AirtableRecord[];
}

function buildPlans(
  clients: AirtableRecord[],
  coaches: AirtableRecord[],
  staff: AirtableRecord[],
  tasks: AirtableRecord[],
  communications: AirtableRecord[],
): ContactPlan[] {
  const openTaskIds = new Set(
    tasks
      .filter((record) => !["Completed", "Cancelled"].includes(text(record.fields.Status)))
      .map((record) => record.id),
  );
  const taskCount = (ids: string[]) => ids.filter((id) => openTaskIds.has(id)).length;

  const lastReminderByEmail = new Map<string, string>();
  for (const record of communications) {
    const f = record.fields;
    if (
      text(f["Channel"]) !== "Brevo Email" ||
      text(f["Template / Purpose"]) !== "Profile Reminder" ||
      !successfulReminderStatus(f["Delivery Status"])
    ) continue;
    const email = emailKey(f["Recipient Email"]);
    const sentAt = text(f["Sent At"]);
    if (!email || !sentAt || Number.isNaN(Date.parse(sentAt))) continue;
    const previous = lastReminderByEmail.get(email);
    if (!previous || Date.parse(sentAt) > Date.parse(previous)) lastReminderByEmail.set(email, sentAt);
  }

  const plans: ContactPlan[] = [];
  for (const record of clients) {
    const f = record.fields;
    const email = emailKey(f.Email);
    if (!email) continue;
    const status = text(f["Onboarding Status"]);
    const profileComplete = bool(f["Profile Complete"]);
    const outstandingTasks = taskCount(linkedIds(f["Onboarding Tasks"]));
    const eligible = status !== "Inactive" && ( !profileComplete || status !== "Onboarding Completed" || outstandingTasks > 0);
    const lastReminderAt = lastReminderByEmail.get(email);
    plans.push({
      email,
      userType: "Client",
      attributes: {
        CDG_USER_TYPE: "Client",
        CDG_PROFILE_COMPLETE: profileComplete,
        CDG_ONBOARDING_STATUS: status,
        CDG_OUTSTANDING_TASKS: outstandingTasks,
        CDG_REMINDER_ELIGIBLE: eligible,
        ...(lastReminderAt ? { CDG_LAST_REMINDER_AT: lastReminderAt.slice(0, 10) } : {}),
      },
      reminderEligible: eligible,
      outstandingTasks,
      ...(lastReminderAt ? { lastReminderAt } : {}),
    });
  }

  for (const record of coaches) {
    const f = record.fields;
    const email = emailKey(f.Email);
    if (!email) continue;
    const applicationStatus = text(f["Application Status"]);
    const credentialStatus = text(f["Credential Verification"]);
    const profileComplete = bool(f["Professional Profile Complete"]);
    const outstandingTasks = taskCount(linkedIds(f["Onboarding Tasks"]));
    const terminal = ["Approved", "Rejected", "Withdrawn"].includes(applicationStatus);
    const eligible = !terminal && (
      !profileComplete ||
      credentialStatus !== "Verified" ||
      applicationStatus === "Documentation Pending" ||
      applicationStatus === "Verification in Progress" ||
      outstandingTasks > 0
    );
    const lastReminderAt = lastReminderByEmail.get(email);
    plans.push({
      email,
      userType: "Coach",
      attributes: {
        CDG_USER_TYPE: "Coach",
        CDG_PROFILE_COMPLETE: profileComplete,
        CDG_ONBOARDING_STATUS: applicationStatus,
        CDG_APPLICATION_STATUS: applicationStatus,
        CDG_CREDENTIAL_STATUS: credentialStatus,
        CDG_OUTSTANDING_TASKS: outstandingTasks,
        CDG_REMINDER_ELIGIBLE: eligible,
        ...(lastReminderAt ? { CDG_LAST_REMINDER_AT: lastReminderAt.slice(0, 10) } : {}),
      },
      reminderEligible: eligible,
      outstandingTasks,
      ...(lastReminderAt ? { lastReminderAt } : {}),
    });
  }

  for (const record of staff) {
    const f = record.fields;
    if (!bool(f.Active)) continue;
    const email = emailKey(f["Work Email"]);
    if (!email) continue;
    const outstandingTasks = taskCount(linkedIds(f["Onboarding Tasks"]));
    plans.push({
      email,
      userType: "Staff",
      attributes: {
        CDG_USER_TYPE: "Staff",
        CDG_PROFILE_COMPLETE: true,
        CDG_ONBOARDING_STATUS: "Internal Staff",
        CDG_OUTSTANDING_TASKS: outstandingTasks,
        CDG_REMINDER_ELIGIBLE: false,
      },
      reminderEligible: false,
      outstandingTasks,
    });
  }

  const unique = new Map<string, ContactPlan>();
  for (const plan of plans) {
    const previous = unique.get(plan.email);
    if (previous && previous.userType !== plan.userType) {
      throw new Error(`Airtable contains an email assigned to multiple user types: ${plan.email}`);
    }
    unique.set(plan.email, plan);
  }
  return [...unique.values()];
}

async function findBrevoContact(apiKey: string, email: string): Promise<boolean> {
  const response = await fetchWithRetry(
    `https://api.brevo.com/v3/contacts/${encodeURIComponent(email)}`,
    { headers: { "api-key": apiKey, Accept: "application/json" } },
    "Brevo contact lookup",
  );
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Brevo contact lookup failed (${response.status}).`);
  return true;
}

async function updateBrevoContact(
  apiKey: string,
  email: string,
  attributes: Record<string, string | number | boolean>,
): Promise<void> {
  const response = await fetchWithRetry(
    `https://api.brevo.com/v3/contacts/${encodeURIComponent(email)}`,
    {
      method: "PUT",
      headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ attributes }),
    },
    "Brevo contact update",
  );
  if (!response.ok) throw new Error(`Brevo contact update failed (${response.status}).`);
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

  const authorization = request.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+.+/i.test(authorization)) return json({ error: "Authentication required." }, 401, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  const airtableToken = Deno.env.get("AIRTABLE_ACCESS_TOKEN");
  const brevoApiKey = Deno.env.get("BREVO_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey || !airtableToken || !brevoApiKey) {
    return json({ error: "Airtable/Brevo synchronization is not configured." }, 503, origin);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await callerClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401, origin);

  const { data: actor, error: actorError } = await admin
    .from("profiles").select("id,role,status").eq("id", user.id).maybeSingle();
  if (actorError || !actor || actor.role !== "admin" || actor.status !== "active") {
    return json({ error: "Active Administrator access is required." }, 403, origin);
  }

  let body: { mode?: unknown; emails?: unknown };
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2_048) return json({ error: "Request too large." }, 413, origin);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid request body." }, 400, origin);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Invalid request body." }, 400, origin);
  }
  const mode = body.mode === undefined ? "dry_run" : body.mode;
  if (mode !== "dry_run" && mode !== "apply") {
    return json({ error: "Mode must be dry_run or apply." }, 400, origin);
  }
  if (!Array.isArray(body.emails) || body.emails.length < 1 || body.emails.length > 25) {
    return json({ error: "Provide an explicit allowlist of 1 to 25 email addresses for this run." }, 400, origin);
  }
  const requestedEmails = [...new Set(body.emails.map(emailKey))];
  if (requestedEmails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return json({ error: "The email allowlist contains an invalid address." }, 400, origin);
  }

  try {
    const [clients, coaches, staff, tasks, communications] = await Promise.all([
      listAirtableRecords(airtableToken, TABLES.clients, ["Email", "Onboarding Status", "Profile Complete", "Onboarding Tasks"]),
      listAirtableRecords(airtableToken, TABLES.coaches, ["Email", "Application Status", "Credential Verification", "Professional Profile Complete", "Onboarding Tasks"]),
      listAirtableRecords(airtableToken, TABLES.staff, ["Work Email", "Active", "Onboarding Tasks"]),
      listAirtableRecords(airtableToken, TABLES.tasks, ["Status"]),
      listAirtableRecords(airtableToken, TABLES.communications, ["Audience", "Channel", "Template / Purpose", "Sent At", "Delivery Status", "Recipient Email"]),
    ]);
    const allPlans = buildPlans(clients, coaches, staff, tasks, communications);
    const requestedSet = new Set(requestedEmails);
    const plans = allPlans.filter((plan) => requestedSet.has(plan.email));
    const matchedAirtableEmails = new Set(plans.map((plan) => plan.email));
    const notInAirtable = requestedEmails.filter((email) => !matchedAirtableEmails.has(email));
    const results: Array<{ email: string; userType: string; result: string; attributes?: string[] }> = [];
    for (const plan of plans) {
      const exists = await findBrevoContact(brevoApiKey, plan.email);
      if (!exists) {
        results.push({ email: plan.email, userType: plan.userType, result: "contact_not_found_no_creation" });
        continue;
      }
      if (mode === "dry_run") {
        results.push({ email: plan.email, userType: plan.userType, result: "would_update", attributes: Object.keys(plan.attributes) });
        continue;
      }
      await updateBrevoContact(brevoApiKey, plan.email, plan.attributes);
      results.push({ email: plan.email, userType: plan.userType, result: "updated", attributes: Object.keys(plan.attributes) });
    }
    return json({
      ok: true,
      mode,
      requested: requestedEmails.length,
      total: plans.length,
      notInAirtable,
      matched: results.filter((item) => item.result !== "contact_not_found_no_creation").length,
      notFound: results.filter((item) => item.result === "contact_not_found_no_creation").length,
      updated: results.filter((item) => item.result === "updated").length,
      results,
      note: mode === "dry_run"
        ? "No Brevo contact attributes were changed. Missing contacts were not created."
        : "Only CDG-prefixed attributes were updated. Contact identity, consent, blocklist status and list membership were not changed.",
    }, 200, origin);
  } catch (error) {
    console.error("CareerDev Airtable-to-Brevo sync failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: error instanceof Error ? error.message : "Contact synchronization failed." }, 502, origin);
  }
});
