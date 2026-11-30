import { ImageResponse } from "next/og";

// Embed the verified local PNG so the edge image renderer does not depend on
// fetching an external SVG (which previously produced a blank white preview).
const logoDataUri = "data:image/png;base64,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";

export const runtime = "edge";
export const alt = "CareerDev Global — Unleashing Your Potential";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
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
            width: 350,
            height: 350,
            borderRadius: 175,
            background: "#e9f8e6",
            border: "3px solid #bcebb7",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          }}
        >
          <img src={logoDataUri} width="330" height="330" style={{ objectFit: "contain" }} />
        </div>
      </div>
    ),
    { ...size },
  );
}
