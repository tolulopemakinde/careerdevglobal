'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { createSupabaseBrowserClient } from '../lib/supabase-browser';
import { trackAnalyticsEvent } from '../lib/analytics';
import { dispatchBrevoRegistrationEvent } from '../lib/brevo-registration';

export type AccountType = 'client' | 'coach' | 'admin';
type Props = { mode: 'login' | 'signup'; accountType: AccountType };

const config = {
  client: { name: 'Client', dashboard: '/client-dashboard', signup: '/client/signup', login: '/client/login' },
  coach: { name: 'Coach', dashboard: '/coach-dashboard', signup: '/coach/signup', login: '/coach/login' },
  admin: { name: 'Staff / Admin', dashboard: '/admin', signup: '/admin/signup', login: '/admin/login' },
};

export default function RoleAuth({ mode, accountType }: Props) {
  const supabase = createSupabaseBrowserClient();
  const c = config[accountType];
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pilotOptIn, setPilotOptIn] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');


  async function syncOnboarding(recordType: 'client' | 'coach') {
    try {
      const { error: syncError } = await supabase.functions.invoke('careerdev-airtable-onboarding-sync', {
        body: { recordType },
      });
      if (syncError) console.warn('CareerDev Airtable onboarding sync deferred:', syncError.message);
    } catch (syncError) {
      console.warn('CareerDev Airtable onboarding sync request failed:', syncError);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(''); setError('');

    if (mode === 'signup') {
      if ((accountType === 'client' || accountType === 'coach') && !termsAccepted) {
        setError('Please accept the Terms & Conditions to create your account.');
        setBusy(false);
        return;
      }
      if (password.length < 8) { setError('Password must be at least 8 characters.'); setBusy(false); return; }
      if (password !== confirm) { setError('Passwords do not match.'); setBusy(false); return; }

      const redirectUrl = window.location.origin + '/confirm-signup?account=' + accountType;
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: redirectUrl,
          data: {
            requested_account_type: accountType,
            first_name: firstName.trim(),
            last_name: lastName.trim(),
            phone: phone.trim(),
            whatsapp_phone: phone.trim(),
            pilot_tester: pilotOptIn,
            terms_accepted: termsAccepted,
            terms_accepted_at: termsAccepted ? new Date().toISOString() : null,
          }
        }
      });

      if (error) {
        setError(error.message);
      } else {
        if (data.user && (data.session || (data.user.identities?.length ?? 0) > 0)) {
          trackAnalyticsEvent('sign_up', { account_type: accountType, method: 'email' });
        }
        if (pilotOptIn && (accountType === 'client' || accountType === 'coach')) {
          try {
            const pilotResponse = await fetch('/api/pilot-opt-in', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email,
                firstName: firstName.trim(),
                lastName: lastName.trim(),
                phone: phone.trim(),
                role: accountType,
              }),
            });
            const pilotPayload = await pilotResponse.json().catch(() => ({}));
            if (!pilotResponse.ok) console.error('Pilot list sync failed:', pilotPayload);
          } catch (pilotError) {
            console.error('Pilot list sync request failed:', pilotError);
          }
        }
        if (data.session && !data.user?.email_confirmed_at) {
          // A session must never bypass the email-verification requirement.
          await supabase.auth.signOut();
        }
        if (data.session && data.user?.email_confirmed_at) {
          if (accountType === 'client' || accountType === 'coach') {
            await dispatchBrevoRegistrationEvent(supabase);
          }
          if (accountType === 'client') await syncOnboarding('client');
          window.location.href = c.dashboard;
          return;
        }

        try {
          window.localStorage.setItem('careerdev_signup_email', email);
          window.localStorage.setItem('careerdev_signup_account', accountType);
        } catch {}

        setMessage(accountType === 'admin'
          ? 'If this is a new email address, your account has been created. Please check your email for the verification link. If you already have an account, return to log in or use Forgot Password. Staff/Admin permissions are granted separately by CareerDev Global administration.'
          : accountType === 'coach'
            ? pilotOptIn
              ? 'If this is a new email address, your account has been created and you are registered for the CareerDev Global Coach Pilot. Check your email for the verification link. If you already have an account, log in or use Forgot Password. After verification, complete the coach application and onboarding process.'
              : 'If this is a new email address, your account has been created. Check your email for the verification link. If you already have an account, log in or use Forgot Password. After verification, complete the coach application and onboarding process.'
            : pilotOptIn
              ? 'If this is a new email address, your account has been created and you are registered for the CareerDev Global Client Pilot. Check your email for the verification link. If you already have an account, log in or use Forgot Password.'
              : 'If this is a new email address, your account has been created. Check your email for the verification link. If you already have an account, log in or use Forgot Password.');
        setPassword('');
        setConfirm('');
      }
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        setError(error.code === 'email_not_confirmed' || error.message === 'Email not confirmed'
          ? 'Please check your email inbox or spam to confirm your email first'
          : error.message);
      } else {
        // Supabase should reject unverified password logins when Confirm email is
        // enabled. Enforce the same invariant here in case project Auth settings
        // are ever changed or an old session is reused.
        if (!data.user?.email_confirmed_at) {
          await supabase.auth.signOut();
          setError('Please verify your email address before logging in. Open the CareerDev Global verification email, or request a new one from the registration page.');
          setBusy(false);
          return;
        }

        // Repair only explicitly requested Client accounts; never infer or
        // promote Coach/Staff/Admin roles.
        if (accountType === 'client' && data.user.user_metadata?.requested_account_type === 'client') {
          const { data: existingProfile, error: profileLookupError } = await supabase
            .from('profiles')
            .select('id')
            .eq('id', data.user.id)
            .maybeSingle();

          if (profileLookupError) {
            setError('You are signed in, but we could not verify your CareerDev Global profile. Please try again or contact support.');
            setBusy(false);
            return;
          }

          if (!existingProfile) {
            const metadata = data.user.user_metadata || {};
            const fullName = [metadata.first_name, metadata.last_name].filter(Boolean).join(' ').trim()
              || metadata.full_name || data.user.email?.split('@')[0] || 'CareerDev Global User';
            const { error: profileInsertError } = await supabase.from('profiles').insert({
              id: data.user.id,
              full_name: fullName,
              email: data.user.email || null,
              phone: metadata.phone || metadata.whatsapp_phone || null,
            });
            if (profileInsertError) {
              setError('Your email is verified, but your Client profile could not be created. Please contact CareerDev Global support.');
              setBusy(false);
              return;
            }
          }
        }

        const { data: roleData, error: roleError } = await supabase.rpc('get_my_role');
        const role = roleData?.role;
        const status = roleData?.status;
        const requestedAccountType = data.user?.user_metadata?.requested_account_type;

        if (roleError) {
          setError('Signed in, but CareerDev Global could not verify your account permissions. ' + roleError.message);
        } else if (accountType === 'coach' && role !== 'coach' && role !== 'admin' && role !== 'staff') {
          await dispatchBrevoRegistrationEvent(supabase);
          window.location.href = '/coach-registration';
          return;
        } else if (accountType === 'coach' && role === 'coach' && status !== 'active') {
          window.location.href = '/coach-account';
          return;
        } else if (status && status !== 'active') {
          setError('Your CareerDev Global account is not active. Please contact an administrator.');
        } else if (accountType === 'client') {
          trackAnalyticsEvent('login', { account_type: accountType, method: 'email' });
          await dispatchBrevoRegistrationEvent(supabase);
          await syncOnboarding('client');
          const next = new URLSearchParams(window.location.search).get('next');
          const destination = next && next.startsWith('/') && !next.startsWith('//') ? next : c.dashboard;
          window.location.href = destination;
          return;
        } else if (accountType === 'coach' && role !== 'coach') {
          setError('This account is not currently registered as a Coach. Complete the coach application and approval process first.');
        } else if (accountType === 'admin' && role !== 'admin' && role !== 'staff') {
          setError('This account does not yet have Staff/Admin permissions. Please have a platform administrator assign the appropriate role.');
        } else if (accountType === 'coach' && role === 'coach') {
          trackAnalyticsEvent('login', { account_type: accountType, method: 'email' });
          await dispatchBrevoRegistrationEvent(supabase);
          // Keep Airtable's operational coach record current for existing applicants too.
          // The sync is idempotent and must not block a successful login.
          await syncOnboarding('coach');
          window.location.href = c.dashboard;
          return;
        } else {
          trackAnalyticsEvent('login', { account_type: accountType, method: 'email' });
          window.location.href = c.dashboard;
          return;
        }
      }
    }
    setBusy(false);
  }

  const signupComplete = mode === 'signup' && !!message && !error;

  return <main className="cdg-auth-shell"><section className="cdg-auth-card">
    <Link className="cdg-auth-back" href="/">← CareerDev Global</Link>
    <div className="cdg-auth-role">{c.name} Account</div>
    <h1>{mode === 'login' ? 'Log in as ' + c.name : 'Create a ' + c.name + ' account'}</h1>
    <p>{accountType === 'client'
      ? 'Access career services, coaching, bookings, payments, and your personal dashboard.'
      : accountType === 'coach'
        ? 'Access coach tools, availability, service offerings, bookings, and marketplace onboarding.'
        : 'Secure access for CareerDev Global staff and administrators. Permissions are role-controlled.'}</p>

    {signupComplete ? (
      <div className="cdg-auth-success" role="status" aria-live="polite">
        <div className="cdg-auth-success-icon" aria-hidden="true">✓</div>
        <h2>Account created successfully</h2>
        <p>{message}</p>
        <p><strong>Next step:</strong> Open your email inbox, find the CareerDev Global verification email, and click the verification link.</p>
        <p>If you do not see it shortly, check your spam or junk folder.</p>
        <Link className="cdg-auth-success-button" href={c.login}>Go to Log In</Link>
      </div>
    ) : (
      <form onSubmit={submit}>
        {mode === 'signup' && accountType !== 'admin' && <>
          <label htmlFor="role-first-name">First name</label>
          <input id="role-first-name" type="text" autoComplete="given-name" required value={firstName} onChange={e=>setFirstName(e.target.value)} maxLength={80} />
          <label htmlFor="role-last-name">Last name</label>
          <input id="role-last-name" type="text" autoComplete="family-name" required value={lastName} onChange={e=>setLastName(e.target.value)} maxLength={80} />
        </>}
        <label htmlFor="role-email">Email address</label><input id="role-email" type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} />
        {mode === 'signup' && accountType !== 'admin' && <>
          <label htmlFor="role-phone">Phone number / WhatsApp</label>
          <input id="role-phone" type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+234 703 275 5605" maxLength={30} aria-describedby="role-phone-help" />
          <small id="role-phone-help" className="cdg-auth-field-help">Use the number you want CareerDev Global to use for WhatsApp communication.</small>
        </>}
        <label htmlFor="role-password">Password</label><input id="role-password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} required value={password} onChange={e=>setPassword(e.target.value)} />
        {mode === 'login' && <div style={{display:'flex',justifyContent:'flex-end',marginTop:-6,marginBottom:12}}><Link href={`/forgot-password?account=${accountType}`} style={{color:'#0879ad',fontWeight:700,fontSize:14}}>Forgot password?</Link></div>}
        {mode === 'signup' && <><label htmlFor="role-confirm">Confirm password</label><input id="role-confirm" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={e=>setConfirm(e.target.value)} /></>}

        {mode === 'signup' && (accountType === 'client' || accountType === 'coach') && (
          <div className="cdg-auth-consents" aria-label="Registration consents">
            <div className="cdg-auth-consent-wrap">
              <label className="cdg-auth-checkbox">
                <input type="checkbox" checked={pilotOptIn} onChange={e=>setPilotOptIn(e.target.checked)} />
                <span>
                  {accountType === 'client'
                    ? 'I would like to join the CareerDev Global Client Pilot and help test the Career Intelligence Platform.'
                    : 'I would like to join the CareerDev Global Coach Pilot and help test coach-facing Career Intelligence workflows.'}
                  {' '}I understand that this is optional and I can choose not to participate.
                </span>
              </label>
            </div>
            <div className="cdg-auth-consent-wrap">
              <label className="cdg-auth-checkbox">
                <input type="checkbox" checked={termsAccepted} onChange={e=>setTermsAccepted(e.target.checked)} required />
                <span>
                  I have read and agree to the <Link href="/conditions-of-use" target="_blank" rel="noopener noreferrer">Terms &amp; Conditions</Link> and understand that they apply to my use of CareerDev Global.
                </span>
              </label>
            </div>
          </div>
        )}

        <button disabled={busy}>{busy ? (mode === 'login' ? 'Logging in…' : 'Creating account…') : (mode === 'login' ? 'Log In' : 'Create Account')}</button>
      </form>
    )}

    {error && <div className="cdg-auth-message cdg-auth-error" role="alert">{error}</div>}
    {!signupComplete && <div className="cdg-auth-footer">{mode === 'login' ? <>Need an account? <Link href={c.signup}>Create one</Link></> : <>Already have an account? <Link href={c.login}>Log in</Link></>}</div>}
  </section></main>;
}
