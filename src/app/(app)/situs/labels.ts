// Situs Klinik copy and the two readings the pages share: how far a treatment's text is, and what still keeps the site offline.
// Both inform only; publishPublicSite checks everything again (DEC-128).
import type { StatusTone } from "../../../components/ui/status-badge";
import type { AdminServiceWebRow, SiteAdminView } from "../../../modules/public-site";

export type TextState = "belum" | "draf" | "menunggu" | "ditinjau";
export const TEXT_STATE: Record<TextState, { tone: StatusTone; label: string }> = {
  belum: { tone: "neutral", label: "Belum diisi" },
  draf: { tone: "neutral", label: "Belum ditandai tampil" },
  menunggu: { tone: "warning", label: "Menunggu tinjauan klinis" },
  ditinjau: { tone: "success", label: "Sudah ditinjau" },
};

// Reviewed means this very text and this catalogue version were approved; any later change waits for a new review. Only a text that is meant for the site asks for
// one, so "menunggu" is exactly what the homes of owner and facility head count (site_texts_waiting, 0578).
export function textState(s: AdminServiceWebRow): TextState {
  const wf = s.webField;
  if (!wf) return "belum";
  return wf.clinicalReviewCurrent && wf.clinicalReviewedVersion === s.activeVersion && wf.clinicalReviewedArtifactSha === wf.currentArtifactSha
    ? "ditinjau" : wf.published ? "menunggu" : "draf";
}

// Published once, but patients get "not found": the public reader (public_site_by_slug, 0139) also asks for a branch in its publish window and
// for the very activation the site was published under. "renewed": there is a newer one, so publishing again brings the site back.
export function offline(view: Pick<SiteAdminView, "site" | "counselGateOpen" | "currentCounselApprovalId" | "branches">): "blocked" | "renewed" | null {
  if (view.site?.state !== "published") return null;
  if (!view.counselGateOpen || !view.branches.some((b) => b.inPublishWindow)) return "blocked";
  return view.currentCounselApprovalId === view.site.counselApprovalId ? null : "renewed";
}

export type Blocker = { text: string; href?: string; link?: string; who?: string };

// A link only for a role that can do it on the page behind it; everyone else reads who can.
export function blockers(view: Pick<SiteAdminView, "site" | "counselGateOpen" | "branches">, role: string): Blocker[] {
  const manages = role === "owner" || role === "admin_pusat";
  return [
    ...(!view.site ? [{ text: "Identitas situs belum disimpan.", ...(role === "facility_head" ? { who: "Diisi oleh Marketing, Admin Pusat, atau Owner." } : { href: "/situs", link: "Isi Identitas" }) }] : []),
    ...(!view.counselGateOpen ? [{ text: "Isi situs belum diaktifkan, atau masa berlakunya sudah habis. Owner membaca dan mengaktifkannya dengan nama dan tanggal.", ...(role === "owner" ? { href: "/kepatuhan/public_site_counsel", link: "Baca dan Aktifkan" } : { who: "Diaktifkan oleh Owner di Kepatuhan." }) }] : []),
    ...(!view.branches.some((b) => b.inPublishWindow) ? [{ text: "Tidak ada cabang yang sedang dalam masa tayang di situs.", ...(manages ? { href: "/pengaturan/cabang", link: "Atur di Data Cabang" } : { who: "Diatur oleh Owner atau Admin Pusat di Data Cabang." }) }] : []),
  ];
}
