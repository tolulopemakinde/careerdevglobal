import type { Metadata } from "next";
import ProfessionalStandardsCarousel from "./professional-standards-carousel";

export const metadata: Metadata = { title: "Career Development & Global Talent Mobility | CareerDev Global", description: "Develop your career, leadership and global opportunities with expert coaching and AI-enabled career intelligence from CareerDev Global.", alternates: { canonical: "/" }, openGraph: { url: "https://www.careerdevglobal.com", title: "Career Development & Global Talent Mobility | CareerDev Global" }, twitter: { title: "Career Development & Global Talent Mobility | CareerDev Global" } };

const services = [
  ["Career Intelligence", "Discover your strengths, career direction, skills gaps and next opportunities.", "🧭"],
  ["Career Development", "CV, LinkedIn, job-search and career strategy support tailored to your goals.", "📈"],
  ["Leadership Development", "Coaching and development experiences for emerging and established leaders.", "♙"],
  ["Talent Mobility", "Connect talent, employers, institutions and opportunities across borders.", "🌍"],
  ["Workforce Development", "Support organisations with talent, learning and workforce solutions.", "🤝"],
  ["Career Education & Research", "Practical learning, events and evidence that improve education-to-work transitions.", "🎓"],
];

const audiences = [
  {
    title: "Professionals",
    description: "Advance your career, strengthen your professional brand, navigate career transitions and access opportunities across borders.",
    icon: (
      <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <circle cx="24" cy="15" r="7" />
        <path d="M10 39c0-8 5.8-13 14-13s14 5 14 13M8 39h32" />
        <path d="m34 10 3 3 5-5" />
      </svg>
    ),
  },
  {
    title: "Students & Graduates",
    description: "Discover your strengths, explore career pathways, build employability skills and prepare confidently for the world of work.",
    icon: (
      <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="m4 17 20-10 20 10-20 10L4 17Z" />
        <path d="M12 21v11c7 6 17 6 24 0V21M44 18v13" />
        <path d="M18 28v5M30 28v5" />
      </svg>
    ),
  },
  {
    title: "Coaches & Career Professionals",
    description: "Showcase your expertise, connect with clients, deliver professional services and grow your coaching practice.",
    icon: (
      <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <circle cx="18" cy="15" r="7" />
        <path d="M5 39c0-8 5-13 13-13 4 0 7 1 9 4" />
        <circle cx="34" cy="29" r="8" />
        <path d="M34 25v8M30 29h8" />
      </svg>
    ),
  },
  {
    title: "Organisations & Institutions",
    description: "Strengthen workforce capabilities, improve employability outcomes and develop the talent your organisation needs.",
    icon: (
      <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M6 40h36M10 40V17h28v23M17 17V8h14v9" />
        <path d="M17 24h4M27 24h4M17 31h4M27 31h4M21 40v-5h6v5" />
      </svg>
    ),
  },
];

function GlobalOpportunityNetwork() {
  return (
    <div className="global-network" aria-hidden="true">
      <svg className="global-network-svg" viewBox="0 0 640 520" fill="none" xmlns="http://www.w3.org/2000/svg">
        <g className="network-lines" stroke="currentColor" strokeWidth="1.2">
          <path d="M72 128 180 82 284 145 398 82 522 140 574 246 468 322 366 268 284 365 164 314 72 382 108 246 180 82" />
          <path d="M72 128 164 314 284 145 366 268 522 140 468 322 574 246 398 82 366 268 284 365 180 82" />
          <path d="M108 246 284 145 468 322 164 314 522 140" />
          <path d="M72 128 284 365 574 246 398 82 164 314" />
        </g>
        <g className="network-orbits" stroke="currentColor" strokeWidth="1" strokeDasharray="4 9">
          <ellipse cx="320" cy="246" rx="250" ry="168" transform="rotate(-24 320 246)" />
          <ellipse cx="320" cy="246" rx="210" ry="125" transform="rotate(34 320 246)" />
        </g>
        <g className="network-nodes" fill="currentColor">
          <circle cx="72" cy="128" r="5"/><circle cx="180" cy="82" r="6"/><circle cx="284" cy="145" r="7"/>
          <circle cx="398" cy="82" r="5"/><circle cx="522" cy="140" r="7"/><circle cx="574" cy="246" r="5"/>
          <circle cx="468" cy="322" r="6"/><circle cx="366" cy="268" r="8"/><circle cx="284" cy="365" r="5"/>
          <circle cx="164" cy="314" r="7"/><circle cx="72" cy="382" r="4"/><circle cx="108" cy="246" r="6"/>
        </g>
        <circle className="network-pulse" cx="366" cy="268" r="18" stroke="currentColor" strokeWidth="1.5" fill="none"/>
        <circle className="network-pulse network-pulse-delay" cx="284" cy="145" r="15" stroke="currentColor" strokeWidth="1.5" fill="none"/>
      </svg>
    </div>
  );
}

