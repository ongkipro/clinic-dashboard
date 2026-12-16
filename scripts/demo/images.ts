// HYG-AUDIT-104, local presentation demo only: synthetic images, drawn as SVG (gradients, soft shapes, a monogram in the open
// DejaVu/Noto sans; no photograph, person, face, third-party logo, Apple font or SF Symbol) and encoded to WebP with the sharp
// build Next.js already depends on (resolved through next's own dependency: nothing new is installed). sharp writes no EXIF,
// XMP or ICC data. The bytes reach the database only through the application's writers (putSiteMedia, addMedia), so their type
// sniffing, EXIF refusal and size checks run as for an upload from the browser.
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import type pg from "pg";
import { addMedia, type PhotoAngle } from "../../src/modules/clinical/media/media.ts";
import { dbMediaStore } from "../../src/modules/clinical/media/store.ts";
import { putSiteMedia } from "../../src/modules/public-site/media.ts";

type SharpChain = { webp(o: { quality: number }): { toBuffer(): Promise<Buffer> } };
let sharpFn: ((input: Buffer) => SharpChain) | null = null;
function sharp(): (input: Buffer) => SharpChain {
  if (!sharpFn) {
    const nextPkg = realpathSync(createRequire(import.meta.url).resolve("next/package.json"));
    sharpFn = createRequire(nextPkg)("sharp") as (input: Buffer) => SharpChain;
  }
  return sharpFn;
}

export const webp = (svg: string, quality = 82) => sharp()(Buffer.from(svg)).webp({ quality }).toBuffer();

// Deterministic small numbers from a label (the same brand always gets the same picture).
function seq(label: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
    return (h % 1000) / 1000;
  };
}

function tint(hex: string, toWhite: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * toWhite));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function heroSvg(accent: string, label: string): string {
  const r = seq(label);
  const blobs = Array.from({ length: 5 }, (_, i) => {
    const cx = Math.round(200 + r() * 1200);
    const cy = Math.round(100 + r() * 700);
    return `<circle cx="${cx}" cy="${cy}" r="${Math.round(140 + r() * 260)}" fill="${tint(accent, 0.35 + i * 0.12)}" fill-opacity="${(0.18 + r() * 0.2).toFixed(2)}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${tint(accent, 0.82)}"/><stop offset="1" stop-color="${tint(accent, 0.25)}"/></linearGradient></defs>
<rect width="1600" height="900" fill="url(#g)"/>${blobs}
<path d="M0 760 C 400 680, 900 860, 1600 720 L 1600 900 L 0 900 Z" fill="#ffffff" fill-opacity="0.35"/></svg>`;
}

export function logoSvg(accent: string, monogram: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tint(accent, 0.15)}"/><stop offset="1" stop-color="${accent}"/></linearGradient></defs>
<rect width="512" height="512" rx="112" fill="url(#g)"/>
<circle cx="256" cy="256" r="178" fill="none" stroke="#ffffff" stroke-opacity="0.55" stroke-width="10"/>
<text x="256" y="300" text-anchor="middle" font-family="DejaVu Sans, Noto Sans, sans-serif" font-size="150" font-weight="700" fill="#ffffff">${monogram}</text></svg>`;
}

// An abstract close-up texture in skin-like tones (no face, no body part, no person): Pemeriksaan's photo slots.
export function skinSvg(label: string, w: number, h: number): string {
  const r = seq(label);
  const base = ["#E8C3A8", "#D9A88A", "#C98F72", "#F0D2BE"][Math.floor(r() * 4)];
  const spots = Array.from({ length: 26 }, () => {
    const x = Math.round(r() * w);
    const y = Math.round(r() * h);
    return `<ellipse cx="${x}" cy="${y}" rx="${Math.round(6 + r() * 26)}" ry="${Math.round(5 + r() * 20)}" fill="#8C5A44" fill-opacity="${(0.06 + r() * 0.16).toFixed(2)}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><radialGradient id="g" cx="0.45" cy="0.4" r="0.8"><stop offset="0" stop-color="${tint(base, 0.25)}"/><stop offset="1" stop-color="${base}"/></radialGradient></defs>
<rect width="${w}" height="${h}" fill="url(#g)"/>${spots}</svg>`;
}

// The public site's logo and hero, through site_media_put (the site settings row must exist; publish afterwards). `null`
// objects: the bytes go to the database, never to an object store (the local demo has none).
export async function uploadSiteMedia(db: pg.ClientBase, accent: string, monogram: string, label: string): Promise<{ hero: string; logo: string }> {
  const hero = await putSiteMedia(db, "hero", await webp(heroSvg(accent, label)), null);
  const logo = await putSiteMedia(db, "logo", await webp(logoSvg(accent, monogram)), null);
  return { hero: hero.ref, logo: logo.ref };
}

// One examination photo (and its thumbnail, as the browser makes one) on a draft examination, stored in the database.
export async function addExamPhoto(db: pg.ClientBase, key: string, p: { visitId: string; examId: string; angle: PhotoAngle; label: string; takenAt?: Date }) {
  const full = await webp(skinSvg(p.label, 1600, 1200), 80);
  const thumb = await webp(skinSvg(p.label, 480, 360), 70);
  return addMedia(
    db,
    key,
    { visitId: p.visitId, kind: "photo", angle: p.angle, fileName: `foto-${p.angle}.webp`, bytes: full, thumb, examinationId: p.examId, takenAt: p.takenAt },
    dbMediaStore,
  );
}
