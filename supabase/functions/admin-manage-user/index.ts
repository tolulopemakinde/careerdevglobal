import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Authentication is required." }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  if (!url || !anon || !service) return json({ error: "User administration service is not configured." }, 503);

  const callerClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
  const admin = createClient(url, service);
  const { data: { user: caller }, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !caller) return json({ error: "Your session is invalid. Please sign in again." }, 401);

  const { data: actor, error: actorError } = await admin
    .from("profiles").select("id, role, status").eq("id", caller.id).maybeSingle();
  if (actorError || !actor || actor.role !== "admin" || actor.status !== "active") {
    return json({ error: "Active Administrator access is required." }, 403);
  }

  let body: { action?: string; user_id?: string; confirmation?: string; profile?: Record<string, unknown> };
  try { body = await req.json(); } catch { return json({ error: "Invalid request body." }, 400); }
  const action = body.action;
  const targetId = body.user_id;
  if (!["deactivate", "activate", "delete", "update_profile"].includes(String(action))) {
    return json({ error: "Unsupported user action." }, 400);
  }
  if (typeof targetId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)) {
    return json({ error: "A valid user ID is required." }, 400);
  }
  if (targetId === caller.id) return json({ error: "You cannot deactivate or delete your own administrator account." }, 400);

  const { data: target, error: targetError } = await admin
    .from("profiles").select("id, role, status, email").eq("id", targetId).maybeSingle();
  if (targetError || !target) return json({ error: "User not found." }, 404);
  if (target.role === "admin") {
    return json({ error: "Administrator accounts are protected from deactivation and deletion in the User Directory." }, 403);
  }

  if (action === "update_profile") {
    const input = body.profile;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return json({ error: "Profile details are required." }, 400);
    }
    const allowed = ["full_name", "phone", "country", "timezone", "bio", "linkedin_url"] as const;
    const patch: Record<string, string | null> = {};
    for (const key of allowed) {
      if (!(key in input)) continue;
      const value = input[key];
      if (value !== null && typeof value !== "string") {
        return json({ error: `Invalid value for ${key}.` }, 400);
      }
      const normalized = typeof value === "string" ? value.trim() : "";
      const limits: Record<(typeof allowed)[number], number> = {
        full_name: 160, phone: 40, country: 100, timezone: 100, bio: 3000, linkedin_url: 500,
      };
      if (normalized.length > limits[key]) return json({ error: `${key} is too long.` }, 400);
      patch[key] = normalized || null;
    }
    if (!patch.full_name) return json({ error: "Full name is required." }, 400);
    if (patch.linkedin_url) {
      try {
        const parsed = new URL(patch.linkedin_url);
        if (parsed.protocol !== "https:" || !/(^|\.)linkedin\.com$/i.test(parsed.hostname)) {
          return json({ error: "Enter a valid HTTPS LinkedIn URL." }, 400);
        }
      } catch {
        return json({ error: "Enter a valid HTTPS LinkedIn URL." }, 400);
      }
    }
    const { error: updateError } = await admin.from("profiles")
      .update({ ...patch, updated_at: new Date().toISOString() }).eq("id", targetId);
    if (updateError) return json({ error: "Could not update this user profile." }, 500);
    return json({ success: true, message: "User profile updated successfully." });
  }

  if (action === "delete") {
    const expected = String(target.email || "").trim().toLowerCase();
    if (!expected || String(body.confirmation || "").trim().toLowerCase() !== expected) {
      return json({ error: "The email confirmation did not match. No changes were made." }, 400);
    }
    // Disable the application profile before removing the Auth identity. If Auth deletion
    // is blocked (for example, by Storage ownership or a restrictive FK), restore its status.
    const { error: deactivateError } = await admin.from("profiles")
      .update({ status: "inactive", updated_at: new Date().toISOString() }).eq("id", targetId);
    if (deactivateError) return json({ error: "Could not prepare this account for deletion." }, 500);

    const { error: deleteError } = await admin.auth.admin.deleteUser(targetId, false);
    if (deleteError) {
      await admin.from("profiles").update({ status: target.status, updated_at: new Date().toISOString() }).eq("id", targetId);
      return json({
        error: "Supabase could not delete this account. It may own uploaded Storage files or have records that prevent deletion. No account deletion was completed; resolve those dependencies first.",
      }, 409);
    }
    return json({ success: true, message: "User authentication account deleted successfully." });
  }

  if (action === "deactivate") {
    const { error: profileError } = await admin.from("profiles")
      .update({ status: "inactive", updated_at: new Date().toISOString() }).eq("id", targetId);
    if (profileError) return json({ error: "Could not deactivate this user." }, 500);
    const { error: banError } = await admin.auth.admin.updateUserById(targetId, { ban_duration: "876000h" });
    if (banError) {
      await admin.from("profiles").update({ status: target.status, updated_at: new Date().toISOString() }).eq("id", targetId);
      return json({ error: "Could not fully disable sign-in for this user. The previous profile status was restored." }, 502);
    }
    let notificationQueued = false;
    if (target.status !== "inactive") {
      const { data: emailJobId, error: emailQueueError } = await admin.rpc("enqueue_careerdev_user_status_email", {
        p_user_id: targetId,
        p_new_status: "inactive",
      });
      notificationQueued = !emailQueueError && Boolean(emailJobId);
      if (emailQueueError) console.error("Account deactivation email was not queued:", emailQueueError.message);
    }
    return json({
      success: true,
      notificationQueued,
      message: "User deactivated. Sign-in is blocked and the profile data is retained.",
    });
  }

  const { error: unbanError } = await admin.auth.admin.updateUserById(targetId, { ban_duration: "none" });
  if (unbanError) return json({ error: "Could not restore sign-in for this user." }, 502);
  const { error: activateError } = await admin.from("profiles")
    .update({ status: "active", updated_at: new Date().toISOString() }).eq("id", targetId);
  if (activateError) {
    await admin.auth.admin.updateUserById(targetId, { ban_duration: "876000h" });
    return json({ error: "Could not reactivate the profile. Sign-in was re-blocked." }, 500);
  }
  let notificationQueued = false;
  if (target.status !== "active") {
    const { data: emailJobId, error: emailQueueError } = await admin.rpc("enqueue_careerdev_user_status_email", {
      p_user_id: targetId,
      p_new_status: "active",
    });
    notificationQueued = !emailQueueError && Boolean(emailJobId);
    if (emailQueueError) console.error("Account reactivation email was not queued:", emailQueueError.message);
  }
  return json({
    success: true,
    notificationQueued,
    message: "User reactivated successfully.",
  });
});
