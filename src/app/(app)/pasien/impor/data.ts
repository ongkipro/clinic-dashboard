// UX-1 / UX-41 ▸ Impor Data Awal loader (PR-85, DATA-58, ARCH-10; T-128).
// Owner-only workspace: checks real-patient gate blockers (DPA/residency) and lists sanitized batch summaries.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { listImportBatches, type BatchSummaryDto } from "../../../../modules/import";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { envOf, KIND_LABEL, OBLIGATION_LABEL, realPatientGateStatus, type Obligation, type StorageKind } from "../../../../modules/platform/residency";

const BLOCKER_COPY: Record<string, string> = {
  residency_opinion_missing: "Opini hukum residensi data belum dicatat oleh pemilik platform.",
  residency_opinion_negative: "Opini hukum residensi data bernilai negatif; lokasi server Indonesia diperlukan.",
  residency_opinion_inconclusive: "Opini hukum residensi data belum konklusif.",
  residency_attestation_missing: "Atestasi lokasi server produksi belum tercatat.",
  residency_attestation_mismatch: "Lokasi server terpasang tidak cocok dengan deklarasi residensi.",
  residency_attestation_stale: "Atestasi lokasi server tidak cocok dengan rilis aktif.",
  vendor_profile_placeholder: "Profil badan hukum KlinikMu masih mengandung placeholder.",
};

// real_patient_gate (0133) answers prefixed codes: "obligation:<name>", "residency:<code>", "vendor:<code>[:<kind>]". Each becomes the
// plain sentence the owner can act on; an unknown code still says what kind of prerequisite it is (never a raw code).
const GATE_COPY: Record<string, string> = {
  "residency:unattested": "Lokasi penyimpanan data produksi belum terverifikasi untuk rilis yang berjalan (diurus tim KlinikMu).",
  "residency:opinion_unapproved": "Pendapat hukum lokasi data belum disetujui di Kepatuhan & Pendapat Ahli.",
  "vendor:profile_missing": "Profil badan hukum KlinikMu belum lengkap (diurus tim KlinikMu).",
  "vendor:residency_opinion_required": "Pendapat hukum lokasi data belum ada, padahal sebagian data disimpan di luar Indonesia (diurus tim KlinikMu).",
  "vendor:residency_opinion_negative": "Pendapat hukum lokasi data negatif untuk penyimpanan di luar Indonesia (diurus tim KlinikMu).",
  "vendor:residency_opinion_inconclusive": "Pendapat hukum lokasi data belum tegas (diurus tim KlinikMu).",
};
export function labelForGateBlocker(code: string): string {
  if (code in BLOCKER_COPY) return BLOCKER_COPY[code];
  if (code in GATE_COPY) return GATE_COPY[code];
  const [scope, name, kind] = code.split(":");
  if (scope === "obligation" && name in OBLIGATION_LABEL) return `${OBLIGATION_LABEL[name as Obligation]} belum disetujui di Kepatuhan & Pendapat Ahli.`;
  if (scope === "vendor" && (name === "storage_undeclared" || name === "storage_ambiguous")) {
    const what = KIND_LABEL[kind as StorageKind] ?? "penyimpanan";
    return `${name === "storage_undeclared" ? "Lokasi" : "Lebih dari satu lokasi"} ${what} ${name === "storage_undeclared" ? "belum dinyatakan" : "dinyatakan"} di profil KlinikMu (diurus tim KlinikMu).`;
  }
  if (scope === "obligation") return "Satu bukti kepatuhan klinik belum disetujui di Kepatuhan & Pendapat Ahli.";
  return "Satu prasyarat residensi data belum terpenuhi (diurus tim KlinikMu).";
}

export type ImportWorkspaceData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | {
      kind: "ok";
      ctx: RenderedContext;
      gateBlockers: { code: string; label: string }[];
      batches: BatchSummaryDto[];
      branches: { code: string; name: string }[];
      syntheticOnly: boolean;
    };

export async function loadImportWorkspace(): Promise<ImportWorkspaceData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") {
    return { kind: "forbidden" };
  }
  const c = rc.active.context;
  try {
    const { blockers, batches, branches } = await withTenantContext(await appPool(), c, async (db) => {
      const blockers = await realPatientGateStatus(db);
      const batches = await listImportBatches(db);
      const branches = (await db.query<{ code: string; name: string }>(`select code, name from branches order by code`)).rows;
      return { blockers, batches, branches };
    });
    return {
      kind: "ok",
      ctx: renderedContext(c),
      gateBlockers: blockers.map((code) => ({ code, label: labelForGateBlocker(code) })),
      batches,
      branches,
      syntheticOnly: envOf(process.env.DEPLOY_ENV) !== "production",
    };
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_FORBIDDEN" || e.code === "ERR_TENANT_SUSPENDED")) {
      return { kind: "forbidden" };
    }
    throw e;
  }
}
