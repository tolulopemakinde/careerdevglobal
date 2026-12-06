import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? "";
const brevoApiKey = Deno.env.get("BREVO_API_KEY") ?? "";
const responseHeaders = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function fallbackTemplate(eventType: string): number | null {
  const templates: Record<string, number> = {
    welcome: 1,
    order_received: 2,
    payment_successful: 3,
    order_status: 4,
    service_completed: 5,
    feedback_request: 6,
  };
  return templates[eventType] ?? null;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!supabaseUrl || !serviceKey || !brevoApiKey) {
    return json({ error: "CareerDev Global email delivery is not configured." }, 503);
  }

  const authorization = request.headers.get("Authorization") ?? "";
  if (!constantTimeEqual(authorization, \`Bearer \${serviceKey}\`)) {
    return json({ error: "Internal service authorization required." }, 401);
  }

  let body: { job_id?: unknown; processing_token?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }

  const jobId = typeof body.job_id === "string" ? body.job_id : "";
  const processingToken = typeof body.processing_token === "string" ? body.processing_token : "";
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(jobId) || !uuidPattern.test(processingToken)) {
    return json({ error: "A valid claimed email job is required." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: job, error: jobError } = await admin
    .from("email_notification_queue")
    .select("id,event_type,email,first_name,params,template_id,idempotency_key,status,processing_token")
    .eq("id", jobId)
    .maybeSingle();

  if (jobError || !job) return json({ error: "Email job was not found." }, 404);
  if (job.status !== "processing" || job.processing_token !== processingToken) {
    return json({ error: "Email job is not currently claimed by this worker." }, 409);
  }
  if (typeof job.email !== "string" || !job.email.includes("@") || !job.idempotency_key) {
    return json({ error: "Email job recipient or idempotency data is invalid." }, 422);
  }

  const templateId = Number(job.template_id ?? fallbackTemplate(job.event_type));
  if (![1, 2, 3, 4, 5, 6].includes(templateId)) {
    return json({ error: "Email job does not reference an approved CareerDev Global template." }, 422);
  }

  const params = job.params && typeof job.params === "object" && !Array.isArray(job.params)
    ? { ...job.params, FIRSTNAME: job.first_name || job.params.FIRSTNAME || "there" }
    : { FIRSTNAME: job.first_name || "there" };

  const sendResponse = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      accept: "application/json",
      "api-key": brevoApiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      to: [{ email: job.email, name: job.first_name || job.email }],
      templateId,
      params,
      headers: { idempotencyKey: job.idempotency_key },
      tags: ["careerdev-global", "platform-notification", String(job.event_type).slice(0, 50)],
    }),
    signal: AbortSignal.timeout(20000),
  });

  const result = await sendResponse.json().catch(() => ({}));
  if (sendResponse.ok) {
    return json({ sent: true, messageId: result?.messageId ?? null });
  }

  // Brevo rejects a repeated idempotency key without sending a second copy.
  if (
    (result?.code === "duplicate_parameter" || sendResponse.status === 409) &&
    String(result?.message ?? "").toLowerCase().includes("duplicate")
  ) {
    return json({ sent: true, deduplicated: true, messageId: null });
  }

  console.error("CareerDev Global Brevo delivery failed", {
    eventType: job.event_type,
    status: sendResponse.status,
    code: typeof result?.code === "string" ? result.code : "provider_error",
  });
  return json({
    error: "Brevo did not accept the transactional email.",
    providerStatus: sendResponse.status,
    providerCode: typeof result?.code === "string" ? result.code : null,
  }, 502);
});
