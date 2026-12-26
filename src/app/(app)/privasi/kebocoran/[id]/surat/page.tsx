// Surat Pemberitahuan Kebocoran (/privasi/kebocoran/[id]/surat; GAPS N03.5): the written notice of one entry of the breach register, to print.
// Opening it writes an audit row (breach_letter_printed, 0228). The evidence of the sent notice is still added in the register.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../../../components/ui/states";
import { readyFacts } from "../../../../../../modules/privacy/contacts/contacts";
import { breachLetterPrinted, overview } from "../../../../../../modules/privacy/privacy";
import { officerFrame } from "../../../calon-pasien/data";
import { paperHead, printedAt } from "../../../head";
import { at } from "../../../labels";
import { BreachLetter } from "./letter";
import { longDay, longTime } from "../../../../../../lib/ready-messages";

export const metadata: Metadata = { title: "Surat Pemberitahuan Kebocoran", robots: { index: false, follow: false } };
const TITLE = "Surat Pemberitahuan Kebocoran";
const BACK = { label: "Kebocoran", href: "/privasi?bagian=kebocoran" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = UUID.test(id) ? await officerFrame(async (db, staffId) => {
    await breachLetterPrinted(db, id);
    return { head: await paperHead(db, staffId), facts: await readyFacts(db), b: (await overview(db)).breaches.find((x) => x.id === id) };
  }) : { kind: "not_found" as const };
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="register kebocoran" roles={["owner", "admin_pusat"]} duty="Pelindungan data" role={d.role} />;
  if (d.kind === "not_found" || !d.v.b) return <><PageTitle title={TITLE} back={BACK} /><EmptyState message="Catatan kebocoran ini tidak ditemukan." /></>;
  const { head, facts, b } = d.v;
  return (
    <>
      <PageTitle title={TITLE} back={BACK} subtitle={`Batas mengirim ${at(b.deadlineAt)} WIB.`} />
      <BreachLetter legal={head.clinic} clinic={facts.clinic} address={head.address} by={head.by} at={printedAt()} today={longDay(new Date())} aware={longTime(b.awareAt)}
        data={b.dataCategories} how={b.description} affected={b.affectedCount === null ? "" : `${b.affectedCount} orang`} officer={facts.officer ?? head.by} contact={facts.contact} />
    </>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={BACK} /><LoadingList rows={4} label="Memuat surat" /></>}><Body params={params} /></Suspense>
    </main>
  );
}
