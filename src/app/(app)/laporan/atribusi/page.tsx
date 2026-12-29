// Atribusi & Sumber Rujukan page (19 §2.10, UX-38 report, K13; Marketing & Owner).
import { BookOpen } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, ReportTable } from "../../../../components/templates/templates";
import { Figures } from "../../keuangan/figures";
import { day } from "../../keuangan/kewajiban/labels";
import { CHANNEL, SOURCE } from "../../lead/labels";
import { PATIENT_SOURCE } from "../../../../modules/crm/sources/labels";
import type { GrowthCounts } from "../../../../modules/crm/sources/sources";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { definitionHref } from "../../../../modules/reporting/reports/dictionary";
import { loadAtribusiIn, parseAtribusiFilters, todayJakarta, type NamedFunnel } from "./data";
import { ReportFilter } from "../_components/report-filter";
import { BACK } from "../notes";

export const metadata: Metadata = { title: "Atribusi & Sumber Rujukan" };
const TITLE = "Atribusi & Sumber Rujukan";
const ROLES = new Set(["marketing", "owner"]);


function pct(num: number, den: number): string {
  if (den <= 0) return "Belum ada data";
  return `${((num * 100) / den).toFixed(1).replace(".", ",")}%`;
}

// F1-18 / H-10: the shared report table (a focusable table region from a 32em container, one card per group below), fixed columns so the three
// stacked tables line up. Group labels are display names (SOURCE: "Instagram", "Rujukan", …), never raw source codes.
function FunnelTable({ id, title, first, rows, label = (r) => r.label }: { id: string; title: string; first: string; rows: NamedFunnel[]; label?: (r: NamedFunnel) => string }) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 content-start gap-3">
      <h2 id={id} className="m-0 text-base font-semibold text-foreground">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Belum ada data atribusi pada periode ini.</p>
      ) : (
        <ReportTable
          caption={title}
          columns={[{ id: "kelompok", label: first }, { id: "lead", label: "Lead", numeric: true }, { id: "janji", label: "Janji", numeric: true },
            { id: "datang", label: "Datang", numeric: true }, { id: "bayar", label: "Bayar", numeric: true }, { id: "konversi", label: "Konversi", numeric: true }]}
          rows={rows.map((r) => ({ kelompok: label(r), lead: String(r.lead), janji: String(r.booked), datang: String(r.arrived), bayar: String(r.paid), konversi: pct(r.paid, r.lead) }))}
        />
      )}
    </section>
  );
}

const H2 = "m-0 text-base font-semibold text-foreground";
const sub = "m-0 text-sm text-muted-foreground";
const none = "m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground";

// x-b-growth (0377): totals only, no names; advertising cost is not kept here.
function NewPatients({ rows }: { rows: GrowthCounts["new_patients"] }) {
  const all = rows.reduce((n, r) => n + r.patients, 0);
  return (
    <section aria-labelledby="h-baru" className="grid min-w-0 content-start gap-3">
      <h2 id="h-baru" className={H2}>Pasien baru per sumber</h2>
      <p className={sub}>{`${all} pasien datang pertama kali pada periode ini. Sumbernya dari jawaban saat pendaftaran, atau dari lead dan tautan booking.`}</p>
      {rows.length === 0 ? <p className={none}>Belum ada pasien baru pada periode ini.</p> : (
        <ReportTable caption="Pasien baru per sumber" columns={[{ id: "sumber", label: "Sumber" }, { id: "pasien", label: "Pasien baru", numeric: true }, { id: "bagian", label: "Bagian", numeric: true }]}
          rows={rows.map((r) => ({ sumber: r.source ? PATIENT_SOURCE[r.source] : "Belum dicatat", pasien: String(r.patients), bagian: pct(r.patients, all) }))} />
      )}
    </section>
  );
}
function Campaigns({ rows }: { rows: GrowthCounts["campaigns"] }) {
  return (
    <section aria-labelledby="h-kampanye" className="grid min-w-0 content-start gap-3">
      <h2 id="h-kampanye" className={H2}>Per kampanye</h2>
      <p className={sub}>Penjualan dari pasien lead periode ini, sejak lead masuk sampai hari ini, tanpa PPN dan setelah dikurangi refund. Biaya iklan tidak dicatat di sini.</p>
      {rows.length === 0 ? <p className={none}>Belum ada lead pada periode ini.</p> : (
        <ReportTable caption="Hasil per kampanye"
          columns={[{ id: "kampanye", label: "Kampanye" }, { id: "saluran", label: "Saluran" }, { id: "lead", label: "Lead", numeric: true }, { id: "janji", label: "Janji", numeric: true },
            { id: "datang", label: "Datang", numeric: true }, { id: "bayar", label: "Bayar", numeric: true }, { id: "konversi", label: "Konversi", numeric: true }, { id: "penjualan", label: "Penjualan", numeric: true }]}
          rows={rows.map((r) => ({ kampanye: r.name ?? "Tanpa kampanye", saluran: r.channel ? CHANNEL[r.channel] ?? r.channel : "-", lead: String(r.lead), janji: String(r.booked), datang: String(r.arrived),
            bayar: String(r.paid), konversi: pct(r.paid, r.lead), penjualan: `Rp${new Intl.NumberFormat("id-ID").format(r.sales)}` }))} />
      )}
    </section>
  );
}

