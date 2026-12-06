import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? "";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!supabaseUrl || !serviceKey) return json({ error: "Email dispatcher is not configured." }, 503);

  const authorization = request.headers.get("Authorization") ?? "";
  if (!constantTimeEqual(authorization, \`Bearer \${serviceKey}\`)) {
    return json({ error: "Internal service authorization required." }, 401);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: jobs, error: claimError } = await admin.rpc("claim_careerdev_email_jobs", {
    p_limit: 20,
    p_stale_after_seconds: 300,
  });
  if (claimError) {
    console.error("CareerDev email job claim failed:", claimError.message);
    return json({ error: "Could not claim email jobs." }, 500);
  }

  const results: Array<{ id: string; status: string; deduplicated?: boolean }> = [];
  for (const job of (jobs ?? [])) {
    let sent = false;
    let messageId: string | null = null;
    let failure = "Email delivery did not complete.";

    try {
      const response = await fetch(
        \`\${supabaseUrl}/functions/v1/careerdev-email-notifications\`,
        {
          method: "POST",
          headers: {
            Authorization: \`Bearer \${serviceKey}\`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            job_id: job.id,
            processing_token: job.processing_token,
          }),
          signal: AbortSignal.timeout(25000),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (response.ok && payload?.sent === true) {
        sent = true;
        messageId = typeof payload.messageId === "string" ? payload.messageId : null;
        results.push({
          id: job.id,
          status: "sent",
          ...(payload.deduplicated === true ? { deduplicated: true } : {}),
        });
      } else {
        failure = typeof payload?.error === "string" ? payload.error : \`Email sender returned HTTP \${response.status}.\`;
        results.push({ id: job.id, status: "retry_or_failed" });
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : "Email sender request failed.";
      results.push({ id: job.id, status: "retry_or_failed" });
    }

    const { data: completed, error: completionError } = await admin.rpc("complete_careerdev_email_job", {
      p_job_id: job.id,
      p_processing_token: job.processing_token,
      p_sent: sent,
      p_provider_message_id: messageId,
      p_error: sent ? null : failure,
    });

    if (completionError || completed !== true) {
      console.error("CareerDev email job completion was not recorded", {
        jobId: job.id,
        error: completionError?.message ?? "claim token no longer matches",
      });
    }
  }

  return json({
    ok: true,
    claimed: (jobs ?? []).length,
    processed: results.length,
    sent: results.filter((item) => item.status === "sent").length,
    retryOrFailed: results.filter((item) => item.status === "retry_or_failed").length,
    results,
  });
});
