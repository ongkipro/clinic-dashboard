// Foto & Bandingkan host panel (HYG-AUDIT-43, PR-32, CLIN-015, CLIN-021, CLIN-026; 19:86–88): a server component the four hosts render
// under Suspense, in its own tenant transaction. The database decides what is listed (media_list: the clinical readers at their allowed
// branches, BC photos only, audited media_listed); the panel only mirrors the write rules (media_add: BC, doctor, nurse, therapist at the visit's
// branch on an open visit; media_remove: the uploader or a facility head at the branch) and reads the clinical_photo consent before
// offering Ambil Foto. The default Bandingkan pair (earliest and latest of one angle) is compared here (audited media_compared).
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { compareMedia, type Comparison, listMedia, type MediaRow, visitPhotos } from "../../../../modules/clinical/media/media";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { consentActive, currentText } from "../../../../modules/patients/consents/consents";
import { CONSENT_RECORDERS } from "../../../../modules/patients/profile";
import { activeZone } from "../../active-zone";
import { ownRead } from "../own-read";
import { AREA_NAMERS, defaultPair, DOCUMENT_UPLOADERS, isPhoto, REMOVERS, UPLOADERS } from "./labels";
import { type PanelPhoto, PhotoPanel } from "./photos";

const muted = "m-0 text-sm text-muted-foreground";
// An optional read under its own savepoint: a refusal leaves the panel readable (null).
async function optional<T>(db: Db, name: string, fn: () => Promise<T>): Promise<T | null> {
  await db.query(`savepoint ${name}`);
  try {
    const r = await fn();
    await db.query(`release savepoint ${name}`);
    return r;
  } catch (e) {
    await db.query(`rollback to savepoint ${name}`);
    if (e instanceof CommandError) return null;
    throw e;
  }
}

/** Behind the title of a closed part: how many photos the patient has (AU-clinical-6). Nothing when it cannot be read; the panel says that itself. */
export async function PhotoCount({ patient }: { patient: string }) {
  const rows = await ownRead("media_count", (db) => listMedia(db, patient));
  const n = rows?.filter(isPhoto).length;
  return n === undefined ? null : <>{n > 0 ? `, ${n} foto` : ", belum ada foto"}</>;
}

export async function MediaPanel({ patientId, visit, path, compare = true, folded = false }: {
  patientId: string;
  /** The visit a new photo belongs to (upload only on an open visit of the active branch); null on the patient profile. */
  visit: { id: string; branchId: string; open: boolean } | null;
  /** The host page (revalidated after a write). */
  path: string;
  compare?: boolean;
  /** The stored photos and Bandingkan closed under their count (Ruang Tindakan): taking one and what is missing stay in view. */
  folded?: boolean;
}) {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  const c = rc.active.context;
  const role = c.actingRole;
  const canUpload = !!visit && visit.open && UPLOADERS.includes(role) && visit.branchId === c.activeBranchId;
  const out = await withTenantContext(await appPool(), c, async (db) => {
    const rows = await optional(db, "media_rows", () => listMedia(db, patientId));
    if (!rows) return null;
    const consent = canUpload ? await optional(db, "media_consent", () => consentActive(db, patientId, "clinical_photo")) : null;
    // Asked where the photo is taken: the doctor or BC records the answer here; a nurse may not record a consent.
    const t = consent === false && CONSENT_RECORDERS.includes(role) ? await currentText(db, "clinical_photo") : undefined;
    const text = t ? { id: t.id, version: t.version, body: t.body } : t;
    const photos = rows.filter(isPhoto);
    const here = visit ? await optional(db, "media_visit", () => visitPhotos(db, visit.id)) : null;
    const pair = compare ? defaultPair(photos) : null;
    const initial: Comparison | null = pair ? await optional(db, "media_compare", () => compareMedia(db, pair[0].id, pair[1].id)) : null;
    return { rows, consent, text, initial, areas: here?.areas ?? [], treatments: here?.treatments ?? [] };
  });
  if (!out) return <p className={muted}>Foto klinis tidak dapat ditampilkan untuk peran Anda di cabang ini.</p>;
  const removable = (m: MediaRow) =>
    REMOVERS.includes(role) && m.branch_id === c.activeBranchId && (role === "facility_head" || m.uploaded_by === c.staffId);
  const tz = await activeZone();
  const photos: PanelPhoto[] = out.rows.filter(isPhoto).map((m) => ({ ...m, tz, removable: removable(m), markable: m.branch_id === c.activeBranchId && (AREA_NAMERS.includes(role) || m.uploaded_by === c.staffId && REMOVERS.includes(role)), nameable: AREA_NAMERS.includes(role) && m.branch_id === c.activeBranchId, thisVisit: m.visit_id === visit?.id }));
  return (
    <PhotoPanel ctx={renderedContext(c)} path={path} photos={photos} documents={out.rows.filter((m) => m.kind === "document").map((m) => ({ ...m, tz }))}
      upload={canUpload ? { visit: visit!.id, patient: patientId, areas: out.areas, treatments: out.treatments, documents: DOCUMENT_UPLOADERS.includes(role) } : null} treatments={out.treatments}
      // consent null (a refused read) is shown as missing: nothing is offered that the action would refuse.
      consent={canUpload ? out.consent === true : null}
      consentText={out.text} compare={compare} folded={folded} initial={out.initial} patient={patientId} />
  );
}
