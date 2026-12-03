'use client';

import Link from 'next/link';

const accountTypes = [
  {
    title: 'Client',
    description: 'Access career services, coaching, bookings, payments, and your client dashboard.',
    login: '/client/login',
    signup: '/client/signup',
    videoId: '5UPeKVHhSR0',
    videoTitle: 'CareerDev Global Clients Onboarding',
  },
  {
    title: 'Coach',
    description: 'Access your coach profile, services, availability, bookings, and marketplace tools.',
    login: '/coach/login',
    signup: '/coach/signup',
    videoId: 'fIClDi--Nzs',
    videoTitle: 'CareerDev Global Coach Onboarding',
  },
];

export default function AccountPage() {
  return (
    <main className="cdg-account-page">
      <div className="cdg-account-shell">
        <section className="cdg-account-hero">
          <Link href="/" className="cdg-account-back">← Back to CareerDev Global</Link>
          <p className="cdg-account-eyebrow">CareerDev Global</p>
          <h1>Choose your account</h1>
          <p>Select the account area that applies to you to log in or create an account.</p>
        </section>

        <section className="cdg-account-grid" aria-label="Account types">
          {accountTypes.map((account) => (
            <article className="cdg-account-card" key={account.title}>
              <div className="cdg-account-icon" aria-hidden="true">
                {account.title === 'Client' ? 'C' : 'Co'}
              </div>
              <h2>{account.title}</h2>
              <p>{account.description}</p>
              <div className="cdg-account-actions">
                <Link href={account.login} className="cdg-account-login">Log in</Link>
                <Link href={account.signup} className="cdg-account-signup">Create Account</Link>
              </div>

              <section className="cdg-account-onboarding" aria-label={`${account.title} onboarding video`}>
                <h3>{account.title} onboarding video</h3>
                <div className="cdg-account-video">
                  <iframe
                    src={`https://www.youtube-nocookie.com/embed/${account.videoId}`}
                    title={account.videoTitle}
                    loading="lazy"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                </div>
              </section>
            </article>
          ))}
        </section>
      </div>

      <style jsx>{`
        .cdg-account-onboarding {
          margin-top: 24px;
          padding-top: 20px;
          border-top: 1px solid #e2eaf2;
          text-align: left;
        }
        .cdg-account-onboarding h3 {
          margin: 0 0 12px;
          color: #022055;
          font-size: 16px;
          font-weight: 800;
        }
        .cdg-account-video {
          position: relative;
          width: 100%;
          aspect-ratio: 16 / 9;
          overflow: hidden;
          border-radius: 12px;
          background: #071b36;
        }
        .cdg-account-video iframe {
          display: block;
          width: 100%;
          height: 100%;
          border: 0;
        }
      `}</style>
    </main>
  );
}
