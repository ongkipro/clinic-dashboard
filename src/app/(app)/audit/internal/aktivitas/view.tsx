// Audit Internal (rulebook 46; UX-53): the figures of the month, then the money and stock actions worth a look, largest first, with who asked and who approved;
// the second view adds them up per person over 30 days, the small cash differences included. Read only: no score and nothing is blocked. No
// patient is named. The owner may look at one kind; the auditor always gets every kind and, of the written reasons, only that of a discount.
import { ListTree } from "lucide-react";
import { type DataColumn, UntilTier } from "../../../../../components/templates/data-table";
import { FormSection } from "../../../../../components/templates/form-page";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../../components/templates/list-toolbar";
import { ItemCell, PersonCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../components/templates/templates";
import { FormDateRangePicker } from "../../../../../components/ui/form-date-range";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { BranchSelect } from "../../../../../components/shell/branch-select";
import { FormSelect } from "../../../../../components/ui/form-select";
import { aboveUsual, UNUSUAL_KINDS, UNUSUAL_LIMIT, type UnusualPerson, type UnusualRow, type UnusualTotal } from "../../../../../modules/reporting/review/review";
import { PlainRow } from "../../../keuangan/plain-row";
import type { AuditInternalData } from "../data";
import { AUDIT_DETAIL_PATH, AUDIT_DETAIL_TITLE, formatDateTime, formatDay, roleLabel, rp } from "../labels";
import { AuditFigures } from "../view";
import { ACTIVITY_PATH, ACTIVITY_TITLE, type ActivityData, activityHref, KIND_LABEL, MARK_LABEL, subjectHref } from "./model";

const field = "grid min-w-0 content-start gap-1.5 text-sm font-medium";
const muted = "m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]";
const nf = new Intl.NumberFormat("id-ID");
const value = (n: number | null) => (n === null ? "Belum diketahui" : rp(n));
const facts = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");
const marks = (r: UnusualRow) => r.marks.map((m) => MARK_LABEL[m]).join(", ");
const who = (p: UnusualPerson | null) => (p ? `${p.name ?? "Staf"}${p.role ? ` (${roleLabel(p.role)})` : ""}` : null);
const Who = ({ p }: { p: UnusualPerson | null }) => (p ? <PersonCell name={p.name ?? "Staf"} role={p.role ? roleLabel(p.role) : undefined} detail={p.role ? roleLabel(p.role) : undefined} /> : <span className="text-muted-foreground">Tidak ada</span>);

const PLACE = "block min-w-[11rem]"; // a branch name on one or two lines, never three
function columns(branch: ((id: string) => string) | null, reasons: boolean, role: string): [DataColumn<UnusualRow>, ...DataColumn<UnusualRow>[]] {
  return [
    { id: "jenis", label: "Kejadian", cell: (r) => <ItemCell name={KIND_LABEL[r.kind]} href={subjectHref(r, role)} code={<>{marks(r) && <span className="block">{marks(r)}</span>}{branch && <UntilTier at="t4">{branch(r.branch_id)}</UntilTier>}</>} /> },
    { id: "waktu", label: "Waktu", cell: (r) => <time dateTime={r.at} className="whitespace-nowrap tabular-nums">{formatDateTime(r.at)}</time> },
    // none while one branch is chosen: the head names it
    ...(branch ? [{ id: "cabang", label: "Cabang", at: "t4" as const, cell: (r: UnusualRow) => <span className={PLACE}>{branch(r.branch_id)}</span> }] : []),
    { id: "pemohon", label: "Diminta atau dilakukan", cell: (r) => <Who p={r.by} /> },
    { id: "penyetuju", label: "Disetujui", cell: (r) => <Who p={r.ok} /> },
    ...(reasons ? [{ id: "alasan", label: "Alasan", cell: (r: UnusualRow) => r.reason || "-" }] : []),
    { id: "nilai", label: "Nilai", numeric: true, cell: (r) => value(r.amount) },
  ];
}
const Above = ({ p }: { p: UnusualTotal }) => (aboveUsual(p) ? <StatusBadge tone="warning">Di atas biasanya</StatusBadge> : null);
const PEOPLE: [DataColumn<UnusualTotal>, ...DataColumn<UnusualTotal>[]] = [
  { id: "staf", label: "Staf", cell: (p) => <PersonCell name={p.name ?? "Staf"} staffId={p.staff_id} /> },
  { id: "jenis", label: "Kejadian", cell: (p) => p.kinds.map((k) => KIND_LABEL[k]).join(", ") },
  { id: "jumlah", label: "Jumlah", numeric: true, cell: (p) => <span className="grid justify-items-end gap-1"><span>{nf.format(p.n)}</span><Above p={p} /></span> },
  { id: "biasa", label: "Biasanya", numeric: true, cell: (p) => (p.usual_n === null ? <span className="text-muted-foreground">Belum ada pembanding</span> : <span className="grid justify-items-end gap-0.5"><span>{nf.format(p.usual_n)}</span><span className="text-xs text-muted-foreground">{rp(p.usual_amount ?? 0)}</span></span>) },
  { id: "nilai", label: "Total nilai", numeric: true, cell: (p) => rp(p.amount) },
];
function People({ id, title, description, rows }: { id: string; title: string; description: string; rows: UnusualTotal[] }) {
  const unknown = rows.some((p) => p.unknown > 0);
  return (
    <FormSection id={id} title={title} description={description} stacked>
      {rows.length === 0 ? <p className={muted}>Tidak ada pada 30 hari ini.</p> : (
        <TableOrRows label={title} columns={PEOPLE} rows={rows} rowKey={(p) => p.staff_id} row={(p) => (
          <PlainRow key={p.staff_id} title={p.name ?? "Staf"} trailing={rp(p.amount)} subtitle={facts(`${nf.format(p.n)} kejadian`, aboveUsual(p) && "Di atas biasanya", `Biasanya ${p.usual_n === null ? "belum ada pembanding" : nf.format(p.usual_n)}`, p.kinds.map((k) => KIND_LABEL[k]).join(", "))} />
        )} />
      )}
      {unknown && <p className={muted}>Kejadian yang nilainya belum diketahui dihitung dalam jumlah, tidak dalam total nilai.</p>}
    </FormSection>
  );
}

export function ActivityView({ data: d, figures, today, header = "" }: { data: ActivityData; figures?: AuditInternalData; today: string; header?: string }) {
  const picked = d.branch_id && d.branch_id !== header ? d.branch_id : null; // chosen here, not in the header
  const branch = (id: string) => d.branches.find((b) => b.id === id)?.name ?? "Cabang";
  const month = d.from === `${today.slice(0, 8)}01` && d.to === today;
  const span = month ? {} : { dari: d.from, sampai: d.to };
  const kind = d.kinds?.[0] ?? null;
  const tampil = d.people_view ? "orang" : null;
  const link = (o: Parameters<typeof activityHref>[0] = {}) => activityHref({ ...span, cabang: picked, jenis: kind, tampil, ...o });
  const applied: AppliedFilter[] = [
    ...(month ? [] : [{ label: `Periode: ${formatDay(d.from)} – ${formatDay(d.to)}`, clearHref: link({ dari: undefined, sampai: undefined }) }]),
    ...(kind && !d.people_view ? [{ label: `Kejadian: ${KIND_LABEL[kind]}`, clearHref: link({ jenis: null }) }] : []),
  ];
  const total = Object.entries(d.counts).reduce((s, [k, n]) => s + (d.kinds && !(d.kinds as string[]).includes(k) ? 0 : n ?? 0), 0);
  const reasons = d.role === "owner";
  const detail = new URLSearchParams([...Object.entries(span), ...(picked ? [["cabang", picked]] : [])]);
  return (
    <ListPage
      as="section"
      title={ACTIVITY_TITLE}
      subtitle="Uang dan stok yang perlu dilihat. Ada di sini belum berarti salah."
      secondary={[{ label: AUDIT_DETAIL_TITLE, href: `${AUDIT_DETAIL_PATH}${detail.size ? `?${detail}` : ""}`, icon: <ListTree aria-hidden="true" /> }]}
      figures={figures && <AuditFigures data={figures} />}
      sortLabel="Tampilan"
      sort={[{ label: "Kejadian", href: link({ tampil: null }), active: !d.people_view }, { label: "Per orang, 30 hari", href: link({ tampil: "orang" }), active: d.people_view }]}
      state={d.people_view || d.rows.length > 0 ? { kind: "rows" } : applied.length > 0 ? { kind: "filtered-empty", message: "Tidak ada kejadian untuk filter ini.", clearHref: ACTIVITY_PATH } : { kind: "empty", message: "Tidak ada kejadian yang perlu dilihat bulan ini." }}
      branch={<BranchSelect all={header === ""} ctx={{ b: header }} branches={d.branches} active={d.branch_id ?? ""} path={ACTIVITY_PATH} keep={{ ...span, jenis: kind ?? undefined, tampil: tampil ?? undefined }} />}
      toolbar={
        <form method="get" action={ACTIVITY_PATH} aria-label="Filter audit internal" className={FILTER_FORM}>
          {picked && <input type="hidden" name="cabang" value={picked} />}
          {tampil && <input type="hidden" name="tampil" value={tampil} />}
          <FilterFields applied={applied} resetHref={ACTIVITY_PATH}>
            <label className={field}>
              Periode
              <FormDateRangePicker defaultFrom={d.from} defaultTo={d.to} max={today} />
            </label>
            {reasons && !d.people_view && (
              <label className={field}>
                Kejadian
                <FormSelect name="jenis" defaultValue={kind ?? ""}>
                  <option value="">Semua kejadian</option>
                  {UNUSUAL_KINDS.map((k) => <option key={k} value={k}>{`${KIND_LABEL[k]} (${nf.format(d.counts[k] ?? 0)})`}</option>)}
                </FormSelect>
              </label>
            )}
          </FilterFields>
          <p className="m-0 text-sm text-muted-foreground">{d.people_view ? `${formatDay(d.people_from)} – ${formatDay(d.to)}` : month ? `${formatDay(d.from)} – ${formatDay(d.to)}` : ""}</p>
        </form>
      }
    >
      {d.people_view ? (
        <>
          <People id="peminta" title="Yang meminta atau melakukan" description="Semua kejadian 30 hari terakhir, termasuk selisih kas kecil yang tidak tampil di daftar. Biasanya adalah rata-rata 30 hari dari tiga bulan sebelumnya, untuk orang yang sama." rows={d.people.filter((p) => p.side === "by")} />
          <People id="penyetuju" title="Yang menyetujui" description="Kejadian 30 hari terakhir menurut orang yang memberi persetujuan." rows={d.people.filter((p) => p.side === "ok")} />
        </>
      ) : (
        <>
          <p className={muted}>{d.rows.length < total ? `Menampilkan ${UNUSUAL_LIMIT} dengan nilai terbesar dari ${nf.format(total)} kejadian.` : `${nf.format(total)} kejadian, dari nilai terbesar.`}{reasons ? "" : " Alasan tertulis hanya dilihat Owner karena bisa memuat nama pasien, kecuali alasan diskon dan jumlah bahan."}</p>
          <TableOrRows wide label="Kejadian yang perlu dilihat" columns={columns(d.branch_id ? null : branch, d.rows.some((r) => r.reason !== null), d.role)} rows={d.rows} rowKey={(r) => `${r.kind}-${r.id}`} row={(r) => {
            const href = subjectHref(r, d.role);
            const subtitle = facts(marks(r), formatDateTime(r.at), branch(r.branch_id), who(r.by), r.ok && `Disetujui ${who(r.ok)}`, r.reason);
            return href
              ? <Row key={`${r.kind}-${r.id}`} href={href} title={KIND_LABEL[r.kind]} trailing={<span className="text-sm font-medium tabular-nums">{value(r.amount)}</span>} subtitle={subtitle} />
              : <PlainRow key={`${r.kind}-${r.id}`} title={KIND_LABEL[r.kind]} trailing={value(r.amount)} subtitle={subtitle} />;
          }} />
        </>
      )}
    </ListPage>
  );
}
