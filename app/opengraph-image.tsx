import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "CareerDev Global official logo";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  // F1.png is the existing, high-resolution raster wordmark used for
  // CareerDev Global branding. PNG is deliberately used here because
  // social preview renderers do not consistently rasterize complex SVGs.
  const deploymentHost = process.env.VERCEL_URL;
  const logoUrl = deploymentHost
    ? `https://${deploymentHost}/F1.png`
    : "https://www.careerdevglobal.com/F1.png";

  const response = await fetch(logoUrl, {
    headers: { accept: "image/png" },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Unable to load CareerDev Global PNG logo: ${response.status}`);
  }

  const logoBytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (const byte of logoBytes) binary += String.fromCharCode(byte);
  const logoDataUri = `data:image/png;base64,${btoa(binary)}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "55px 45px",
          boxSizing: "border-box",
          backgroundColor: "#ffffff",
        }}
      >
        <img
          src={logoDataUri}
          width="1110"
          height="402"
          alt="CareerDev Global"
          style={{ objectFit: "contain" }}
        />
      </div>
    ),
    { ...size },
  );
}
