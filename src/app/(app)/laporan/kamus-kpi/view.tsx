// Laporan › Kamus KPI (UX-59, PR-95, 19 §2.13): K1–K27 with definition, branch attribution, source records, version, draft / estimate
// markers, the setting that versions a definition, and the reports that use each KPI. Read only; every dashboard role (nav row
// "kamus-kpi"). Each entry has the anchor `#k<n>` the report definition links open (Scenario PR-95). Server component; no page.tsx
// yet (T-116 wiring adds it with its isolation-surface entry). Filter by report via `?laporan=<id>`; `#k21` jumps to churn.
import Link from "next/link";
import { Fragment } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { Disclosure } from "../../../../components/ui/disclosure";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { mayOpen } from "../../../../lib/may-open";
import { BACK } from "../notes";
import { anchor, DICTIONARY, DICTIONARY_ROUTE, type KpiEntry, REPORTS, type ReportId, reportsOf } from "../../../../modules/reporting/reports/dictionary";

export type KamusState = { kind: "loading" } | { kind: "permission" } | { kind: "ok"; role: string; report?: ReportId; q?: string };
export const parseReport = (v: unknown): ReportId | undefined => (typeof v === "string" && Object.hasOwn(REPORTS, v) ? (v as ReportId) : undefined);
export const MARKER_LABEL = { draf: "Definisi sementara", estimasi: "Estimasi" } as const;
// The draft notes in the dictionary carry the open question for the decision makers ("(perlu keputusan)", "(menunggu persetujuan owner)");
// staff read one neutral line instead (V3 P2). The full note stays in the dictionary (src/modules/reporting/reports/dictionary.ts).
const DRAFT_NOTE = "Dapat berubah setelah disetujui.";

const matches = (k: KpiEntry, q: string) => [k.id, k.label, k.definition].some((x) => x.toLowerCase().includes(q.toLowerCase()));

// One entry: its name, opened on demand (the 27 definitions at once were ten screens long on a phone).
const since = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
function Entry({ k, open, role }: { k: KpiEntry; open: boolean; role: string }) {
  const used = reportsOf(k.id);
  const facts: [string, React.ReactNode][] = [
    ["Cara menghitung", k.definition],
    ["Dihitung di", k.attribution],
    ["Sumber data", k.sources],
    ...(k.versionedBy ? [["Ikut pengaturan", "Kunjungan kedua dan pasien tidak kembali. Bila batas harinya diubah, cara menghitung angka ini ikut berubah."] as [string, string]] : []),
    ...(used.length > 0 ? [["Dipakai di", (
      <span key="used" className="flex flex-wrap gap-x-3">
        {used.map((r) => (mayOpen(role, REPORTS[r].href)
          ? <Link key={r} href={REPORTS[r].href} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary no-underline hover:underline">{REPORTS[r].title}</Link>
          : <span key={r} className="inline-flex min-h-[var(--target)] items-center">{REPORTS[r].title}</span>
        ))}
      </span>
    )] as [string, React.ReactNode]] : []),
    ["Kode", `${k.id} · Versi ${k.version}${k.since ? `, berlaku sejak ${since(k.since)}` : ""}`],
  ];
  return (
    <article id={anchor(k.id)} aria-label={k.label} data-kpi={k.id} className="min-w-0 scroll-mt-20 px-4 py-1">
      <Disclosure summary={<h2 className="m-0 inline text-sm font-medium">{k.label}</h2>} tone="heading" open={open}>
        <div className="@container grid min-w-0 gap-3 pb-3 pl-[1.375rem] text-sm">
          {k.markers.length > 0 && (
            <ul aria-label={`Catatan ${k.label}`} className="m-0 grid list-none gap-2 p-0">
              {k.markers.map((m) => (
                <li key={m.kind + m.note} className="grid justify-items-start gap-1">
                  <StatusBadge tone={m.kind === "draf" ? "warning" : "neutral"}>{MARKER_LABEL[m.kind]}</StatusBadge>
                  <span className="text-muted-foreground">{m.kind === "draf" ? DRAFT_NOTE : m.note}</span>
                </li>
              ))}
            </ul>
          )}
          <dl className="m-0 grid min-w-0 items-baseline gap-x-4 gap-y-1 @min-[30em]:grid-cols-[10rem_minmax(0,1fr)] @min-[30em]:gap-y-2">
            {facts.map(([label, value]) => (
              <Fragment key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="m-0 max-w-[70ch] [overflow-wrap:anywhere]">{value}</dd>
              </Fragment>
            ))}
          </dl>
        </div>
      </Disclosure>
    </article>
  );
}

const TITLE = "Kamus KPI";
export function KamusKpiView({ state }: { state: KamusState }) {
  if (state.kind === "loading") return <ListPage title={TITLE} back={BACK} state={{ kind: "loading" }} />;
  if (state.kind === "permission") return <ListPage title={TITLE} state={{ kind: "permission", object: TITLE, page: DICTIONARY_ROUTE }} />;
  const { report, q, role } = state;
  const shown = DICTIONARY.filter((k) => (!report || REPORTS[report].kpis.includes(k.id)) && (!q || matches(k, q)));
  const href = (r?: ReportId) => {
    const p = new URLSearchParams({ ...(r ? { laporan: r } : {}), ...(q ? { cari: q } : {}) });
    return p.size > 0 ? `${DICTIONARY_ROUTE}?${p}` : DICTIONARY_ROUTE;
  };
  return (
    <ListPage
      title={TITLE}
      back={BACK}
      subtitle="Arti setiap angka di Ringkasan dan Laporan."
      search={{ name: "cari", label: "Cari angka", value: q, action: DICTIONARY_ROUTE, keep: report ? { laporan: report } : undefined }}
      sortLabel="Filter laporan"
      sort={[undefined, ...(Object.keys(REPORTS) as ReportId[])].map((r) => ({ label: r ? REPORTS[r].title.replace(/^Laporan /, "") : "Semua", href: href(r), active: report === r }))}
      state={shown.length > 0 ? { kind: "rows" } : { kind: "filtered-empty", message: `Tidak ada angka yang cocok dengan "${q}".`, clearHref: DICTIONARY_ROUTE }}
    >
      <p className="m-0 text-xs tabular-nums text-muted-foreground">{shown.length === DICTIONARY.length ? `${shown.length} angka` : `Menampilkan ${shown.length} dari ${DICTIONARY.length} angka`}</p>
      {/* two columns from t3; each entry draws its own hairline, the first ones under the edge of the box */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] overflow-hidden rounded-[var(--radius-group)] border border-border bg-card *:-mt-px *:border-t *:border-border @t3/page:grid-cols-2 @t3/page:[&>:nth-child(even)]:border-l @t3/page:[&>:only-child]:col-span-full">
        {/* a single match is what was looked for: show it open */}
        {shown.map((k) => <Entry key={k.id} k={k} role={role} open={shown.length === 1} />)}
      </div>
      <p className="m-0 max-w-[80ch] text-xs leading-relaxed text-muted-foreground">Uang dalam rupiah bulat; periode mengikuti hari setempat tiap cabang; rupiah dan jumlah untuk semua cabang adalah penjumlahan tiap cabang.</p>
    </ListPage>
  );
}
