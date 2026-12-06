import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ??
  Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const TRUSTED_PROJECT_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ALLOWED_ORIGINS = new Set([
  "https://careerdevglobal.com",
  "https://www.careerdevglobal.com",
  "http://localhost:3000",
]);

type Profile = {
  id: string;
  role: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  country: string | null;
  timezone: string | null;
  status: string;
  created_at: string;
};

function json(body: unknown, status = 200, origin?: string) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function bearerToken(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] ??
    "";
}

function isServiceRoleKey(apiKey: string) {
  return Boolean(TRUSTED_PROJECT_KEY && apiKey === TRUSTED_PROJECT_KEY);
}

async function requireCaller(
  token: string,
  apiKey: string,
  allowedRoles: string[] = ["admin", "staff"],
) {
  if (isServiceRoleKey(apiKey)) {
    return {
      service: true,
      userId: null as string | null,
      role: null as string | null,
    };
  }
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
    .from("profiles").select("role,status").eq("id", data.user.id)
    .maybeSingle();
  if (
    profileError || !profile || !allowedRoles.includes(profile.role) ||
    profile.status !== "active"
  ) {
    throw new Error(
      allowedRoles.includes("client")
        ? "EMAIL_CONSENT_ROLE_REQUIRED"
        : "ADMIN_REQUIRED",
    );
  }
  return { service: false, userId: data.user.id, role: profile.role as string };
}

async function getBrevoApiKey(admin: any): Promise<string> {
  const { data, error } = await admin.rpc("get_brevo_api_key");
  if (error || typeof data !== "string" || !data.trim()) {
    throw new Error("Brevo API key is unavailable from Supabase Vault.");
  }
  return data.trim();
}

async function brevoUpsert(
  apiKey: string,
  email: string,
  attributes: Record<string, string | boolean>,
  listIds: number[],
  unlinkListIds: number[],
) {
  const response = await fetch("https://api.brevo.com/v3/contacts", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      email,
      attributes,
      ...(listIds.length ? { listIds } : {}),
      ...(unlinkListIds.length ? { unlinkListIds } : {}),
      updateEnabled: true,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const code = typeof body?.code === "string"
      ? body.code
      : "BREVO_REQUEST_FAILED";
    throw new Error(
      `Brevo rejected contact sync (${response.status}; ${code}).`,
    );
  }
}

