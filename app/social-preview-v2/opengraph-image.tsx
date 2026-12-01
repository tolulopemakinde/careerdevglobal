import { ImageResponse } from "next/og";
import { careerDevLogoDataUri } from "../social-preview-logo";

export const runtime = "edge";
export const alt = "CareerDev Global official logo";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function SocialPreviewImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxSizing: "border-box",
          padding: "72px 40px",
          backgroundColor: "#ffffff",
        }}
      >
        <img
          src={careerDevLogoDataUri}
          width="1120"
          height="378"
          alt="CareerDev Global official logo"
          style={{ objectFit: "contain" }}
        />
      </div>
    ),
    { ...size },
  );
}
