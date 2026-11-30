import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "CareerDev Global official website logo";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  // S2.svg is the exact logo displayed in the website header. Use that
  // original vector asset directly; do not redraw, crop, or restyle it.
  const deploymentHost = process.env.VERCEL_URL;
  const logoUrl = deploymentHost
    ? `https://${deploymentHost}/S2.svg`
    : "https://www.careerdevglobal.com/S2.svg";

  const response = await fetch(logoUrl, {
    headers: { accept: "image/svg+xml" },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Unable to load the website logo: ${response.status}`);
  }

  const logoBytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (const byte of logoBytes) binary += String.fromCharCode(byte);
  const logoDataUri = `data:image/svg+xml;base64,${btoa(binary)}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#ffffff",
          padding: "70px 55px",
          boxSizing: "border-box",
        }}
      >
        <img
          src={logoDataUri}
          width="1090"
          height="368"
          alt="CareerDev Global"
          style={{ objectFit: "contain" }}
        />
      </div>
    ),
    { ...size },
  );
}