async function buildAttributes(
  admin: any,
  profile: Profile,
) {
  const email = (profile.email ?? "").trim().toLowerCase();
  const [
    clientResult,
    coachResult,
    staffResult,
    preferenceResult,
    pilotResult,
  ] = await Promise.all([
    admin.from("clients").select("status").eq("profile_id", profile.id)
      .maybeSingle(),
    admin.from("coaches").select("application_status,verified_at,approved_at")
      .eq("profile_id", profile.id).maybeSingle(),
    admin.from("staff").select("active,department,job_title").eq(
      "profile_id",
      profile.id,
    ).maybeSingle(),
    admin.from("marketplace_notification_preferences").select("email_enabled")
      .eq("profile_id", profile.id).maybeSingle(),
    email
      ? admin.from("pilot_signups").select("pilot_consent").ilike(
        "email",
        email,
      ).order("created_at", { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  for (
    const result of [
      clientResult,
      coachResult,
      staffResult,
      preferenceResult,
      pilotResult,
    ]
  ) {
    if (result.error) {
      throw new Error("Unable to read account synchronization attributes.");
    }
  }

  const userType = profile.role === "admin" || profile.role === "staff"
    ? "Staff"
    : profile.role === "coach"
    ? "Coach"
    : "Client";
  const { data: authUserResult, error: authUserError } = await admin.auth.admin
    .getUserById(profile.id);
  if (authUserError) {
    throw new Error("Unable to read account consent metadata.");
  }
  const emailFollowUpConsent = profile.status === "active" &&
    authUserResult.user?.user_metadata?.email_follow_up_consent === true;
  const pilotConsent = pilotResult.data?.pilot_consent === true ||
    authUserResult.user?.user_metadata?.pilot_tester === true;
  const attributes: Record<string, string | boolean> = {
    CDG_USER_TYPE: userType === "Client"
      ? "1"
      : userType === "Coach"
      ? "2"
      : "3",
    CDG_ACCOUNT_STATUS: profile.status,
    CDG_MARKETING_CONSENT: emailFollowUpConsent,
    CDG_PILOT_CONSENT: pilotConsent,
  };
  if (profile.full_name) {
    const parts = profile.full_name.trim().split(/\s+/);
    attributes.FIRSTNAME = parts.shift() ?? "";
    if (parts.length) attributes.LASTNAME = parts.join(" ");
  }
  if (profile.phone) attributes.SMS = profile.phone;
  if (profile.timezone) attributes.CONTACT_TIMEZONE = profile.timezone;
  if (clientResult.data) {
    attributes.CDG_ONBOARDING_STATUS = clientResult.data.status;
  }
  if (coachResult.data) {
    attributes.CDG_APPLICATION_STATUS = coachResult.data.application_status;
    attributes.CDG_COACH_VERIFIED = Boolean(coachResult.data.verified_at);
    attributes.CDG_COACH_APPROVED = Boolean(coachResult.data.approved_at);
  }
  if (staffResult.data) {
    attributes.CDG_STAFF_ACTIVE = Boolean(staffResult.data.active);
    if (staffResult.data.department) {
      attributes.CDG_DEPARTMENT = staffResult.data.department;
    }
    if (staffResult.data.job_title) {
      attributes.CDG_JOB_TITLE = staffResult.data.job_title;
    }
  }
  if (preferenceResult.data) {
    attributes.CDG_EMAIL_NOTIFICATIONS =
      preferenceResult.data.email_enabled === true;
  }
  // Lists 4 (Client) and 5 (Coach) are operational enrollment lists. They
  // trigger the existing onboarding automations and are populated only by the
  // verified account-created event handoff workflows. Profile/consent sync must
  // never add or remove these memberships; consent remains a separate attribute.
  return { attributes, emailFollowUpConsent, listIds: [], unlinkListIds: [] };
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin") ?? undefined;
  if (request.method === "OPTIONS") {
    const headers = new Headers({
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "authorization, apikey, content-type, x-client-info",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    });
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      headers.set("Access-Control-Allow-Origin", origin);
    }
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405, origin);
  }
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return json({ error: "Origin not allowed." }, 403, origin);
  }
  const body = await request.json().catch(() => ({}));
  const mode = body?.mode;
  if (
    !SUPABASE_URL || !SUPABASE_ANON_KEY || !TRUSTED_PROJECT_KEY ||
    false
  ) {
    return json(
      { error: "Account synchronization is not configured." },
      503,
      origin,
    );
  }

  try {
    if (
      mode !== "dry_run" && mode !== "process_queue" &&
      mode !== "process_account_events" && mode !== "update_consent"
    ) {
      return json(
        { error: "A valid synchronization mode is required." },
        400,
        origin,
      );
    }
    const caller = await requireCaller(
      bearerToken(request),
      request.headers.get("apikey") ?? "",
      mode === "update_consent" ? ["client", "coach"] : ["admin", "staff"],
    );
    const admin = createClient(SUPABASE_URL, TRUSTED_PROJECT_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (mode === "update_consent") {
      if (
        caller.service || !caller.userId || typeof body?.consent !== "boolean"
      ) {
        return json(
          {
            error:
              "A signed-in Client or Coach and a boolean consent value are required.",
          },
          400,
          origin,
        );
      }
      const { data: current, error: currentError } = await admin.auth.admin
        .getUserById(caller.userId);
      if (currentError || !current.user) {
        throw new Error("Unable to update email preferences.");
      }
      const consent = body.consent === true;
      const { error: updateError } = await admin.auth.admin.updateUserById(
        caller.userId,
        {
          user_metadata: {
            ...(current.user.user_metadata ?? {}),
            email_follow_up_consent: consent,
            email_follow_up_consent_at: consent
              ? new Date().toISOString()
              : null,
            email_follow_up_consent_source: consent ? "account_settings" : null,
          },
        },
      );
      if (updateError) throw new Error("Unable to save email preferences.");
      const { error: queueError } = await admin.from("brevo_contact_sync_queue")
        .insert({
          profile_id: caller.userId,
          event_source: "email_follow_up_consent",
        });
      if (queueError) {
        throw new Error(
          "Email preference saved, but contact synchronization could not be queued.",
        );
      }
      return json(
        { ok: true, consent, queued: true, emailsSent: 0 },
        200,
        origin,
      );
    }

    if (mode === "dry_run") {
      if (caller.service) {
        return json(
          { error: "Use process_queue for service calls." },
          400,
          origin,
        );
      }
      const requestedId = typeof body?.profileId === "string"
        ? body.profileId
        : caller.userId;
      if (requestedId !== caller.userId && caller.role !== "admin") {
        return json(
          {
            error:
              "Administrator access is required to preview another account.",
          },
          403,
          origin,
        );
      }
      const { data: profile, error } = await admin.from("profiles")
        .select(
          "id,role,full_name,email,phone,country,timezone,status,created_at",
        )
        .eq("id", requestedId).maybeSingle();
      if (error || !profile) {
        return json({ error: "Profile not found." }, 404, origin);
      }
      const sync = await buildAttributes(admin, profile as Profile);
      return json(
        {
          ok: true,
          mode,
          emailPresent: Boolean(profile.email),
          attributes: sync.attributes,
          emailFollowUpConsent: sync.emailFollowUpConsent,
          plannedListIds: sync.listIds,
          plannedUnlinkListIds: sync.unlinkListIds,
          writesPerformed: false,
          emailsSent: 0,
        },
        200,
        origin,
      );
    }

    if (!caller.service) {
      return json(
        { error: "Service authorization required for queue processing." },
        403,
        origin,
      );
    }
    const results: Array<{ id: number; status: string }> = [];
    if (mode === "process_queue") {
      const brevoApiKey = await getBrevoApiKey(admin);
      const { data: jobs, error: claimError } = await admin.rpc(
        "claim_brevo_contact_sync_jobs",
        { p_limit: 20 },
      );
      if (claimError) {
        throw new Error("Unable to claim contact synchronization jobs.");
      }
      for (const job of jobs ?? []) {
        try {
          const { data: profile, error } = await admin.from("profiles")
            .select(
              "id,role,full_name,email,phone,country,timezone,status,created_at",
            )
            .eq("id", job.profile_id).maybeSingle();
          if (error) throw new Error("Profile lookup failed.");
          if (!profile || !profile.email?.trim()) {
            const reason = !profile
              ? "Profile no longer exists."
              : "Profile has no email address.";
            const { error: finishError } = await admin.rpc(
              "finish_brevo_contact_sync_job",
              {
                p_id: job.id,
                p_error: reason,
                p_terminal: true,
              },
            );
            if (finishError) {
              throw new Error(
                "Unable to mark an incomplete contact record as skipped.",
              );
            }
            results.push({
              id: job.id,
              status: !profile
                ? "skipped_missing_profile"
                : "skipped_missing_email",
            });
            continue;
          }
          const sync = await buildAttributes(admin, profile as Profile);
          await brevoUpsert(
            brevoApiKey,
            profile.email.trim().toLowerCase(),
            sync.attributes,
            sync.listIds,
            sync.unlinkListIds,
          );
          const { error: finishError } = await admin.rpc(
            "finish_brevo_contact_sync_job",
            { p_id: job.id, p_error: null },
          );
          if (finishError) {
            throw new Error(
              "Brevo contact was updated but queue completion could not be recorded.",
            );
          }
          results.push({ id: job.id, status: "synced" });
        } catch (error) {
          const message = error instanceof Error
            ? error.message
            : "Unknown synchronization error.";
          await admin.rpc("finish_brevo_contact_sync_job", {
            p_id: job.id,
            p_error: message,
          });
          results.push({ id: job.id, status: "retry_scheduled" });
        }
      }
    }
    // Account-created events have a dedicated mode and cannot drain or touch the
    // contact-sync backfill queue. Ambiguous outcomes go to manual review rather
    // than automatic retry, because Brevo's Events API has no idempotency key.
    const accountEventResults: Array<{ id: number; status: string }> = [];
    if (mode === "process_account_events") {
      const brevoApiKey = await getBrevoApiKey(admin);
      const { data: accountEventJobs, error: accountEventClaimError } =
        await admin.rpc("claim_brevo_account_event_jobs", { p_limit: 20 });
      if (accountEventClaimError) {
        throw new Error("Unable to claim verified account events.");
      }
      for (const job of accountEventJobs ?? []) {
        try {
          const { data: authResult, error: authLookupError } = await admin.auth
            .admin.getUserById(job.user_id);
          const authUser = authResult?.user;
          const verifiedEmail = (authUser?.email ?? "").trim().toLowerCase();
          if (
            authLookupError || !authUser ||
            !authUser.email_confirmed_at ||
            verifiedEmail !== job.email.trim().toLowerCase() ||
            authUser.user_metadata?.requested_account_type !== job.account_type
          ) {
            const { error: reviewError } = await admin.rpc(
              "finish_brevo_account_event_job",
              {
                p_id: job.id,
                p_status: "review",
                p_error:
                  "The verified Auth account no longer matches the queued signup event.",
              },
            );
            if (reviewError) {
              throw new Error(
                "Unable to flag an Auth mismatch for manual review.",
              );
            }
            accountEventResults.push({
              id: job.id,
              status: "manual_review_auth_mismatch",
            });
            continue;
          }

          const { data: eventProfile, error: eventProfileError } = await admin
            .from("profiles")
            .select(
              "id,role,full_name,email,phone,country,timezone,status,created_at",
            )
            .eq("id", job.user_id)
            .maybeSingle();
          if (eventProfileError) {
            throw new Error(
              "Unable to verify the account profile for this event.",
            );
          }
          if (
            !eventProfile ||
            eventProfile.role !== job.account_type ||
            eventProfile.status !== "active" ||
            (eventProfile.email ?? "").trim().toLowerCase() !== verifiedEmail
          ) {
            const { error: reviewError } = await admin.rpc(
              "finish_brevo_account_event_job",
              {
                p_id: job.id,
                p_status: "review",
                p_error:
                  "Verified signup did not match an active Client/Coach profile.",
              },
            );
            if (reviewError) {
              throw new Error(
                "Unable to flag a profile mismatch for manual review.",
              );
            }
            accountEventResults.push({
              id: job.id,
              status: "manual_review_profile_mismatch",
            });
            continue;
          }

          const sync = await buildAttributes(admin, eventProfile as Profile);
          const targetListId = job.account_type === "coach" ? 5 : 4;
          await brevoUpsert(brevoApiKey, verifiedEmail, sync.attributes, [targetListId], []);
          const { error: finishError } = await admin.rpc(
            "finish_brevo_account_event_job",
            {
              p_id: job.id,
              p_status: "sent",
              p_error: null,
            },
          );
          if (finishError) {
            throw new Error(
              "Brevo list enrollment succeeded but queue completion could not be recorded.",
            );
          }
          accountEventResults.push({
            id: job.id,
            status: job.account_type === "coach"
              ? "enrolled_in_coach_list"
              : "enrolled_in_client_list",
          });
        } catch (error) {
          const message = error instanceof Error
            ? error.message
            : "Unknown account enrollment outcome.";
          await admin.rpc("finish_brevo_account_event_job", {
            p_id: job.id,
            p_status: "review",
            p_error: message,
          });
          accountEventResults.push({ id: job.id, status: "manual_review" });
        }
      }
    }
    return json(
      {
        ok: true,
        processed: results.length,
        results,
        accountEventsProcessed: accountEventResults.length,
        accountEventResults,
        emailsSent: 0,
        listMembershipManaged: mode === "process_account_events",
        queueMode: mode,
      },
      200,
      origin,
    );
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Unexpected error.";
    const status = message === "AUTH_REQUIRED" || message === "INVALID_SESSION"
      ? 401
      : message === "ADMIN_REQUIRED" ||
          message === "EMAIL_CONSENT_ROLE_REQUIRED"
      ? 403
      : 500;
    return json(
      {
        error: status === 401
          ? "Valid authentication is required."
          : status === 403
          ? (message === "EMAIL_CONSENT_ROLE_REQUIRED"
            ? "An active Client or Coach account is required."
            : "Active staff or administrator access is required.")
          : "Account synchronization failed.",
      },
      status,
      origin,
    );
  }
});
