import { NextResponse } from 'next/server';

/**
 * Retired intentionally.
 *
 * Pilot consent is captured in Supabase Auth user metadata at signup and is
 * forwarded as event data only after email verification by the protected
 * careerdev-brevo-registration-event Edge Function.
 *
 * The former endpoint accepted arbitrary email addresses without an authenticated
 * session and sent a direct email in parallel with Brevo list automations. Keeping
 * it side-effect-free prevents pre-verification contact creation and duplicate mail.
 */
export async function POST() {
  return NextResponse.json(
    { error: 'This endpoint has been retired. Pilot registration is synchronized after email verification.' },
    { status: 410 },
  );
}
