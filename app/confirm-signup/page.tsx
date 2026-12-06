'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createSupabaseBrowserClient } from '../../lib/supabase-browser';
import { dispatchBrevoRegistrationEvent } from '../../lib/brevo-registration';

const SUPABASE_AUTH_ORIGIN = 'https://ufmhrmzumqkjvaezrmxf.supabase.co';

function getTrustedConfirmationUrl(rawUrl: string, appOrigin: string): URL | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || url.origin !== SUPABASE_AUTH_ORIGIN || url.pathname !== '/auth/v1/verify') {
      return null;
    }

    if (!url.searchParams.get('token') && !url.searchParams.get('token_hash')) return null;
    const type = url.searchParams.get('type');
    if (type !== 'signup' && type !== 'email') return null;

    const redirectToValue = url.searchParams.get('redirect_to');
    if (!redirectToValue) return null;

    const redirectTo = new URL(redirectToValue);
    if (redirectTo.origin !== appOrigin || redirectTo.pathname !== '/confirm-signup') return null;

    return url;
  } catch {
    return null;
  }
}

export default function ConfirmSignupPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hasConfirmationUrl, setHasConfirmationUrl] = useState(false);
  const [hasCode, setHasCode] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setHasConfirmationUrl(params.has('confirmation_url'));
    setHasCode(params.has('code'));
  }, []);

  async function confirmEmail() {
    setBusy(true);
    setError('');

    const params = new URLSearchParams(window.location.search);
    const rawConfirmationUrl = params.get('confirmation_url');
    const code = params.get('code');

    // Supabase returns here with a PKCE code after the user explicitly opens
    // the verification URL. Hand off to the callback only after this button click.
    if (code) {
      const callbackUrl = new URL('/auth/callback', window.location.origin);
      callbackUrl.searchParams.set('code', code);
      const account = params.get('account');
      if (account) callbackUrl.searchParams.set('account', account);
      window.location.assign(callbackUrl.toString());
      return;
    }

    if (rawConfirmationUrl) {
      const trustedUrl = getTrustedConfirmationUrl(rawConfirmationUrl, window.location.origin);
      if (!trustedUrl) {
        setError('This confirmation link is invalid or does not belong to CareerDev Global. Please request a new verification email.');
        setBusy(false);
        return;
      }

      window.location.assign(trustedUrl.toString());
      return;
    }

    const tokenHash = params.get('token_hash');
    const type = params.get('type') || 'signup';

    if (!tokenHash) {
      setError('This confirmation link is missing the verification token. Please request a new verification email.');
      setBusy(false);
      return;
    }

    if (type !== 'signup' && type !== 'email') {
      setError('This confirmation link has an unsupported verification type. Please request a new verification email.');
      setBusy(false);
      return;
    }

    const supabase = createSupabaseBrowserClient();
    const { error: verifyError } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as 'signup' | 'email',
    });

    if (verifyError) {
      setError('This verification link has expired or has already been used. Please request a new verification email.');
      setBusy(false);
      return;
    }

    const { data: userData, error: userError } = await supabase.auth.getUser();
    const user = userData.user;
    if (userError || !user) {
      setError('Your email was verified, but we could not load your account details. Please log in or contact support if the problem continues.');
      setBusy(false);
      return;
    }

    // Keep the profile synchronization performed by the legacy callback before
    // routing users into their account area.
    const metadata = user.user_metadata || {};
    const profilePayload = {
      id: user.id,
      full_name: [metadata.first_name, metadata.last_name].filter(Boolean).join(' ').trim() || metadata.full_name || user.email?.split('@')[0] || 'CareerDev Global User',
      email: user.email || null,
      phone: metadata.phone || metadata.whatsapp_phone || null,
    };
    const { data: existingProfile, error: profileLookupError } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', user.id)
      .maybeSingle();

    if (profileLookupError) {
      setError('Your email was verified, but we could not check your CareerDev Global profile. Please sign in and contact support if the problem continues.');
      setBusy(false);
      return;
    }

    const profileWrite = existingProfile
      ? await supabase.from('profiles').update({
          full_name: profilePayload.full_name,
          email: profilePayload.email,
          phone: profilePayload.phone,
        }).eq('id', user.id)
      : await supabase.from('profiles').insert(profilePayload);

    if (profileWrite.error) {
      setError('Your email was verified, but your account profile could not be synchronized. Please sign in and contact support if the problem continues.');
      setBusy(false);
      return;
    }

    // Registration events are emitted only after Supabase confirms the email
    // and the CareerDev Global profile has been synchronized.
    await dispatchBrevoRegistrationEvent(supabase);

    // New coach accounts intentionally remain client-role until an administrator
    // approves the coach application. The approval RPC performs the protected role change.
    const account = params.get('account') || metadata.requested_account_type;
    const destination = account === 'coach'
      ? '/coach-registration'
      : account === 'admin'
        ? '/admin/login'
        : '/client-dashboard';

    router.replace(destination);
    router.refresh();
  }

  return (
    <main style={{minHeight:'100vh',display:'grid',placeItems:'center',padding:24,background:'#eef8fd'}}>
      <section style={{width:'min(560px,100%)',background:'#fff',borderRadius:20,padding:36,boxShadow:'0 16px 50px rgba(0,60,100,.12)',textAlign:'center'}}>
        <div style={{fontSize:48,marginBottom:12}} aria-hidden="true">✉️</div>
        <h1 style={{color:'#063b5c',marginBottom:12}}>Confirm your email</h1>
        <p style={{color:'#527085',lineHeight:1.6}}>
          Your CareerDev Global account has been created. To protect your verification link from automatic email-security checks, click below when you are ready to confirm your email address.
        </p>
        <button
          type="button"
          onClick={confirmEmail}
          disabled={busy}
          style={{marginTop:18,padding:'13px 22px',border:0,borderRadius:10,background:'#0879ad',color:'#fff',fontWeight:800,cursor:busy?'wait':'pointer'}}
        >
          {busy ? (hasConfirmationUrl ? 'Opening secure verification…' : 'Confirming email…') : (hasCode ? 'Complete Account Verification' : 'Continue to Verify Email')}
        </button>
        {error && <p role="alert" style={{marginTop:18,color:'#a33b3b'}}>{error}</p>}
      </section>
    </main>
  );
}
