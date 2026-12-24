// Shared presentation of the appointment pages (PLAN ranks 17 and 18). Server components.
import { cn } from "cn";
import { MessageCircle, Phone, UserRound } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "../../../components/ui/button";
import type { Contact } from "./janji";

export const tint = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";
// Hubungi: opens the conversation, the phone or the patient's page. It never sends anything itself. `quiet`: in a row whose next step is
// another button; the row then shows only the way ("Telepon"), so both buttons fit beside each other on a phone.
export function ContactLinks({ contact, patientId, name, quiet = false }: { contact: Contact; patientId: string; name: string; quiet?: boolean }) {
  const of = <span className="sr-only">{` ${name}`}</span>;
  const link = cn(buttonVariants({ variant: quiet ? "ghost" : "outline", size: "sm" }), "no-underline");
  const by = (way: string) => quiet ? <span><span className="sr-only">Hubungi lewat </span>{`${way[0].toUpperCase()}${way.slice(1)}`}{of}</span> : <>{`Hubungi lewat ${way}`}{of}</>;
  return (
    <>
      {contact.conversation && <Link href={`/pesan/${contact.conversation}`} className={link}><MessageCircle aria-hidden="true" />{by("WhatsApp")}</Link>}
      {contact.phone && <a href={`tel:${contact.phone}`} className={link}><Phone aria-hidden="true" />{by("telepon")}</a>}
      {!contact.conversation && !contact.phone && contact.masked && <span className="text-sm text-muted-foreground">Nomor pasien disamarkan. Minta front office cabang menghubungi.</span>}
      {!contact.conversation && !contact.phone && !contact.masked && <Link href={`/pasien/${patientId}`} className={link}><UserRound aria-hidden="true" />{by("profil pasien")}</Link>}
    </>
  );
}
