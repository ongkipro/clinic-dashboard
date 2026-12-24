// Foto & Bandingkan pure helpers (HYG-AUDIT-43, PR-32, CLIN-015, 19:86–88): angle labels, grouping by angle, the default compare pair,
// the next angle of a series and the compare warnings. No clinical content; no score (CLIN-013).
import type { CompareReason, MediaRow, PhotoAngle, PhotoArea } from "../../../../modules/clinical/media/media";

// In protocol order (PHOTO_ANGLES, schema.ts; a test pins it): client code reads the order from here, so the drizzle schema module never
// reaches the browser bundle.
export const ANGLE_LABEL: Record<PhotoAngle, string> = {
  depan: "Depan", serong_45: "Serong 45°", samping: "Samping", atas: "Atas", bawah: "Bawah", dekat: "Dekat",
};
const ANGLES = Object.keys(ANGLE_LABEL) as PhotoAngle[];
// The compare verdict as plain warnings (CLIN-015): never a score, grade or percentage.
export const REASON_LABEL: Record<CompareReason, string> = {
  angle_differs: "Sudut berbeda",
  angle_not_in_protocol: "Sudut di luar protokol foto klinik",
  aspect_differs: "Rasio berbeda",
  time_too_close: "Jarak waktu terlalu dekat",
};
// The refusal when the PR-4 ledger holds no active clinical_photo consent (the upload action reads consent_active first).
export const NO_CONSENT = "Pasien belum memberi persetujuan foto klinis. Catat persetujuannya di Profil Pasien ▸ Persetujuan, lalu ambil foto.";
// What a photo shows (0271): BC open face photos (body where the facility head opened them), an intimate one only the treating doctor and the facility head.
export const AREA_LABEL: Record<PhotoArea, string> = { face: "Wajah", body: "Badan", intimate: "Area pribadi" };
// Nothing is chosen beforehand for who may take more than the face: a body photo saved as "Wajah" would open to BC.
export type AreaChoice = { area: PhotoArea | ""; agreed: boolean; noFace: boolean; companion: "" | "present" | "declined" };
export const noArea = (areas: PhotoArea[]): AreaChoice => ({ area: areas.length === 1 ? areas[0] : "", agreed: false, noFace: false, companion: "" });
export const areaReady = (c: AreaChoice): boolean => c.area !== "" && (c.area !== "intimate" || (c.agreed && c.noFace && c.companion !== ""));
export const AREA_NAMERS = ["doctor", "nurse", "facility_head"];
// How many photos a host shows before "Lihat semua (N)".
export const SHOWN = 12;
// The roles the database admits (0072): upload media_uploader, remove media_remove; reading is media_readable (BC: photos only).
export const UPLOADERS = ["bc", "doctor", "nurse"];
export const REMOVERS = ["bc", "doctor", "nurse", "facility_head"];

export type Photo = MediaRow & { kind: "photo"; angle: PhotoAngle; width: number; height: number };
export const isPhoto = (m: MediaRow): m is Photo => m.kind === "photo" && !!m.angle && !!m.width && !!m.height;
const newest = (a: MediaRow, b: MediaRow) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : a.id < b.id ? 1 : -1);

// The photos grouped by angle (protocol order), newest first inside a group; `limit` keeps only the newest overall (the rest are
// counted in `hidden`). An angle without a photo has no group.
export function groupByAngle(photos: Photo[], limit = Infinity): { groups: { angle: PhotoAngle; photos: Photo[] }[]; hidden: number } {
  const shown = [...photos].sort(newest).slice(0, limit);
  const groups = ANGLES.map((angle) => ({ angle, photos: shown.filter((p) => p.angle === angle) })).filter((g) => g.photos.length > 0);
  return { groups, hidden: photos.length - shown.length };
}

// The default Bandingkan pair: the earliest and the latest photo of one angle — the angle of the newest photo that has an earlier one,
// else the first angle (protocol order) with two photos; null when no angle has two.
export function defaultPair(photos: Photo[]): [Photo, Photo] | null {
  const sorted = [...photos].sort(newest);
  const angles = [...new Set(sorted.map((p) => p.angle))];
  for (const angle of angles) {
    const same = sorted.filter((p) => p.angle === angle);
    if (same.length >= 2) return [same[same.length - 1], same[0]];
  }
  return null;
}

// Foto lalu beside the camera: the newest photo of the same angle and the same area the reader may see (the list holds no other). Also one of this visit:
// the photo after a treatment is compared with the one before it. A photo whose area nobody named is not offered.
export function photoBefore<P extends Photo>(photos: P[], angle: PhotoAngle, area: PhotoArea | ""): P | null {
  return area === "" ? null : [...photos].sort(newest).find((p) => p.angle === angle && p.area === area) ?? null;
}

// After an upload the next angle of the protocol is preselected, so a 3–5 angle series is quick; the last wraps to the first.
export function nextAngle(a: PhotoAngle): PhotoAngle {
  return ANGLES[(ANGLES.indexOf(a) + 1) % ANGLES.length];
}

// The host paths an action may revalidate (the four hosts of the panel).
export const HOST_PATH = /^\/(pemeriksaan|pendampingan|pasien|ruang)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
