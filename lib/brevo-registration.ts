import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Requests a server-verified Brevo registration event.
 * Delivery is intentionally best-effort for the user-facing verification flow:
 * an email provider outage must not prevent a verified user from accessing CDG.
 * The Edge Function persists delivery state and rejects duplicate user/event pairs.
 */
export async function dispatchBrevoRegistrationEvent(
  supabase: SupabaseClient,
): Promise<void> {
  try {
    const { error } = await supabase.functions.invoke(
      'careerdev-brevo-registration-event',
      { body: {} },
    );
    if (error) {
      console.warn('Brevo registration event delivery deferred:', error.message);
    }
  } catch (error) {
    console.warn(
      'Brevo registration event request failed:',
      error instanceof Error ? error.message : 'Unknown error',
    );
  }
}
