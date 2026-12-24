// Persetujuan Tindakan labels (UX-39, 19:89, PR-11; T-054): shared by the pages, the actions and the forms.
import { ROLE_LABEL } from "../../../components/shell/nav";

export const CONSENT_STATE: Record<string, { tone: "neutral" | "warning" | "success" | "danger"; label: string }> = {
  none: { tone: "warning", label: "Belum ada persetujuan" },
  active: { tone: "success", label: "Disetujui" },
  outdated: { tone: "danger", label: "Perlu persetujuan ulang" },
  refused: { tone: "neutral", label: "Ditolak pasien" }, // every item of the plan (0248)
};
export const HISTORY_STATE: Record<string, string> = { active: "Berlaku", superseded: "Digantikan", withdrawn: "Ditarik", refused: "Menolak" };
// A signed version on its own (the document, the lists): a refusal that ended is not a consent that was withdrawn.
export function documentState(k: { state: string; refusal: boolean }): { tone: "neutral" | "success"; label: string } {
  if (k.refusal) return { tone: "neutral", label: k.state === "refused" ? "Menolak" : "Penolakan berakhir" };
  return { tone: k.state === "active" ? "success" : "neutral", label: HISTORY_STATE[k.state] ?? k.state };
}
// Whether a plan still needs the patient's signature: signed for, or refused as a whole, needs none.
export const needsConsent = (state: string): boolean => state !== "active" && state !== "refused";
// Signed for what is not refused. Who refuses everything agreed to nothing, so the filter "Disetujui" leaves them out.
export const isAgreed = (states: readonly string[]): boolean => !states.some(needsConsent) && states.includes("active");
export const SIGNER_LABEL: Record<string, string> = { patient: "Pasien", guardian: "Wali" };
export const RELATION_LABEL: Record<string, string> = { ayah: "Ayah", ibu: "Ibu", wali: "Wali", lainnya: "Lainnya" };
// One role vocabulary for the app (nav.ts is canonical, D-36).
export const roleLabel = (role: string) => (ROLE_LABEL as Record<string, string>)[role] ?? role;
export const UNIT_LABEL: Record<string, string> = { unit: "unit", ml: "ml", mg: "mg", cm2: "cm²" };
export function formatDose(micro: number): string {
  const int = Math.floor(micro / 1_000_000);
  const frac = String(micro % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return frac ? `${int},${frac}` : String(int);
}
