import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Requests a server-verified Brevo registration event.
 * The outbox makes repeated calls safe and allows a later login to retry a
 * previously failed delivery without generating a second successful event.
 */
export async function dispatchBrevoRegistrationEvent(
  supabase: SupabaseClient,
): Promise<void> {
  let lastError: string | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { error } = await supabase.functions.invoke(
        'careerdev-brevo-registration-event',
        { body: {} },
      );
      if (!error) return;
      lastError = error.message;
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Unknown error';
    }
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    }
  }
  console.warn('Brevo registration event delivery deferred:', lastError ?? 'Unknown error');
}
