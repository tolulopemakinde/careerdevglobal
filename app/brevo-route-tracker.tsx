'use client';

import { useEffect, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { createSupabaseBrowserClient } from '../lib/supabase-browser';

declare global {
  interface Window {
    Brevo?: Array<unknown>;
  }
}

/**
 * Identifies signed-in accounts to Brevo and records subsequent Next.js
 * client-side route views. The Brevo SDK is installed once through GTM.
 */
export default function BrevoRouteTracker() {
  const pathname = usePathname();
  const previousPath = useRef<string | null>(null);
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);

  useEffect(() => {
    let active = true;
    let authEventObserved = false;
    let lastIdentifiedEmail: string | null = null;

    const identify = (session: { user?: { email?: string | null } | null } | null) => {
      const email = session?.user?.email?.trim().toLowerCase();
      if (!email || email === lastIdentifiedEmail) return;

      lastIdentifiedEmail = email;
      // Brevo's documented queue accepts commands before the async SDK finishes loading.
      window.Brevo = window.Brevo || [];
      window.Brevo.push([
        'identify',
        { identifiers: { email_id: email } },
      ]);
    };

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      authEventObserved = true;

      if (event === 'SIGNED_OUT') {
        // Brevo's documented tracker API does not expose an unidentify command.
        lastIdentifiedEmail = null;
        return;
      }

      if (
        event === 'INITIAL_SESSION' ||
        event === 'SIGNED_IN' ||
        event === 'TOKEN_REFRESHED' ||
        event === 'USER_UPDATED'
      ) {
        identify(session);
      }
    });

    // Subscribe first so a late getSession response cannot overwrite a newer auth event.
    void supabase.auth.getSession().then(({ data }) => {
      if (active && !authEventObserved) identify(data.session);
    }).catch(() => {
      // Tracking failures must never interfere with authentication.
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, [supabase]);

  useEffect(() => {
    if (!pathname) return;
    if (previousPath.current === null) {
      previousPath.current = pathname;
      return;
    }
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;

    const safePath = pathname
      .replace(/\\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?=\\/|$)/gi, '/:id')
      .replace(/\\/\\d{5,}(?=\\/|$)/g, '/:id');

    window.Brevo = window.Brevo || [];
    window.Brevo.push([
      'page',
      safePath,
      {
        ma_path: safePath,
        ma_url: window.location.origin + safePath,
        ma_title: document.title,
      },
    ]);
  }, [pathname]);

  return null;
}
