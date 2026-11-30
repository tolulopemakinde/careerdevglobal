import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "CareerDev Global official logo — Unleashing Your Potential";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  // Load the exact user-supplied CareerDev Global logo from this deployment's
  // public asset. Keep the image's original aspect ratio and show it uncropped.
  const deploymentHost = process.env.VERCEL_URL;
  const logoUrl = deploymentHost
    ? `https://${deploymentHost}/careerdev-global-official-logo.png`
    : "https://www.careerdevglobal.com/careerdev-global-official-logo.png";
  const logoResponse = await fetch(logoUrl);

  if (!logoResponse.ok) {
    throw new Error(
      `Unable to load official CareerDev Global logo: ${logoResponse.status}`,
    );
  }

  const logoBytes = new Uint8Array(await logoResponse.arrayBuffer());
  let logoBinary = "";
  for (const byte of logoBytes) logoBinary += String.fromCharCode(byte);
  const logoDataUri = `data:image/png;base64,${btoa(logoBinary)}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "58px 72px",
          boxSizing: "border-box",
          background: "#ffffff",
          color: "#022056",
          fontFamily: "Arial, sans-serif",
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: "100%",
            height: 18,
            background: "#bcebb7",
            display: "flex",
          }}
        />
        <div
          style={{
            width: 660,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: 22,
          }}
        >
          <div style={{ display: "flex", fontSize: 25, fontWeight: 700, letterSpacing: 2, color: "#087c57" }}>
            CAREER DEVELOPMENT • LEADERSHIP • TALENT MOBILITY
          </div>
          <div style={{ display: "flex", fontSize: 65, lineHeight: 1.08, fontWeight: 800, color: "#022056" }}>
            Unleashing Your Potential.
          </div>
          <div style={{ display: "flex", fontSize: 29, lineHeight: 1.35, color: "#46566f" }}>
            Developing careers, leaders, and talents across borders.
          </div>
          <div style={{ display: "flex", marginTop: 10, fontSize: 25, fontWeight: 700, color: "#087c57" }}>
            www.careerdevglobal.com
          </div>
        </div>
        <div
          style={{
            width: 380,
            height: 390,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#ffffff",
            flexShrink: 0,
          }}
        >
          <img
            src={logoDataUri}
            width="360"
            height="350"
            style={{ objectFit: "contain" }}
            alt="Official CareerDev Global logo"
          />
        </div>
      </div>
    ),
    { ...size },
  );
}
