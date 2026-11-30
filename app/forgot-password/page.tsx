'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { createSupabaseBrowserClient } from '../../lib/supabase-browser';

type AccountType = 'client' | 'coach' | 'admin';
const loginPath: Record<AccountType, string> = {
  client: '/client/login',
  coach: '/coach/login',
  admin: '/admin/login',
};

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [account, setAccount] = useState<AccountType>('client');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('account');
    if (requested === 'coach' || requested === 'admin' || requested === 'client') setAccount(requested);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSent(false);

    const supabase = createSupabaseBrowserClient();
    const { error: requestError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password?account=${account}`,
    });

    if (requestError) {
      setError('We could not process that request right now. Please wait a moment and try again.');
    } else {
      // Keep the response neutral so the page does not disclose whether an account exists.
      setSent(true);
    }
    setBusy(false);
  }

  return (
    <main className="cdg-auth-shell">
      <section className="cdg-auth-card">
        <Link className="cdg-auth-back" href="/">← CareerDev Global</Link>
        <div className="cdg-auth-role">Account security</div>
        <h1>Forgot your password?</h1>
        <p>Enter the email address associated with your CareerDev Global account. If an eligible account exists, we’ll send a secure password-reset link.</p>
        {sent ? (
          <div className="cdg-auth-success" role="status" aria-live="polite">
            <h2>Check your email</h2>
            <p>If an account matches that address, a password-reset email will arrive shortly. Check your spam or junk folder too.</p>
            <Link className="cdg-auth-success-button" href={loginPath[account]}>Return to Log In</Link>
          </div>
        ) : (
          <form onSubmit={submit}>
            <label htmlFor="recovery-email">Email address</label>
            <input id="recovery-email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
            <button disabled={busy}>{busy ? 'Sending…' : 'Send Password Reset Link'}</button>
          </form>
        )}
        {error && <div className="cdg-auth-message cdg-auth-error" role="alert">{error}</div>}
        <div className="cdg-auth-footer"><Link href={loginPath[account]}>Back to Log In</Link></div>
      </section>
    </main>
  );
}
