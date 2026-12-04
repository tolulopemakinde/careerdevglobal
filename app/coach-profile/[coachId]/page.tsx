'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { createSupabaseBrowserClient } from '../../../lib/supabase-browser';
import { trackAnalyticsEvent } from '../../../lib/analytics';
import { dateInTimeZone, formatDualTimeZoneRange } from '../../../lib/marketplace/booking-time.mjs';
import './styles.css';

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type PendingBooking = {
  coachId: string;
  offeringId: string;
  date: string;
  startIso: string;
  finishIso: string;
  tz: string;
  notes: string;
  mode: 'coaching' | 'service';
};

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function wallTimeToUtc(date: string, time: string, tz: string) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(guess));
    const get = (key: string) => Number(parts.find((p) => p.type === key)?.value || 0);
    const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
    guess += Date.UTC(y, m - 1, d, hh, mm) - shown;
  }
  return new Date(guess);
}

function safeExternalUrl(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export default function CoachProfilePage() {
  const params = useParams<{ coachId: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createSupabaseBrowserClient();
  const [profile, setProfile] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [bookingMode, setBookingMode] = useState<'coaching' | 'service'>(searchParams.get('mode') === 'service' ? 'service' : 'coaching');
  const [selectedOffering, setSelectedOffering] = useState<any>(null);
  const [date, setDate] = useState('');
  const [selectedSlot, setSelectedSlot] = useState<any>(null);
  const [notes, setNotes] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submissionInFlight = useRef(false);
  const [clientTimezone, setClientTimezone] = useState('UTC');
  const [pendingLoginBooking, setPendingLoginBooking] = useState(false);

  useEffect(() => {
    setClientTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [{ data }, { data: bookingLinks }] = await Promise.all([
          supabase.rpc('get_public_coach_profile', { p_coach_id: params.coachId }),
          supabase.rpc('get_public_calendly_booking_links', { p_coach_id: params.coachId }),
        ]);
        if (!active) return;
        if (data?.coach_id) {
          const linksByOffering = new Map(Array.isArray(bookingLinks) ? bookingLinks.map((x: any) => [x.offering_id, x.calendly_booking_url]) : []);
          const profileWithBookingLinks = {
            ...data,
            offerings: (data.offerings || []).map((o: any) => ({ ...o, calendly_booking_url: linksByOffering.get(o.id) || null })),
          };
          setProfile(profileWithBookingLinks);
          const requestedOffering = searchParams.get('offering');
          if (requestedOffering) {
            setSelectedOffering(profileWithBookingLinks.offerings?.find((o: any) => o.id === requestedOffering) ?? null);
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [params.coachId, searchParams, supabase]);

  const minDate = useMemo(() => dateInTimeZone(new Date(), profile?.timezone || 'UTC'), [profile?.timezone]);
  const coachingOfferings = useMemo(() => profile?.offerings?.filter((o: any) => /session|coaching|coach/i.test(o.title || '')) || [], [profile]);
  const serviceOfferings = useMemo(() => profile?.offerings?.filter((o: any) => !/session|coaching|coach/i.test(o.title || '')) || [], [profile]);
  const modeOfferings = bookingMode === 'coaching' ? coachingOfferings : serviceOfferings;

  useEffect(() => {
    if (!profile) return;
    const requested = searchParams.get('offering');
    const requestedObj = profile.offerings?.find((o: any) => o.id === requested);
    setSelectedOffering(requestedObj || modeOfferings[0] || null);
    setSelectedSlot(null);
  }, [bookingMode, profile, modeOfferings, searchParams]);

  async function loadBooked() {
    const { data } = await supabase
      .from('marketplace_booking_slots')
      .select('start_at,end_at')
      .eq('coach_id', params.coachId)
      .in('status', ['held', 'booked']);
    setProfile((p: any) => (p ? { ...p, _booked: data ?? [] } : p));
  }

  useEffect(() => {
    if (params.coachId) void loadBooked();
  }, [params.coachId]);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem('careerdev_pending_booking');
      if (!raw) return;
      const pending: PendingBooking = JSON.parse(raw);
      if (pending.coachId !== params.coachId) return;
      setPendingLoginBooking(true);
      setBookingMode(pending.mode || 'coaching');
      setDate(pending.date);
      setNotes(pending.notes || '');
      setMessage('Your booking details were saved. You are now signed in—review them below and submit your request.');
    } catch {
      // Ignore invalid session state.
    }
  }, [params.coachId]);

  const slots = useMemo(() => {
    if (!profile || !date || !selectedOffering) return [];
    const weekday = new Date(`${date}T12:00:00`).getDay();
    const out: any[] = [];
    for (const availability of profile.availability || []) {
      if (availability.day_of_week !== weekday) continue;
      const tz = availability.timezone || profile.timezone || 'UTC';
      const [sh, sm] = String(availability.start_time).slice(0, 5).split(':').map(Number);
      const [eh, em] = String(availability.end_time).slice(0, 5).split(':').map(Number);
      const duration = Number(selectedOffering.duration_minutes);
      let minutes = sh * 60 + sm;
      const end = eh * 60 + em;
      while (minutes + duration <= end) {
        const start = wallTimeToUtc(date, `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`, tz);
        const finish = new Date(start.getTime() + duration * 60000);
        const conflict = (profile._booked || []).some((b: any) => b.start_at && start < new Date(b.end_at) && finish > new Date(b.start_at));
        if (!conflict && start > new Date()) {
          out.push({
            start,
            finish,
            tz,
            label: formatDualTimeZoneRange(start, finish, clientTimezone, tz),
          });
        }
        minutes += duration;
      }
    }
    return out;
  }, [profile, date, selectedOffering, clientTimezone]);

  useEffect(() => {
    if (!pendingLoginBooking || !profile || !date) return;
    try {
      const raw = window.sessionStorage.getItem('careerdev_pending_booking');
      if (!raw) return;
      const pending: PendingBooking = JSON.parse(raw);
      const offering = profile.offerings?.find((o: any) => o.id === pending.offeringId);
      if (!offering) return;
      setSelectedOffering(offering);
      const start = new Date(pending.startIso);
      const finish = new Date(pending.finishIso);
      setSelectedSlot({
        start,
        finish,
        tz: pending.tz,
        label: formatDualTimeZoneRange(start, finish, clientTimezone, pending.tz),
      });
    } catch {
      // Ignore invalid session state.
    }
  }, [pendingLoginBooking, profile, date, clientTimezone]);

  async function requestBooking() {
    setMessage('');
    if (submissionInFlight.current) return;
    if (!selectedOffering || !selectedSlot) {
      setMessage(`Choose a ${bookingMode === 'coaching' ? 'coaching session' : 'service'} and available time first.`);
      return;
    }
    submissionInFlight.current = true;
    setSubmitting(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        try {
          const pending: PendingBooking = {
            coachId: String(params.coachId),
            offeringId: selectedOffering.id,
            date,
            startIso: selectedSlot.start.toISOString(),
            finishIso: selectedSlot.finish.toISOString(),
            tz: selectedSlot.tz,
            notes,
            mode: bookingMode,
          };
          window.sessionStorage.setItem('careerdev_pending_booking', JSON.stringify(pending));
        } catch {
          // Continue to login even if session storage is unavailable.
        }
        router.push(`/client/login?next=${encodeURIComponent(`/coach-profile/${params.coachId}?offering=${selectedOffering.id}&mode=${bookingMode}`)}`);
        return;
      }
      const { data: client } = await supabase.from('clients').select('id').eq('profile_id', user.id).maybeSingle();
      if (!client) {
        setMessage('A client account is required before booking. Please complete client onboarding first.');
        return;
      }
      const { error } = await supabase.rpc('create_marketplace_booking_request', {
        p_client_id: client.id,
        p_coach_id: params.coachId,
        p_coach_service_offering_id: selectedOffering.id,
        p_service_request_id: null,
        p_start_at: selectedSlot.start.toISOString(),
        p_end_at: selectedSlot.finish.toISOString(),
        p_timezone: selectedSlot.tz,
        p_client_notes: notes || null,
      });
      if (error) {
        setMessage(error.message);
        await loadBooked();
        return;
      }
      trackAnalyticsEvent('booking_request_submitted', { booking_type: bookingMode });
      try { window.sessionStorage.removeItem('careerdev_pending_booking'); } catch { /* no-op */ }
      setPendingLoginBooking(false);
      setMessage(`${bookingMode === 'coaching' ? 'Coaching session' : 'Service'} request sent successfully. Your coach will review the requested time.`);
      setSelectedSlot(null);
      setNotes('');
      await loadBooked();
    } catch {
      setMessage('We could not submit your request. Check your connection and try again.');
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  }

  if (loading) return <main className="profile-page"><div className="profile-shell"><p>Loading coach profile…</p></div></main>;
  if (!profile) return <main className="profile-page"><div className="profile-shell empty-profile"><h1>Coach profile unavailable</h1><p>This profile is not currently active in the CareerDev marketplace.</p><a href="/coach-matching">← Return to coach matching</a></div></main>;

  const initials = profile.display_name.split(/\s+/).map((x: string) => x[0]).slice(0, 2).join('').toUpperCase();

  return (
    <main className="profile-page">
      <header className="profile-header"><a href="/coach-matching">← Coach matching</a><a href="/">CareerDev Global</a></header>
      <section className="profile-hero">
        <div className="avatar-large">{profile.avatar_url ? <img src={profile.avatar_url} alt={profile.display_name} /> : initials}</div>
        <div><p className="eyebrow">VERIFIED CAREER COACH</p><h1>{profile.display_name}</h1><p className="headline">{profile.headline || profile.professional_title || 'Career coach'}</p><p>{profile.country || 'Global'}{profile.timezone ? ` · ${profile.timezone}` : ''}</p></div>
      </section>
      <section className="profile-grid">
        <div>
          <article className="profile-card"><h2>Professional bio</h2><p>{profile.professional_bio || profile.bio || 'Professional coaching support tailored to your goals.'}</p></article>
          <article className="profile-card"><h2>Specializations</h2><div className="chips">{(profile.specializations || []).map((x: string) => <span key={x}>{x}</span>)}</div></article>
          <article className="profile-card"><h2>Coaching approach</h2><p>{profile.methodology || 'A goal-focused coaching approach designed around the client’s needs and context.'}</p><div className="meta-row"><span>{profile.years_coaching ? `${profile.years_coaching} years coaching` : 'Verified coach'}</span><span>{(profile.languages || []).join(' · ') || 'Languages available on request'}</span></div></article>
          {(safeExternalUrl(profile.linkedin_url) || safeExternalUrl(profile.website_url)) && (
            <article className="profile-card">
              <h2>Connect with this coach</h2>
              <div className="profile-external-links">
                {safeExternalUrl(profile.linkedin_url) && (
                  <a className="profile-external-button linkedin" href={safeExternalUrl(profile.linkedin_url)!} target="_blank" rel="noopener noreferrer">
                    <span aria-hidden="true">in</span> LinkedIn
                  </a>
                )}
                {safeExternalUrl(profile.website_url) && (
                  <a className="profile-external-button website" href={safeExternalUrl(profile.website_url)!} target="_blank" rel="noopener noreferrer">
                    <span aria-hidden="true">↗</span> Website
                  </a>
                )}
              </div>
            </article>
          )}
        </div>
        <aside>
          <article className="profile-card"><h2>Coaching formats</h2><div className="chips">{(profile.coaching_formats || []).map((x: string) => <span key={x}>{x}</span>)}</div><div className="verified">✓ Verified marketplace profile</div></article>
          <article className="profile-card booking-panel">
            <div className="booking-panel-head"><p className="eyebrow">BOOK WITH THIS COACH</p><h2>Choose how you’d like to work with {profile.display_name.split(' ')[0]}</h2><p>Select either a dedicated coaching session or a specific professional service.</p></div>
            <div className="booking-type-switch">
              <button type="button" className={bookingMode === 'coaching' ? 'active' : ''} onClick={() => { setBookingMode('coaching'); setSelectedSlot(null); setDate(''); setMessage(''); }}><strong>Book a Coaching Session</strong><span>One-to-one coaching focused on your goals, decisions and development.</span></button>
              <button type="button" className={bookingMode === 'service' ? 'active' : ''} onClick={() => { setBookingMode('service'); setSelectedSlot(null); setDate(''); setMessage(''); }}><strong>Book a Service</strong><span>Choose a specific professional service delivered by this coach.</span></button>
            </div>
            {modeOfferings.length ? (
              <>
                <div className="booking-context"><span>{bookingMode === 'coaching' ? 'COACHING SESSION' : 'PROFESSIONAL SERVICE'}</span><strong>{bookingMode === 'coaching' ? 'Select your coaching session' : 'Select the service you need'}</strong></div>
                {selectedOffering?.calendly_booking_url && <div className="calendly-direct-booking"><a href={selectedOffering.calendly_booking_url} target="_blank" rel="noopener noreferrer">Book directly on Calendly →</a><p>Booking completes on Calendly. It will not be recorded or paid through CareerDev’s marketplace flow. Choose one booking route to avoid duplicate requests.</p></div>}
                <div className="booking-step"><span>1</span><div><strong>{bookingMode === 'coaching' ? 'Choose a coaching session' : 'Choose a service'}</strong><label><select value={selectedOffering?.id || ''} onChange={(e) => { setSelectedOffering(modeOfferings.find((o: any) => o.id === e.target.value) || null); setSelectedSlot(null); }}>{modeOfferings.map((o: any) => <option value={o.id} key={o.id}>{o.title} · {o.duration_minutes} min{o.price != null ? ` · ${o.currency} ${o.price}` : ''}</option>)}</select></label></div></div>
                <div className="booking-step"><span>2</span><div><strong>Choose a date</strong><p className="booking-help">Choose the coach’s local calendar date ({profile.timezone || 'timezone not provided'}).</p><label><input type="date" min={minDate} value={date} onChange={(e) => { setDate(e.target.value); setSelectedSlot(null); }} /></label></div></div>
                {date && <div className="booking-step"><span>3</span><div><strong>Choose a time to request</strong><p className="booking-help">Times are based on the coach’s published schedule and shown in both timezones. Calendly checks the slot when the coach confirms; the time is not held while you wait.</p><div className="availability-list">{slots.length ? slots.map((s: any) => <button type="button" aria-pressed={selectedSlot?.start?.getTime() === s.start.getTime()} className={selectedSlot?.start?.getTime() === s.start.getTime() ? 'booking-slot selected' : 'booking-slot'} key={s.start.toISOString()} onClick={() => setSelectedSlot(s)}>{s.label}</button>) : <p>No candidate times on this date based on the coach’s published schedule. Try another date.</p>}</div></div></div>}
                <div className="booking-step"><span>4</span><div><strong>Tell the coach what you want to work on <em>(optional)</em></strong><textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={bookingMode === 'coaching' ? 'Example: I’d like support preparing for an upcoming career transition.' : 'Example: I need help improving my LinkedIn profile.'} /></div></div>
                {selectedSlot && <div className="booking-summary"><strong>{bookingMode === 'coaching' ? 'Coaching session' : 'Service'} selected</strong><span>{selectedOffering.title} · {selectedSlot.label}</span></div>}
                {message && <div className={message.includes('sent successfully') ? 'booking-success' : 'dash-message'}>{message}</div>}
                <button className="booking-button" disabled={submitting || !selectedSlot} onClick={requestBooking}>{submitting ? 'Sending request…' : pendingLoginBooking ? 'Complete booking request' : bookingMode === 'coaching' ? 'Request coaching session' : 'Request this service'}</button>
                <p className="note">Your request is not confirmed until the coach accepts it. You will be able to pay securely after confirmation.</p>
              </>
            ) : (
              <div className="directory-empty"><h3>{bookingMode === 'coaching' ? 'No coaching session is currently published.' : 'No service is currently published.'}</h3><p>Choose the other booking option above or check back later.</p></div>
            )}
          </article>
          <article className="profile-card"><h2>Availability</h2>{profile.availability?.length ? <div className="availability-list">{profile.availability.map((a: any) => <div key={`${a.day_of_week}-${a.start_time}`}><strong>{days[a.day_of_week]}</strong><span>{String(a.start_time).slice(0, 5)}–{String(a.end_time).slice(0, 5)} · {a.timezone}</span></div>)}</div> : <p>Availability is currently being updated.</p>}</article>
          <article className="profile-card"><h2>Credentials</h2>{profile.credentials?.length ? <ul>{profile.credentials.map((x: string) => <li key={x}>{x}</li>)}</ul> : <p>Credentials available during coach review.</p>}</article>
        </aside>
      </section>
    </main>
  );
}
