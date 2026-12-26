// Target Saya (Saya › Target Saya, 19:229, UX-35 ▸ Target, PR-47; HYG-NAV-1): the acting staff member's own target, attainment and
// scorecard of a period, through target_mine (DEC-100): only the eight own-target roles, only their own row. BC tab 4.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { Card, CardContent, CardHeader } from "../../../../components/ui/card";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type MyTarget, myTarget } from "../../../../modules/commission/targets/targets";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { attainment, figures, PERIOD, periodLabel, rp, shiftPeriod } from "./model";

export const metadata: Metadata = { title: "Target Saya" };
const TITLE = "Target Saya";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const asked = typeof sp.periode === "string" && PERIOD.test(sp.periode) ? sp.periode : null;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "target", page: "/saya/target" }} />;
  let t: MyTarget;
  try {
    t = await withTenantContext(await appPool(), rc.active.context, (db) => myTarget(db, asked));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "target", page: "/saya/target", role: rc.active.context.actingRole }} />;
    if (e instanceof CommandError) return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Periode ini tidak dapat ditampilkan.", clearHref: "/saya/target" }} />;
    throw e;
  }
  const a = attainment(t);
  // Who has no sales target (a doctor, a therapist, the desk) reads their treatments and commission first; "Rp0" says nothing about their work.
  const sells = t.target !== null || Number(t.closing_value_actual) !== 0;
  const commission = Number(t.scorecard.commission_net);
  const treats = t.scorecard.completed_services > 0;
  const rest = figures(t).filter(([k]) => (sells ? k !== "Nilai closing" : !["Nilai closing", "Target", "Komisi bersih", ...(treats ? ["Tindakan sebagai pelaksana"] : []), ...(t.plans_actual === 0 ? ["Rencana"] : [])].includes(k)));
  // Same words as Komisi Saya for a monthly period.
  const unit = t.period.includes("Q") ? "Triwulan" : "Bulan";
  const chips = [
    { label: `${unit} lalu`, href: `/saya/target?periode=${shiftPeriod(t.period, -1)}`, active: false },
    { label: `${unit} ini`, href: "/saya/target", active: asked === null },
    ...(asked ? [{ label: `${unit} berikutnya`, href: `/saya/target?periode=${shiftPeriod(t.period, 1)}`, active: false }] : []),
  ];
  return (
    <ListPage as="section" title={TITLE} subtitle={sells ? "Target penjualan dan hasil kerja Anda per periode." : "Hasil kerja Anda per periode."} filters={chips} state={{ kind: "rows" }}>
      <div className="@container min-w-0">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t2/page:grid-cols-2">
          <Card role="region" aria-labelledby="target-periode">
            {!sells ? (
              <CardContent className="grid min-w-0 gap-3">
                <h2 id="target-periode" className="m-0 text-sm font-normal text-muted-foreground">
                  <span className="font-medium text-foreground">{treats ? "Tindakan yang Anda kerjakan" : "Komisi bersih Anda"}</span>{` · ${periodLabel(t.period)}`}
                </h2>
                <p className="m-0 text-2xl font-bold leading-8 tracking-tight tabular-nums [overflow-wrap:anywhere]">{treats ? `${t.scorecard.completed_services} tindakan` : commission > 0 ? rp(commission) : "Belum ada hasil"}</p>
                {treats && <p className="m-0 text-sm font-medium">{`Komisi bersih ${rp(commission)}`}</p>}
                <p className={muted}>{treats || commission > 0 ? "Angka ini bertambah setelah tindakan selesai." : "Tindakan dan komisi Anda pada periode ini tampil di sini."} <Link href="/saya/komisi" className="font-medium text-primary underline-offset-2 hover:underline">Buka Komisi Saya</Link></p>
              </CardContent>
            ) : <CardContent className="grid min-w-0 gap-3">
              <h2 id="target-periode" className="m-0 text-sm font-normal text-muted-foreground">
                <span className="font-medium text-foreground">Nilai closing Anda</span>{` · ${periodLabel(t.period)}`}
              </h2>
              <p className="m-0 text-2xl font-bold leading-8 tracking-tight tabular-nums [overflow-wrap:anywhere]">{figures(t)[0][1]}</p>
              {a.pct !== null && (
                <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(100, a.pct))} aria-label="Pencapaian target"
                  className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, a.pct))}%` }} />
                </div>
              )}
              <p className="m-0 text-sm font-medium">{a.text}</p>
              <p className={muted}>Dihitung dari pembayaran penjualan yang Anda tutup, tanpa PPN, dikurangi refund pada periode ini.</p>
            </CardContent>}
          </Card>
          <Card role="region" aria-labelledby="target-rincian" className="gap-0 py-0">
            <CardHeader className="border-b py-4 [.border-b]:pb-4"><h2 id="target-rincian" className="m-0 text-base font-semibold">Rincian</h2></CardHeader>
            <dl className="m-0 grid min-w-0 divide-y divide-border">
              {/* A state sentence is not a number: two words here, the reason in the note below (Staf › Target keeps the sentence). */}
              {rest.map(([k, v]) => [k, k === "Utilisasi jam kerja" && t.scorecard.utilization_bps === null ? "Belum ada" : v]).map(([k, v]) => (
                <div key={k} className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-3 px-(--card-spacing) py-2 text-sm">
                  <dt className="text-muted-foreground">{k}</dt><dd className="m-0 ml-auto text-right font-medium tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
      </div>
      <p className={muted}>
        {rest.some(([k]) => k === "Rencana") ? "Rencana terpilih penuh: rencana perawatan yang diambil pasien seluruhnya. " : ""}
        {t.scorecard.utilization_bps === null ? "Utilisasi belum dihitung karena belum ada jadwal kerja pada periode ini." : ""}
      </p>
    </ListPage>
  );
}

export default function TargetSayaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} label="Memuat target" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
