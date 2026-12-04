import { NextResponse } from 'next/server';

// Pilot consent is captured in Supabase Auth user metadata during registration.
// Brevo contact creation and email delivery are handled by the approved
// Supabase-to-Brevo synchronization pipeline, never by this public route.
export async function POST() {
  return NextResponse.json(
    {
      error: 'This endpoint is retired. Pilot consent is recorded during account registration.',
      brevoSynced: false,
      emailSent: false,
    },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}
