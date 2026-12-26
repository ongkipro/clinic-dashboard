// Tanyakan (MF-4): one question about the own commission, on a treatment, a counted line or something that stands in neither list. Finance or the manager answers.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormColumns, FormGuide, FormSection } from "../../../../../components/templates/form-page";
import { ListPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { UUID } from "../../../../../lib/form";
import { myCommission, myTreatments } from "../../../../../modules/commission/commission";
import { renderedContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { day, month, rp, TYPE } from "../../../komisi/labels";
import { moment } from "../../../ruang/record-text";
import { why } from "../stand";
import { AskForm } from "./form";

export const metadata: Metadata = { title: "Tanyakan Komisi" };
const TITLE = "Tanyakan Komisi";
const PATH = "/saya/komisi/tanya";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "komisi", page: PATH }} />;
  const sp = await searchParams;
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(s("bulan")) ? s("bulan") : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
  const back = { label: "Komisi Saya", href: `/saya/komisi?bulan=${m}` };
  const [execution, line] = [s("tindakan"), s("baris")];
  const d = await withTenantContext(await appPool(), rc.active.context, async (db) => ({
    t: UUID.test(execution) ? (await myTreatments(db, m)).treatments.find((x) => x.id === execution) : undefined,
    r: UUID.test(line) ? (await myCommission(db, m)).rows.find((x) => x.id === line && x.kind === "entitlement") : undefined,
  })).catch((e: unknown) => {
    if (e instanceof CommandError) return null;
    throw e;
  });
  if (!d) return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "komisi", page: PATH, role: rc.active.context.actingRole }} />;
  if ((execution && !d.t) || (line && !d.r)) return <ListPage as="section" title={TITLE} back={back} state={{ kind: "filtered-empty", message: "Baris ini tidak ada di komisi Anda bulan itu.", clearHref: back.href }} />;
  const reason = d.t && why(d.t);
  const about = d.t ? [d.t.name, moment(d.t.at, d.t.timezone), d.t.branch] : d.r ? [d.r.item ?? "Item", d.r.invoice && `Tagihan ${d.r.invoice}`, day(d.r.at), TYPE[d.r.type]] : [`Komisi ${month(m)}`];
  return (
    <ListPage as="section" title={TITLE} back={back} subtitle="Pertanyaan Anda dan jawabannya hanya terlihat oleh Anda dan yang mengurus komisi." state={{ kind: "rows" }}>
      <FormColumns side={<FormGuide title="Setelah dikirim" items={["Keuangan atau manajer cabang yang menjawab.", "Jawabannya tampil di Komisi Saya.", "Pertanyaan tidak menahan pembayaran komisi Anda."]} />}>
      <FormSection stacked title={about.filter(Boolean).join(" · ")}>
        <div className="grid min-w-0 gap-0.5 empty:hidden">
          {reason && <p className="m-0 text-sm text-muted-foreground">{`${reason[0]}. ${reason[1]}`}</p>}
          {d.r && <p className="m-0 text-sm text-muted-foreground">{`Komisi tercatat ${rp(Number(d.r.amount))}`}</p>}
        </div>
        <AskForm ctx={renderedContext(rc.active.context)} month={m} execution={d.t?.id} line={d.r?.id} back={back.href} />
      </FormSection>
      </FormColumns>
    </ListPage>
  );
}

export default function TanyaPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={3} />}><Body {...props} /></Suspense></main>;
}