async function Body({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const ctx = rc.kind === "ok" ? rc.active.context : null;
  if (!ctx || !ROLES.has(ctx.actingRole)) {
    return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "atribusi dan sumber rujukan", page: "/laporan/atribusi" }} />;
  }

  const sp = await searchParams;
  const asked = parseAtribusiFilters(sp);
  // dates that are no period: this month, and the filter says so
  const parsed = !asked.ok && asked.reason === "bad-date" ? parseAtribusiFilters({ cabang: sp.cabang }) : asked;
  if (!parsed.ok) notFound();

  let data;
  try {
    data = await withTenantContext(await appPool(), ctx, (db) => loadAtribusiIn(db, parsed.filters));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") notFound();
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") {
      return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "atribusi dan sumber rujukan", page: "/laporan/atribusi", role: ctx.actingRole }} />;
    }
    throw e;
  }

  return (
    <ListPage
      as="section"
      title={TITLE}
      back={BACK}
      subtitle="Dari mana lead dan pasien datang, dan berapa yang akhirnya membayar."
      state={{ kind: "rows" }}
      secondary={[{ label: "Cara menghitung konversi", icon: <BookOpen aria-hidden="true" />, href: definitionHref("K13") }]}
      toolbar={<ReportFilter path="/laporan/atribusi" from={data.from} to={data.to} max={todayJakarta()} branches={data.branches} branchId={data.branchId} keep={{ dari: data.from, sampai: data.to }}
        note={<span className="hidden print:inline">{`Periode ${data.from === data.to ? day(data.from) : `${day(data.from)} – ${day(data.to)}`}`}</span>} />}
    >
      <Figures
        items={[
          { id: "lead", label: "Lead masuk", value: String(data.totals.lead), note: "Masuk pada periode ini" },
          { id: "janji", label: "Janji dibuat", value: String(data.totals.booked), note: "Dari lead periode ini" },
          { id: "kunjungan", label: "Kunjungan datang", value: String(data.totals.arrived), note: "Dari lead periode ini" },
          {
            id: "konversi",
            label: "Konversi bayar",
            value: pct(data.totals.paid, data.totals.lead),
            note: `${data.totals.paid} bayar dari ${data.totals.lead} lead`,
          },
        ]}
      />

      {data.growth && <Campaigns rows={data.growth.campaigns} />}
      {data.growth && <NewPatients rows={data.growth.new_patients} />}
      {data.referrals && (
        <section aria-labelledby="h-ajak" className="grid min-w-0 content-start gap-3">
          <h2 id="h-ajak" className="m-0 text-base font-semibold text-foreground">Diajak pasien lain</h2>
          <p className="m-0 text-sm text-muted-foreground">Pasien baru yang pengajaknya dicatat pada periode ini, tanpa nama. Tidak ada komisi atau uang dari ajakan.</p>
          <Figures items={[
            { id: "diajak", label: "Pasien baru yang diajak", value: String(data.referrals.brought), note: "Dicatat di pendaftaran atau lead" },
            { id: "diajak-bayar", label: "Sudah datang dan membayar", value: String(data.referrals.paid), note: `Dari ${data.referrals.brought} yang diajak` },
          ]} />
        </section>
      )}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-2">
      <FunnelTable id="h-sumber" title="Lead per sumber" first="Sumber" rows={data.bySource} label={(r) => SOURCE[r.key] ?? r.label} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t3/page:@max-t5/page:grid-cols-2">
        <FunnelTable id="h-cabang" title="Per cabang" first="Cabang" rows={data.byBranch} />
        <FunnelTable id="h-petugas" title="Per petugas" first="Petugas" rows={data.byAssignee} />
      </div>
      </div>
    </ListPage>
  );
}

export default function LaporanAtribusiPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} back={BACK} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
