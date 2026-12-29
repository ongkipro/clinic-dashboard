// The outside of a patient's own pages: the frame of the clinic's site (BA-04) without its menu, branches, Buat Janji or measuring. Without a published
// site the page stands on its own ground as before. Only what the clinic publishes itself, and the branch the link already names.
import { MapPin, MessageCircle, Phone } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { ClinicLine } from "../../../components/clinic-line";
import { phoneLink, waNumber } from "../../../modules/public-site/booking/model";
import { LEGAL_TITLE } from "../../../modules/public-site/pages";
import type { PatientSite } from "../../../modules/public-site/patient-head";
import { SiteFrame } from "../../../site-designs/_parts/frame";
import { SiteRoot } from "../../../site-designs/_root";
import "../../../styles/site.css";
import { readableAccent } from "../../../styles/tokens";

// The share of the width leaves room for whole words on a phone with 200 % text; at normal size it hardly binds.
const ground = "bg-[var(--bg-grouped)] px-[min(1rem,4.5vw)] pb-10 text-[var(--label)] min-[700px]:px-5";
export const shell = `min-h-dvh pt-[max(env(safe-area-inset-top),32px)] ${ground}`;
export const panel = "mx-auto grid w-full max-w-[640px] grid-cols-[minmax(0,1fr)] gap-6 [overflow-wrap:anywhere]";

type Head = { clinic_name: string; branch_name: string; accent: string | null };
const framed = (site: PatientSite | null): site is PatientSite & { origin: string } => Boolean(site?.origin);

export function PatientFrame({ site, head, children }: { site: PatientSite | null; head: Head; children: ReactNode }) {
  const own = head.accent && /^#[0-9A-Fa-f]{6}$/.test(head.accent) ? readableAccent(head.accent).accent : null;
  if (!framed(site)) return <main className={shell} style={own ? ({ "--tint": own } as CSSProperties) : undefined} data-patient="">{children}</main>;
  const info = {
    brand: head.clinic_name, line: site.line, city: null, logo: site.logo, mood: site.mood, home: `${site.origin}/`, menu: [], branches: [], book: null, whatsapp: null,
    legal: Object.entries(LEGAL_TITLE).map(([kind, label]) => ({ href: `${site.origin}/${kind}`, label })),
  };
  return (
    <SiteRoot mood={site.mood} accent={own ?? site.accent} bar={false}>
      <SiteFrame site={info}><div className={`min-h-[70dvh] pt-8 ${ground}`} data-patient="">{children}</div></SiteFrame>
    </SiteRoot>
  );
}

/** Clinic and branch above the title; in the frame the clinic's name and logo stand in the header already. */
export function PatientHead({ site, head }: { site: PatientSite | null; head: Head }) {
  return framed(site) ? <p className="m-0 text-[1.0625rem] text-[var(--label-2)]">{head.branch_name}</p> : <ClinicLine name={head.clinic_name} branch={head.branch_name} logo={site?.logo ?? null} />;
}

const line = "inline-flex min-h-[var(--target)] items-center gap-2 justify-self-start text-tint-ink underline-offset-4 hover:underline";
/** The way to the clinic: WhatsApp, else the telephone and the address its site shows for this branch (BA-02). */
export function ClinicContact({ site, contact, branch, ask, words }: { site: PatientSite | null; contact: string | null; branch: string; ask: string; words: string }) {
  const wa = waNumber(contact);
  if (wa) return <a href={`https://wa.me/${wa}`} rel="noopener noreferrer" target="_blank" className={line}><MessageCircle aria-hidden className="size-4 shrink-0" />{words}</a>;
  const phone = phoneLink(contact), address = site?.branches?.find((b) => b.name === branch)?.address;
  return (
    <div className="grid gap-1 text-[0.94rem] text-[var(--label-2)]">
      <p className="m-0">{phone || address ? `${ask} Hubungi klinik:` : `${ask} Hubungi klinik langsung.`}</p>
      {phone && <a href={phone.href} className={`${line} text-[1rem]`}><Phone aria-hidden className="size-4 shrink-0" />{phone.label}</a>}
      {address && <p className="m-0 flex items-start gap-2 text-[1rem] text-[var(--label)]"><MapPin aria-hidden className="mt-1 size-4 shrink-0" />{address}</p>}
    </div>
  );
}

/** What a link that no longer opens may offer (BA-08): the clinic's public contacts, the same for every patient. Never the branch of the link: whoever
    holds an old link would learn where the patient went. */
export function deadLinkAction(site: PatientSite | null): { href: string; label: string } | undefined {
  if (!site) return undefined;
  const only = site.branches?.length === 1 ? site.branches[0].whatsapp : null;
  const wa = waNumber(only), phone = phoneLink(only);
  if (wa) return { href: `https://wa.me/${wa}`, label: "Hubungi lewat WhatsApp" };
  if (phone) return phone;
  if (!site.origin) return undefined;
  return site.branches ? { href: `${site.origin}/cabang`, label: "Lihat Kontak Klinik" } : { href: `${site.origin}/`, label: "Buka Situs Klinik" };
}
