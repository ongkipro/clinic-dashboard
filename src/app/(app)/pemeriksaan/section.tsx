// The cards of a clinical record (Lembar Pemeriksaan, Pendampingan, Ruang Tindakan, Persetujuan Tindakan, Serahkan): one white card per part, its title
// inside (Volum's card head).
import { cn } from "cn";
import Link from "next/link";
import { AllergyBox } from "../../../components/patients/allergy-box";
import { noAllergySaid } from "./labels";

export const CLINICAL_CARD = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] @t4/page:p-[24px]";
// The box beside the allergies (allergy-box.tsx); its text starts at the same line as that of the cards.
export const CLINICAL_CALM = "rounded-[var(--radius-group)] border border-border bg-card p-[16px] @t4/page:px-[24px]";
// The allergies and the medicines in use beside each other from t3; one of them alone takes the row.
export const ALERT_PAIR = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t3/page:grid-cols-2 [&>:only-child]:col-span-full";
// larger than any other badge of the page, white on the red box
export const RED_BADGE = "max-w-full items-start whitespace-normal text-left border-destructive/40 bg-card text-sm leading-5 font-semibold [overflow-wrap:anywhere]";
// A part inside such a card; right under the card's title it needs no line.
export const PART = "grid min-w-0 gap-3 border-t border-border pt-4 [div:first-child+&]:border-t-0 [div:first-child+&]:pt-0";

// In a small clinic the doctor is often the Penanggung Jawab Klinik too, and signs in as that: the examination starts only in the role of Dokter.
export const AsDoctor = () => (
  <p role="note" className="m-0 text-sm">Anda juga Dokter di klinik ini. <Link href="/saya/peran" className="inline-flex min-h-[var(--target)] items-center text-primary no-underline hover:underline">Ganti peran ke Dokter</Link> untuk memeriksa.</p>
);

export function Section({ id, title, description, action, as: Root = "section", heading: H = "h2", className, children }: {
  id: string; title: string; description?: React.ReactNode; action?: React.ReactNode; as?: "section" | "aside"; heading?: "h2" | "h3"; className?: string; children?: React.ReactNode;
}) {
  return (
    <Root aria-labelledby={id} className={cn(CLINICAL_CARD, className)}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-[1_1_12rem] gap-1">
          <H id={id} className="m-0 text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{title}</H>
          {description && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </Root>
  );
}

// The allergies of a patient beside the identity check (Ruang Tindakan, Persetujuan Tindakan), in the one box of all pages (allergy-box.tsx): amber when the list
// could not be read (`unread`; it never reads as "none"). `after`: what can be done about them (Catat Alergi). `none`: what an empty list means (AllergyAnswer).
export const provenance = (p: string) => (p === "clinician_verified" ? "diverifikasi" : p === "imported" ? "dari sistem lama, belum dipastikan" : "belum diverifikasi");
export function CautionBox({ cautions, unread, none, after, children }: { cautions: { factId: string; value: string; provenance: string }[] | null; unread: string; none?: React.ReactNode; after?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <AllergyBox items={cautions?.map((c) => ({ id: c.factId, value: c.value, note: provenance(c.provenance) })) ?? null} unread={unread} none={none ?? noAllergySaid(undefined)} before={children}>{after}</AllergyBox>
  );
}

// The doctor's own STR or SIP does not count at this branch. It warns and holds nothing; the room does refuse to start with this name.
export const UnlicensedNote = () => (
  <p className="m-0 rounded-[var(--radius-group)] border border-warning/40 bg-warning-soft px-4 py-3 text-sm [overflow-wrap:anywhere]">
    STR atau SIP Anda di cabang ini belum terverifikasi atau sudah habis. Minta Penanggung Jawab Klinik memeriksanya sebelum Anda memeriksa pasien.
  </p>
);