const homepageFaqs = [
  {
    question: "What is CareerDev Global?",
    schemaAnswer: "CareerDev Global is a career development and global talent mobility company. We combine human expertise, professional coaching and AI-enabled career intelligence to help individuals make informed career decisions and help organisations develop talent. Our services include career intelligence, career development, leadership development, talent mobility, workforce development, and career education and research. Our approach is people-first: technology can organise information and support analysis, while people retain responsibility for important decisions.",
    answer: <>CareerDev Global is a career development and global talent mobility company. We combine human expertise, professional coaching and AI-enabled career intelligence to help individuals make informed career decisions and help organisations develop talent. Our work spans career intelligence, career development, leadership development, talent mobility, workforce development, and career education and research. Explore <a href="#services"><strong>what we do</strong></a> and <a href="#who-we-serve"><strong>who we serve</strong></a> to see how these areas connect to different career and organisational needs.</>
  },
  {
    question: "Who can use CareerDev Global services?",
    schemaAnswer: "CareerDev Global supports professionals at different career stages, including students, graduates, people changing careers, experienced professionals and executives. Coaches and career professionals can explore opportunities to showcase their expertise and connect with clients. Employers, universities, institutions and development organisations can explore workforce, talent and employability support. The right service, access route and eligibility depend on the offering.",
    answer: <>Our services are designed for people and organisations at different stages and with different goals. Students and graduates can explore career pathways and build employability skills; professionals and executives can strengthen their positioning, plan transitions and develop leadership capabilities. Coaches and career professionals can explore ways to present their expertise and connect with clients, while employers, universities and development organisations can explore talent and workforce support. See <a href="#who-we-serve"><strong>the audiences we support</strong></a> and <a href="#services"><strong>our services</strong></a>. Availability and eligibility depend on the specific offering.</>
  },
  {
    question: "What is the Career Intelligence Platform and how does it work?",
    schemaAnswer: "The Career Intelligence Platform provides a guided way to bring career goals, experience, skills and supporting evidence together. Depending on the task, it can help structure a career profile, clarify development needs, identify skills gaps, support career research and turn insights into practical next steps. AI may assist with analysis, research and drafting, while human professionals provide context and oversight where appropriate. Users should review important information and remain responsible for their career decisions.",
    answer: <>The Career Intelligence Platform provides a guided way to bring your career goals, experience, skills and supporting evidence together. Depending on the task, it can help structure a career profile, clarify development needs, identify skills gaps, support research into roles or opportunities, and turn insights into practical next steps. AI may assist with analysis, research and drafting; human professionals provide context and oversight where appropriate. Start with the <a href="/career-intelligence"><strong>Career Intelligence Platform</strong></a> or explore <a href="/career-research"><strong>Career Research</strong></a>. Review important information carefully and use it to support—not replace—your own judgement.</>
  },
  {
    question: "Does CareerDev Global guarantee a job, promotion or other career outcome?",
    schemaAnswer: "No. CareerDev Global does not guarantee employment, admission, promotion, salary increases, international placement or any other specific career outcome. These outcomes depend on factors such as qualifications, experience, market conditions, employer or institution decisions, location and individual circumstances. We provide guidance, coaching, tools, research and development support to help users make better-informed decisions and prepare effectively. Users should verify important opportunities and requirements with the relevant employer, institution or authority.",
    answer: <>No. CareerDev Global does not guarantee employment, admission, promotion, salary increases, international placement or any other specific career outcome. Results depend on factors such as your qualifications and experience, market conditions, employer or institution decisions, location and individual circumstances. We provide guidance, coaching, tools, research and development support to help you make better-informed decisions and prepare effectively—not a promise of a particular result. Always verify important opportunities and requirements with the relevant employer, institution or authority. For more detail, read our <a href="/faq"><strong>frequently asked questions</strong></a>.</>
  },
  {
    question: "How can I find and book a career coach?",
    schemaAnswer: "You can explore the CareerDev Global coach-matching experience to review available coaches and compare relevant areas such as specialisations, experience, languages and coaching formats. Matching recommendations can help identify potentially suitable professionals, but you remain in control of the final choice. Review a coach's profile and service details, then follow the available booking process. Booking availability and confirmation depend on the coach and the service selected.",
    answer: <>Visit <a href="/coach-matching"><strong>Find a Coach</strong></a> to explore available professionals and review relevant profile information, including specialisations, experience, languages and coaching formats where provided. Matching recommendations can help you identify coaches whose expertise may fit your goals, but you remain in control of the final choice. Once you have selected a suitable professional, review the service details and use <a href="/book-coaching"><strong>Book Coaching</strong></a> to submit a booking request. Availability and confirmation depend on the coach and the service selected.</>
  },
];

const homepageFaqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "@id": "https://www.careerdevglobal.com/#homepage-faq",
  mainEntity: homepageFaqs.map(({ question, schemaAnswer }) => ({ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: schemaAnswer } }))
};

export default function Home() {
  return (
    <main className="homepage-motion">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(homepageFaqSchema) }} />
      <section className="hero" id="top">
        <GlobalOpportunityNetwork />
        <div className="container hero-grid">
          <div className="hero-copy motion-hero-copy">
            <p className="eyebrow">CAREER DEVELOPMENT • LEADERSHIP • TALENT MOBILITY</p>
            <h1>Unleashing Your Potential.</h1>
            <p className="lead">Developing careers, leaders, and talents across borders through human expertise and AI-enabled career intelligence.</p>
            <div className="actions">
              <a className="button primary" href="#services" data-analytics-event="select_content" data-analytics-param-content_type="service_navigation">Explore our services</a>
              <a className="button secondary" href="/coach-matching" data-analytics-event="select_content" data-analytics-param-content_type="coach_matching">Find a coach</a>
            </div>
            <div className="trust-row"><span>Human expertise</span><span>AI-enabled intelligence</span><span>Global opportunity</span></div>
          </div>
          <div className="hero-card motion-hero-card" aria-label="Career Intelligence Profile journey">
            <div className="hero-card-top">CAREER INTELLIGENCE PROFILE™</div>
            <div className="journey">{["Goals", "Skills", "Experience", "Pathways", "Opportunities", "Outcomes"].flatMap((step, index) => index === 0 ? [<span className="journey-step" key={step}>{step}</span>] : [<b className="journey-arrow" aria-hidden="true" key={`${step}-arrow`}>→</b>, <span className="journey-step" key={step}>{step}</span>])}</div>
            <p>One connected intelligence layer for clearer career decisions, stronger applications and measurable progress.</p>
          </div>
        </div>
      </section>
      <ProfessionalStandardsCarousel />
      <section className="section" id="services">
        <div className="container">
          <p className="eyebrow motion-reveal">WHAT WE DO</p>
          <h2 className="motion-reveal">Build a career with clarity, confidence and global opportunity.</h2>
          <div className="grid">{services.map(([title, text, icon], index) => <article className="card motion-reveal" style={{ "--motion-index": index } as React.CSSProperties} key={title}><div className="service-icon" aria-hidden="true">{icon}</div><h3>{title}</h3><p>{text}</p></article>)}</div>
        </div>
      </section>
      <section className="section who-we-serve" id="who-we-serve" aria-labelledby="who-we-serve-title">
        <div className="container">
          <div className="who-we-serve-heading">
            <p className="eyebrow motion-reveal">WHO WE SERVE</p>
            <h2 className="motion-reveal" id="who-we-serve-title">Career growth for every stage and ambition.</h2>
            <p className="who-we-serve-intro motion-reveal">We support individuals and organisations to develop talent, unlock potential and create opportunities that move careers forward.</p>
          </div>
          <div className="who-we-serve-grid">
            {audiences.map((audience, index) => (
              <article className="who-we-serve-card motion-reveal" style={{ "--motion-index": index } as React.CSSProperties} key={audience.title}>
                <div className="who-we-serve-icon">{audience.icon}</div>
                <h3>{audience.title}</h3>
                <p>{audience.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
      <section className="section muted" id="coaching">
        <div className="container split">
          <div className="motion-reveal"><p className="eyebrow">CAREERDEV GLOBAL COACH NETWORK</p><h2>Find the right coach for your journey.</h2><p>Browse approved coaches by specialty, experience, language, client type and availability. Clients remain in control of their final coach choice, supported by intelligent matching.</p><a className="button primary" href="/coach-matching">Find a coach</a></div>
          <div className="panel motion-reveal"><span className="panel-label">MATCHING ENGINE</span><strong>Goal → Need → Specialty → Experience → Preference</strong><p>AI recommends suitable coaches; people make the final decision.</p></div>
        </div>
      </section>
      <section className="section" id="about">
        <div className="container about-grid"><div className="motion-reveal"><p className="eyebrow">OUR APPROACH</p><h2>People first. Intelligence powered.</h2></div><div className="motion-reveal"><p>CareerDev Global combines experienced career and leadership professionals with an AI-enabled infrastructure designed to organise insight, research opportunities and support better decisions.</p><p className="small-note">AI assists with analysis, research and drafting. Human professionals remain responsible for high-impact recommendations and client-facing decisions.</p></div></div>
      </section>
      <section className="section homepage-faq" id="homepage-faq">
        <div className="container">
          <p className="eyebrow">HELPFUL ANSWERS</p>
          <p className="homepage-section-intro">Learn how our career intelligence, coaching and talent development services work.</p>
          <div className="homepage-faq-list">{homepageFaqs.map(({ question, answer }) => (
            <details key={question}><summary>{question}</summary><div className="homepage-faq-answer">{answer}</div></details>
          ))}</div>
          <p className="homepage-faq-more">Visit our full <a href="/faq"><strong>FAQ</strong></a> and <a href="/help-center"><strong>Help Center</strong></a> <strong>→</strong></p>
        </div>
      </section>
      <section className="cta-section" id="contact"><div className="container cta-inner"><div className="motion-reveal"><p className="eyebrow">START YOUR JOURNEY</p><h2>Ready to unlock your next opportunity?</h2></div><a className="button light motion-reveal" href="mailto:hello@careerdevglobal.com" data-analytics-event="generate_lead" data-analytics-param-lead_type="email_enquiry">Talk to CareerDev Global</a></div></section>
      <style>{`
        /* Keep the two audience/service section statements aligned on one line above mobile. */
        #services > .container > h2,
        #who-we-serve-title { max-width: none; font-size: clamp(20px, 2.7vw, 32px); line-height: 1.2; white-space: nowrap; }
        @media (max-width: 760px) {
          #services > .container > h2,
          #who-we-serve-title { font-size: clamp(21px, 5.6vw, 28px); white-space: normal; }
        }
        .homepage-faq-list { max-width: 900px; margin-top: 26px; border-top: 1px solid #d6e5f3; }
        .homepage-faq-list details { padding: 18px 4px; border-bottom: 1px solid #d6e5f3; }
        .homepage-faq-list summary { color: #022055; font-size: 17px; font-weight: 800; cursor: pointer; }
        .homepage-faq-list .homepage-faq-answer { max-width: 820px; margin: 12px 0 0; color: #536981; line-height: 1.75; }
        .homepage-faq-list .homepage-faq-answer p { margin: 0; }
        .homepage-faq-list .homepage-faq-answer a { color: #0b4f91; text-decoration: underline; text-underline-offset: 3px; }
        .who-we-serve { background: linear-gradient(135deg, #f3f9ff 0%, #e7f3ff 48%, #f5fbff 100%); }
        .who-we-serve-heading { max-width: 760px; }
        .who-we-serve-heading h2 { color: #022055; }
        .who-we-serve-intro { max-width: 700px; margin: -8px 0 0; color: #526985; font-size: 17px; line-height: 1.7; }
        .who-we-serve-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 18px; margin-top: 34px; }
        .who-we-serve-card { min-height: 265px; padding: 26px 22px; border: 1px solid #c9def2; border-radius: 22px; background: linear-gradient(155deg, rgba(255,255,255,.98) 0%, rgba(237,246,255,.96) 100%); box-shadow: 0 12px 32px rgba(2,32,85,.055); display: flex; flex-direction: column; align-items: flex-start; transition: transform .2s ease, box-shadow .2s ease, border-color .2s ease; }
        .who-we-serve-card:hover { transform: translateY(-4px); border-color: #9fc6ec; box-shadow: 0 18px 38px rgba(2,32,85,.10); }
        .who-we-serve-icon { width: 54px; height: 54px; display: grid; place-items: center; margin-bottom: 19px; border: 1px solid #c4ddf5; border-radius: 17px; background: linear-gradient(145deg, #e2f0ff, #d8ebff); color: #0b4f91; }
        .who-we-serve-icon svg { width: 30px; height: 30px; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
        .who-we-serve-card h3 { margin: 0 0 10px; color: #022055; font-size: 19px; line-height: 1.25; }
        .who-we-serve-card p { margin: 0; color: #536981; font-size: 14px; line-height: 1.7; }
        @media (max-width: 1050px) { .who-we-serve-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
        @media (max-width: 700px) { .who-we-serve-grid { grid-template-columns: 1fr; gap: 14px; margin-top: 27px; } .who-we-serve-card { min-height: 0; padding: 23px; } .who-we-serve-intro { font-size: 15px; } }
        @media (prefers-reduced-motion: reduce) { .who-we-serve-card { transition: none; } }
      `}</style>
    </main>
  );
}
