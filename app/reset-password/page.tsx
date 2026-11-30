'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { createSupabaseBrowserClient } from '../../lib/supabase-browser';

export default function ResetPasswordPage() {
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<'client' | 'coach' | 'admin'>('client');
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const requestedAccount = new URLSearchParams(window.location.search).get('account');
    if (requestedAccount === 'coach' || requestedAccount === 'admin' || requestedAccount === 'client') setAccount(requestedAccount);
    const supabase = createSupabaseBrowserClient();
    let active = true;
    let recoveryEventSeen = false;

    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        recoveryEventSeen = true;
        if (active) {
          setReady(true);
          setChecking(false);
          setError('');
        }
      }
    });

    async function initialise() {
      const url = new URL(window.location.href);
      const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
      const queryError = url.searchParams.get('error_description');
      const hashError = hashParams.get('error_description');
      if (queryError || hashError) {
        if (active) {
          setError('This password-reset link is invalid, expired, or has already been used. Request a new link and try again.');
          setChecking(false);
        }
        return;
      }

      const code = url.searchParams.get('code');
      if (code) {
        const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
        if (exchangeError && active) {
          setError('This password-reset link is invalid, expired, or has already been used. Request a new link and try again.');
          setChecking(false);
          return;
        }
      }

      const { data } = await supabase.auth.getSession();
      const recoveryHash = hashParams.get('type') === 'recovery';
      if (active && (recoveryEventSeen || recoveryHash) && data.session) {
        setReady(true);
        setChecking(false);
      } else if (active && !recoveryEventSeen) {
        setError('Open the password-reset link from your email on this device. If the link has expired, request a new one.');
        setChecking(false);
      }
    }

    void initialise();
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (password.length < 8) return setError('Your password must contain at least 8 characters.');
    if (password !== confirm) return setError('The passwords do not match.');

    setBusy(true);
    const supabase = createSupabaseBrowserClient();
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setError('We could not update your password. The reset link may have expired; request a new one and try again.');
      setBusy(false);
      return;
    }

    setComplete(true);
    await supabase.auth.signOut();
    setBusy(false);
  }

  return (
    <main className="cdg-auth-shell">
      <section className="cdg-auth-card">
        <Link className="cdg-auth-back" href="/">← CareerDev Global</Link>
        <div className="cdg-auth-role">Account security</div>
        <h1>Reset your password</h1>
        {checking ? <p>Checking your secure password-reset link…</p> : complete ? (
          <div className="cdg-auth-success" role="status" aria-live="polite">
            <h2>Password updated</h2>
            <p>Your password has been changed successfully. Please sign in again using your new password.</p>
            <Link className="cdg-auth-success-button" href={account === 'coach' ? '/coach/login' : account === 'admin' ? '/admin/login' : '/client/login'}>Go to Log In</Link>
          </div>
        ) : ready ? (
          <form onSubmit={submit}>
            <label htmlFor="new-password">New password</label>
            <input id="new-password" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} />
            <label htmlFor="confirm-new-password">Confirm new password</label>
            <input id="confirm-new-password" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={e => setConfirm(e.target.value)} />
            <button disabled={busy}>{busy ? 'Updating…' : 'Update Password'}</button>
          </form>
        ) : (
          <div className="cdg-auth-message cdg-auth-error" role="alert">
            {error || 'This password-reset link could not be verified.'}
            <p><Link href="/forgot-password">Request another password-reset link</Link></p>
          </div>
        )}
        {error && ready && <div className="cdg-auth-message cdg-auth-error" role="alert">{error}</div>}
        {!complete && <div className="cdg-auth-footer"><Link href={account === 'coach' ? '/coach/login' : account === 'admin' ? '/admin/login' : '/client/login'}>Back to Log In</Link></div>}
      </section>
    </main>
  );
}
