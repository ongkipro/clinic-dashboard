// Foto & Bandingkan pure helpers (HYG-AUDIT-43, PR-32, CLIN-015, 19:86–88): angle labels, grouping by angle, the default compare pair,
// the next angle of a series and the compare warnings. No clinical content; no score (CLIN-013).
import type { CompareReason, MediaRow, PhotoAngle, PhotoArea, PhotoMoment, PhotoSide, PhotoTreatment } from "../../../../modules/clinical/media/media";
import { isIsoDate } from "../../../../modules/import/sheet";
import { todayAt } from "../../branch-time";

// In protocol order (PHOTO_ANGLES, schema.ts; a test pins it): client code reads the order from here, so the drizzle schema module never
// reaches the browser bundle.
export const ANGLE_LABEL: Record<PhotoAngle, string> = {
  depan: "Depan", serong_45: "Serong 45°", samping: "Samping", atas: "Atas", bawah: "Bawah", dekat: "Dekat",
};
const ANGLES = Object.keys(ANGLE_LABEL) as PhotoAngle[];
// The compare verdict as plain warnings (CLIN-015): never a score, grade or percentage.
export const REASON_LABEL: Record<CompareReason, string> = {
  angle_differs: "Sudut berbeda",
  side_differs: "Sisi kiri dan kanan berbeda",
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
export const UPLOADERS = ["bc", "doctor", "nurse", "therapist"];
export const REMOVERS = ["bc", "doctor", "nurse", "therapist", "facility_head"];
export const DOCUMENT_UPLOADERS = ["doctor", "nurse"];
export const MOMENT_LABEL: Record<PhotoMoment, string> = { before: "Sebelum", after: "Sesudah" };
export const SIDE_LABEL: Record<PhotoSide, string> = { left: "Kiri", right: "Kanan" };
/** Seen from the side a face is two photos: left and right are never compared with each other. */
export const sided = (a: PhotoAngle) => a === "serong_45" || a === "samping";
// What the next photo is, proposed from where the treatments stand: a finished one with a photo before and none after, the running one, a finished one without a photo after, else the first that waits.
export type Marked = { item: string; moment: PhotoMoment };
export function proposedMark(t: PhotoTreatment[]): Marked | null {
  const now = t.find((x) => x.state === "running") ?? t.find((x) => x.state === "waiting");
  const done = t.filter((x) => x.state === "done");
  const due = done.find((x) => x.after === 0 && x.before > 0);
  if (due) return { item: due.id, moment: "after" };
  if (now?.state === "running") return { item: now.id, moment: "before" };
  const bare = done.filter((x) => x.after === 0).at(-1); // a waiting item is often one the patient did not take today
  if (bare) return { item: bare.id, moment: "after" };
  if (now) return { item: now.id, moment: "before" };
  return done.length ? { item: done[done.length - 1].id, moment: "after" } : null;
}
/** One line per photo that is still missing; it never holds anything back. */
export const missingPhotos = (t: PhotoTreatment[]): string[] => t.flatMap((x) =>
  x.state === "running" && x.before === 0 ? [`Belum ada foto sebelum ${x.name}.`] : x.state === "done" && x.after === 0 ? [`Belum ada foto sesudah ${x.name}.`] : []);
/** "Sebelum Laser Toning, kiri" */
export const markText = (p: MediaRow) => [p.moment && p.treatment ? `${MOMENT_LABEL[p.moment]} ${p.treatment}` : "", p.side ? SIDE_LABEL[p.side].toLowerCase() : ""].filter(Boolean).join(", ");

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

// The default Bandingkan pair: the earliest and the latest photo of one angle and area, those of the newest photo that has an earlier one;
// null when no two photos show the same: the reader chooses then, because a front view beside a 45 degree one shows no change.
export function defaultPair(photos: Photo[]): [Photo, Photo] | null {
  const sorted = [...photos].sort(newest);
  const view = (p: Photo) => `${p.angle} ${p.area ?? ""} ${p.side ?? ""}`;
  // The newest treatment with a before and an after of one view comes first (0506): that is the pair the marks were made for.
  for (const after of sorted.filter((p) => p.moment === "after")) {
    const before = sorted.filter((p) => p.moment === "before" && p.plan_item_id === after.plan_item_id && p.visit_id === after.visit_id && view(p) === view(after)).at(-1);
    if (before) return [before, after];
  }
  for (const of of new Set(sorted.map(view))) {
    const same = sorted.filter((p) => view(p) === of);
    if (same.length >= 2) return [same[same.length - 1], same[0]];
  }
  return null;
}

// Foto lalu beside the camera: the newest photo of the same angle and the same area the reader may see (the list holds no other). Also one of this visit:
// the photo after a treatment is compared with the one before it. A photo whose area nobody named is not offered.
export function photoBefore<P extends Photo>(photos: P[], angle: PhotoAngle, area: PhotoArea | "", side?: PhotoSide): P | null {
  return area === "" ? null : [...photos].sort(newest).find((p) => p.angle === angle && p.area === area && (!side || !p.side || p.side === side)) ?? null;
}

// After an upload the next angle of the protocol is preselected, so a 3–5 angle series is quick; the last wraps to the first.
export function nextAngle(a: PhotoAngle): PhotoAngle {
  return ANGLES[(ANGLES.indexOf(a) + 1) % ANGLES.length];
}

// The host paths an action may revalidate (the four hosts of the panel).
export const HOST_PATH = /^\/(pemeriksaan|pendampingan|pasien|ruang)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\/hasil)?$/i;

// Clinical document date: must be a real calendar date not past today at the branch; stored as noon Jakarta so every Indonesian zone reads the same day.
export function documentDate(on: string, tz: string, now = new Date()): Date | null {
  return isIsoDate(on) && on <= todayAt(tz, now) ? new Date(`${on}T05:00:00Z`) : null;
}

/** The photos of one view (angle, side, area) from old to new; the view with the most photos first. An area nobody named is a view of its own. */
export function viewsOf(photos: Photo[]): { id: string; label: string; photos: Photo[] }[] {
  const by = new Map<string, Photo[]>();
  for (const p of [...photos].sort(newest).reverse()) by.set([p.angle, p.side ?? "", p.area ?? ""].join("."), [...(by.get([p.angle, p.side ?? "", p.area ?? ""].join(".")) ?? []), p]);
  return [...by].map(([id, list]) => ({ id, photos: list, label: [ANGLE_LABEL[list[0].angle].toLowerCase(), list[0].side && SIDE_LABEL[list[0].side].toLowerCase(), list[0].area ? AREA_LABEL[list[0].area].toLowerCase() : "area belum diberi nama"].filter(Boolean).join(", ") }))
    .sort((a, b) => b.photos.length - a.photos.length);
}
