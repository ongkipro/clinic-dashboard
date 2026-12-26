// The icons of the browser tab and of a tablet's home screen, our own drawings (app: a flower; console: clinic fronts in a row; clinic: two
// leaves without our name, for a patient's page). Imported, so they live under /_next/static, which every host serves; no host needs a path for them.
import type { Metadata } from "next";
import app180 from "./app-180.png";
import app192 from "./app-192.png";
import app512 from "./app-512.png";
import appMaskable from "./app-maskable-512.png";
import appSvg from "./app.svg";
import clinicSvg from "./clinic.svg";
import consoleSvg from "./console.svg";

const svg = (i: { src: string }) => ({ url: i.src, type: "image/svg+xml", sizes: "any" });

/** Every page of the staff app, signed in or not. The manifest lets a tablet keep the app on its home screen. */
export const APP_ICONS: Pick<Metadata, "icons" | "manifest" | "appleWebApp"> = {
  icons: { icon: svg(appSvg), apple: { url: app180.src, sizes: "180x180" } },
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "KlinikMu", statusBarStyle: "default" },
};
export const SITE_ICONS: Metadata["icons"] = { icon: svg(appSvg), apple: { url: app180.src, sizes: "180x180" } };
export const CONSOLE_ICONS: Metadata["icons"] = { icon: svg(consoleSvg) };
export const CLINIC_ICONS: Metadata["icons"] = { icon: svg(clinicSvg) };

export const MANIFEST_ICONS = [
  { src: app192.src, sizes: "192x192", type: "image/png" },
  { src: app512.src, sizes: "512x512", type: "image/png" },
  { src: appMaskable.src, sizes: "512x512", type: "image/png", purpose: "maskable" },
];
