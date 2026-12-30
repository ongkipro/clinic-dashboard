// Serahkan Semua (/apotek/serahkan/[id]/semua): hand over every ready medicine of one patient in one transaction,
// with checks per medicine and receiver entered once. Items that still wait are listed below with their reason.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../../../components/ui/announcer";
import { buttonVariants } from "../../../../../../components/ui/button";
import { LoadingList } from "../../../../../../components/ui/states";
import { activeZone } from "../../../../active-zone";
import { todayAt } from "../../../../branch-time";
import { CurrentMedicines, MedicinesLoading } from "../../../../pemeriksaan/current-medicines";
import { CLINICAL_CARD, Section } from "../../../../pemeriksaan/section";
import { NoBranch } from "../../../../ruang/no-branch";
import { amount } from "../../../../ruang/sisa/labels";
import { AllergyClash, AllergyPanel } from "../../../allergy";
import { loadTogether } from "../../../data";
import { openedText } from "../../../label-text";
import { batchText, date, STORE_LABEL } from "../../../labels";
import { endsBeforeUsed, endsBeforeUsedText } from "../../../together";
import { HandOverAllForm, type TogetherFormItem } from "../../../together-form";

const TITLE = "Serahkan Semua";
export const metadata: Metadata = { title: TITLE };

const card = `${CLINICAL_CARD} gap-2`;

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await loadTogether(id);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "apotek", page: "/apotek/serahkan", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  const today = todayAt(await activeZone());

  const items: TogetherFormItem[] = r.ready.map(({ d, storage, opened }) => ({
    id: d.id,
    title: `${d.item.name} · ${amount(Number(d.quantity), d.item.unit)}`,
    signa: d.prescription?.signa ?? null,
    externalUse: d.external_use,
    batches: d.suggestion?.length ? `Batch disarankan (kedaluwarsa terdekat): ${batchText(d.suggestion, d.item.unit)}` : null,
    early: endsBeforeUsed(d, today) ? endsBeforeUsedText(d.supply_days) : null,
    compounding: d.compounding ? `Pakai sebelum ${date(d.compounding.use_by)}. ${STORE_LABEL[d.compounding.storage]}.` : null,
    opened: !d.compounding && opened ? `${openedText(opened)}. Sampaikan ke pasien.` : null,
    storage: !d.compounding && storage && storage !== "ruang" ? `Simpan: ${STORE_LABEL[storage]}.` : null,
    clash: <AllergyClash cautions={r.first.cautions} item={d.item.name} />,
    needed: d.checks_needed,
  }));
  // The label page of an item that still waits: the page of one that was just handed over answers no labels any more.
  const needsLabel = r.rest.find((x) => x.reason.startsWith("Etiket "))?.d.id;

  return (
    <Announcer>
      <PageTitle avatar title={r.first.patient.name} subtitle={TITLE} back={{ label: "Rincian Penyerahan", href: `/apotek/serahkan/${id}` }} />
      <Announcement />
      <AllergyPanel item="" cautions={r.first.cautions} open={r.ready.length > 0 || r.rest.length > 0} history={r.first.allergy_history} />
      {r.hasVisit && <Suspense fallback={<MedicinesLoading />}><CurrentMedicines visit={r.first.patient.visit_id} patient={r.first.patient.patient_id} /></Suspense>}
      {items.length > 0 ? (
        <section aria-label="Penyerahan" className={card}>
          <HandOverAllForm ctx={r.ctx} items={items} parcel={r.parcel} />
        </section>
      ) : (
        <p role="status" className="m-0 text-sm text-muted-foreground">Tidak ada lagi yang siap diserahkan untuk pasien ini.</p>
      )}
      {r.rest.length > 0 && (
        <Section id="belum-ikut" title="Belum bisa ikut">
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {r.rest.map((x) => (
              <li key={x.d.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                  {`${x.d.item.name} · ${amount(Number(x.d.quantity), x.d.item.unit)}`}
                  <span className="block text-xs text-muted-foreground">{x.reason}</span>
                </span>
                <Link href={`/apotek/serahkan/${x.d.id}`} prefetch={false} aria-label={`Buka ${x.d.item.name}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>
                  Buka
                </Link>
              </li>
            ))}
          </ul>
          {needsLabel && (
            <Link href={`/apotek/serahkan/${needsLabel}/etiket`} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}>
              Cetak Semua Etiket
            </Link>
          )}
        </Section>
      )}
    </Announcer>
  );
}

export default function SerahkanSemuaPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Serahkan", href: "/apotek/serahkan" }} /><LoadingList rows={4} /></>}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
