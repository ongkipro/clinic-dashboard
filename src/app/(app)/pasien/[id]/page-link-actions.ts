"use server";
// Halaman Pasien on the profile (VF-3): make a link with a one-time code, end the link. Link and code come back once, in the answer of the press.
import { endPageLinks, makePageLink } from "../../../../modules/crm/patient-page/links";
import { pageUrl } from "../../../../modules/crm/patient-page/page";
import { type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

export type LinkState = PaperState & { link?: { url: string; code: string; codeUntil: string; expiresAt: string } };
const path = "/pasien/[id]";
const reasons = { merged: "Data pasien ini sudah digabung. Buka profil pasien yang masih dipakai." };

export async function makeLinkAction(p: LinkState, f: FormData): Promise<LinkState> {
  const patient = str(f, "patient");
  if (!UUID.test(patient)) return stay(p, "Pasien tidak ditemukan. Muat ulang halaman.");
  let link: LinkState["link"];
  const s = await runPaper(p, f, "Tautan dan kode sudah dibuat. Berikan sekarang, kode ini tidak bisa dilihat lagi.", { path, reasons }, async (db, key) => {
    const made = await makePageLink(db, key, patient);
    if (made.shown) link = { url: pageUrl(made.path) ?? made.path, code: made.code, codeUntil: made.code_until, expiresAt: made.expires_at };
  });
  if (s.error || link) return { ...s, link: s.error ? undefined : link };
  return { error: "Tautan ini sudah dibuat, tetapi kodenya hanya ditampilkan sekali. Buat tautan baru.", n: s.n }; // the press came twice
}

export async function endLinkAction(p: PaperState, f: FormData): Promise<PaperState> {
  const patient = str(f, "patient");
  if (!UUID.test(patient)) return stay(p, "Pasien tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Tautan sudah diakhiri. Pasien tidak bisa membukanya lagi.", { path, reasons }, (db, key) => endPageLinks(db, key, patient));
}
