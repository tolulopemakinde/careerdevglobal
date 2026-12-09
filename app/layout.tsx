import type { Metadata } from "next";
import "./globals.css";
import "./homepage-motion.css";
import "./auth.css";
import "./responsive.css";
import "./site-pages.css";
import NavigationEnhancements from "./navigation-enhancements";
import SiteHeader from "./components/site-header";
import SiteFooter from "./components/site-footer";
import PwaInstallPrompt from "./pwa-install-prompt";
import SiteMotion from "./components/site-motion";
import AnalyticsClickTracker from "./analytics-click-tracker";
import BrevoRouteTracker from "./brevo-route-tracker";

const SITE_URL = "https://www.careerdevglobal.com";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Career Development & Global Talent Mobility | CareerDev Global",
  description: "Career development, leadership development, and global talent mobility powered by human expertise and AI-enabled career intelligence.",
  icons: {
    icon: [{ url: "/S1.svg", type: "image/svg+xml" }],
    shortcut: [{ url: "/S1.svg", type: "image/svg+xml" }],
    apple: [{ url: "/S1.svg", type: "image/svg+xml" }],
  },
  openGraph: {
    type: "website",
    siteName: "CareerDev Global",
    title: "CareerDev Global | Unleashing Your Potential",
    description: "Career development, leadership development, and global talent mobility powered by human expertise and AI-enabled career intelligence.",
    images: [{ url: "/F1.png?v=2", alt: "CareerDev Global official logo" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "CareerDev Global | Unleashing Your Potential",
    description: "Career development, leadership development, and global talent mobility powered by human expertise and AI-enabled career intelligence.",
    images: ["/F1.png?v=2"],
  },
  appleWebApp: { capable: true, title: "CareerDev Global", statusBarStyle: "black-translucent" },
  manifest: "/manifest.webmanifest",
};

const organizationSchema = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "CareerDev Global",
      url: SITE_URL,
      logo: { "@type": "ImageObject", url: `${SITE_URL}/F1.png` },
      slogan: "Unleashing Your Potential",
      description: "Career development, leadership development, and global talent mobility powered by human expertise and AI-enabled career intelligence.",
      knowsAbout: ["Career development", "Career coaching", "Leadership development", "Career intelligence", "Talent mobility", "Workforce development", "Employability"],
      contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: "hello@careerdevglobal.com", availableLanguage: ["English"] }
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: "CareerDev Global",
      description: "Career development, leadership development, and global talent mobility powered by human expertise and AI-enabled career intelligence.",
      publisher: { "@id": `${SITE_URL}/#organization` },
      inLanguage: "en"
    }
  ]
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        {/* Google Tag Manager */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
              new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
              j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
              'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
              })(window,document,'script','dataLayer','GTM-TSXWB78Z');`,
          }}
        />
        {/* Brevo Tracker is installed through the existing Google Tag Manager container. */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationSchema) }} />
      </head>
      <body>
        {/* Google Tag Manager (noscript) */}
        <noscript>
          <iframe
            src="https://www.googletagmanager.com/ns.html?id=GTM-TSXWB78Z"
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
            title="Google Tag Manager"
          />
        </noscript>
        <a className="skip-link" href="#services">Skip to content</a>
        <AnalyticsClickTracker />
        <BrevoRouteTracker />
        <SiteHeader />
        <NavigationEnhancements />
        <SiteMotion />
        <PwaInstallPrompt />
        {children}
        <SiteFooter />
        <a className="ai-career-intelligence-fab" href="/career-intelligence" style={{position:"fixed",right:20,bottom:20,zIndex:50,padding:"13px 17px",borderRadius:999,background:"#0879ad",color:"#fff",textDecoration:"none",fontWeight:800,fontSize:13,boxShadow:"0 10px 30px rgba(0,70,110,.25)"}}>✦ AI Career Intelligence</a>
      </body>
    </html>
  );
}
