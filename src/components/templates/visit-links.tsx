// The other pages of the visit that is open, for the head of a visit page (PageTitle `secondary`): a doctor goes from the examination to the
// room and back, and everybody to the patient's profile, without looking the patient up again. Each link only where the role has the page.
import { BedDouble, ClipboardList, UserRound } from "lucide-react";
import { mayOpen } from "../../lib/may-open";
import type { HeaderLink } from "./header-menu";

export function visitLinks(role: string, visit: string, patient: string, here: "pemeriksaan" | "ruang" | "pendampingan" | "permintaan"): HeaderLink[] {
  const steps: HeaderLink[] = [
    { label: "Lembar Pemeriksaan", href: `/pemeriksaan/${visit}`, icon: <ClipboardList aria-hidden="true" /> },
    { label: "Ruang Tindakan", href: `/ruang/${visit}`, icon: <BedDouble aria-hidden="true" /> },
  ];
  return [...steps.filter((l) => !l.href.startsWith(`/${here}/`)), { label: "Profil Pasien", href: `/pasien/${patient}`, icon: <UserRound aria-hidden="true" /> }]
    .filter((l) => mayOpen(role, l.href));
}
