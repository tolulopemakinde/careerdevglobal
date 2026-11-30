'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { createSupabaseBrowserClient } from '../../lib/supabase-browser';

type AccountType = 'client' | 'coach' | 'admin';

function getLoginPath(account: AccountType) {
  return account === 'coach' ? '/coach/login' : account === 'admin' ? '/admin/login' : '/client/login';
}

export default function ResetPasswordPage() {
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<AccountType>('client');
  const [checking, setChecking] = useState(true);
  const [pendingTokenHash, setPendingTokenHash] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const url = new URL(window.location.href);
    const requestedAccount = url.searchParams.get('account');
    const resolvedAccount: AccountType =
      requestedAccount === 'coach' || requestedAccount === 'admin' || requestedAccount === 'client'
        ? requestedAccount
        : 'client';
    setAccount(resolvedAccount);

    const supabase = createSupabaseBrowserClient();
    let active = true;
    let recoveryEventSeen = false;

    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        recoveryEventSeen = true;
        if (active) {
          setReady(true);
          setPendingTokenHash('');
          setChecking(false);
          setError('');
        }
      }
    });

    async function initialise() {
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

      // Do not consume the one-time token during page load. Email security scanners
      // may prefetch this page; verification happens only after the user clicks.
      const tokenHash = url.searchParams.get('token_hash');
      if (tokenHash) {
        if (active) {
          setPendingTokenHash(tokenHash);
          setChecking(false);
        }
        return;
      }

      // Retain compatibility with previously issued PKCE recovery links.
      const code = url.searchParams.get('code');
      if (code) {
        const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
        if (!active) return;
        if (exchangeError || !data.session) {
          setError('This password-reset link is invalid, expired, or has already been used. Request a new link and try again.');
          setChecking(false);
          return;
        }
        setReady(true);
        setChecking(false);
        return;
      }

      // Retain compatibility with existing implicit-flow recovery links.
      const { data } = await supabase.auth.getSession();
      const recoveryHash = hashParams.get('type') === 'recovery';
      if (active && (recoveryEventSeen || recoveryHash) && data.session) {
        setReady(true);
        setChecking(false);
      } else if (active) {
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

  async function confirmRecoveryLink() {
    if (!pendingTokenHash || confirming) return;
    setConfirming(true);
    setError('');

    const supabase = createSupabaseBrowserClient();
    const { data, error: verifyError } = await supabase.auth.verifyOtp({
      token_hash: pendingTokenHash,
      type: 'recovery',
    });

    if (verifyError || !data.session) {
      setError('This password-reset link is invalid, expired, or has already been used. Request a new link and try again.');
      setPendingTokenHash('');
      setConfirming(false);
      return;
    }

    // Remove the one-time token from the address bar after successful verification.
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('token_hash');
    cleanUrl.searchParams.delete('type');
    window.history.replaceState({}, document.title, cleanUrl.toString());
    setPendingTokenHash('');
    setReady(true);
    setConfirming(false);
  }

  function getPasswordUpdateMessage(code?: string, status?: number, message?: string) {
    const normalizedCode = (code || '').toLowerCase();
    const normalizedMessage = (message || '').toLowerCase();

    if (
      normalizedCode === 'weak_password' ||
      normalizedCode === 'same_password' ||
      normalizedMessage.includes('password should be') ||
      normalizedMessage.includes('password is too weak') ||
      normalizedMessage.includes('password has been found')
    ) {
      return 'Choose a stronger password that meets the password requirements, then try again.';
    }

    if (
      status === 401 ||
      normalizedCode.includes('session') ||
      normalizedCode.includes('token_not_found') ||
      normalizedMessage.includes('session') ||
      normalizedMessage.includes('jwt')
    ) {
      return 'Your password-reset session is no longer valid. Request a new password-reset link and open the newest email.';
    }

    return 'Supabase could not save your new password. Please try again. If the problem continues, request a new password-reset link.';
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (password.length < 8) return setError('Your password must contain at least 8 characters.');
    if (password !== confirm) return setError('The passwords do not match.');

    setBusy(true);
    const supabase = createSupabaseBrowserClient();

    try {
      // Confirm that the recovery session still exists before attempting the update.
      // Never log or expose the session, access token, refresh token, or password.
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session) {
        console.warn('[password-reset] Recovery session unavailable', {
          code: sessionError && 'code' in sessionError ? sessionError.code : undefined,
          status: sessionError?.status,
        });
        setError('Your password-reset session is no longer valid. Request a new password-reset link and open the newest email.');
        return;
      }

      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        // Record only non-secret diagnostic metadata; do not log raw messages or credentials.
        console.error('[password-reset] Password update rejected', {
          code: updateError.code,
          status: updateError.status,
        });
        setError(getPasswordUpdateMessage(updateError.code, updateError.status, updateError.message));
        return;
      }

      setComplete(true);
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        console.warn('[password-reset] Password changed, but sign-out did not complete', {
          code: signOutError.code,
          status: signOutError.status,
        });
      }
    } catch (unexpectedError) {
      console.error('[password-reset] Unexpected password update failure', {
        name: unexpectedError instanceof Error ? unexpectedError.name : 'UnknownError',
      });
      setError('We could not complete the password update. Please try again. If the problem continues, request a new password-reset link.');
    } finally {
      setBusy(false);
    }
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
            <Link className="cdg-auth-success-button" href={getLoginPath(account)}>Go to Log In</Link>
          </div>
        ) : pendingTokenHash ? (
          <div className="cdg-auth-success" role="status" aria-live="polite">
            <h2>Confirm your password-reset request</h2>
            <p>When you are ready, continue to verify this one-time link and choose a new password.</p>
            <button type="button" onClick={confirmRecoveryLink} disabled={confirming}>
              {confirming ? 'Verifying link…' : 'Continue to Reset Password'}
            </button>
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
            <p><Link href={`/forgot-password?account=${account}`}>Request another password-reset link</Link></p>
          </div>
        )}
        {error && (ready || pendingTokenHash) && <div className="cdg-auth-message cdg-auth-error" role="alert">{error}</div>}
        {!complete && <div className="cdg-auth-footer"><Link href={getLoginPath(account)}>Back to Log In</Link></div>}
      </section>
    </main>
  );
}
