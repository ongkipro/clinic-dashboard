// Pasienku — BC home (UX-35, PR-33d; T-112). Presentational server component on the dashboard kit: props in, markup out; no data access
// (load.ts reads the own-scope readers; page.tsx mounts it). First the next steps as counts: who came and is waiting for a BC, who comes back from the doctor to choose, then the contract's order (Perlu Dihubungi,
// Menunggu Dokter, Belum Memilih, Paket Hampir Habis), each opening its own list below; the target (K19) and the own commission (K17) stand
// beside the lists. One state per screen via ListPage; a row or figure whose destination is not built is shown without a link, never a dead
// one; unavailable reads "Belum tersedia", never Rp0 or 0. No clinical content.
import { KpiCard, KpiGrid } from "../../../components/dashboard/kpi-card";
import { DashboardCell, DashboardGrid, DashboardHeader, DashboardPage, fillRows, type CellLayout } from "../../../components/dashboard/page";
import { SectionCard } from "../../../components/dashboard/section-card";
import { ListPage } from "../../../components/templates/templates";
import { StatusBadge } from "../../../components/ui/status-badge";
import { packageLine, reservedText } from "../../../modules/packages/sessions-left";
import { type CardRow, CardRows, LastCard } from "../ringkasan/peran/parts";
import { listCells } from "./cells";
import { type Amount, attainment, count, money, type PasienkuData, type PasienkuProps, ratio, reasonText, type Rows, sortContact, sortPackages, sortUnselected, UNAVAILABLE, waited } from "./model";

const muted = "m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]";
const SHORT = 3; // rows: about the height of the target card
const LIMIT = 6; // rows of a list shown before "Tampilkan n lainnya"
// A calendar date of a reminder ("1 Des 2026"); the reader answers YYYY-MM-DD.
const dayText = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)) : d);

// One next step: its count card and its list card come from the same rows, so the two can never disagree.
type Step = { id: string; title: string; basis: string; empty: string; list: Rows<unknown>; rows: CardRow[]; link?: { label: string; href: string } };
const rowsOf = <T,>(l: Rows<T>): T[] => (l.state === "value" ? l.rows : []);

// the row itself opens the task, where the number, the text and the result are
const profile = (r: { patient: string; profile?: string | null }) => (r.profile ? { label: "Buka Pasien", of: r.patient, href: r.profile } : undefined);

function steps(d: PasienkuData): Step[] {
  const late = rowsOf(d.contact).filter((r) => r.overdue).length;
  return [
    { id: "pendampingan", title: "Menunggu Pendampingan", basis: "Sudah datang, belum didampingi", empty: "Tidak ada pasien yang menunggu pendampingan.", list: d.arrived,
      link: { label: "Buka Pendampingan", href: "/pendampingan?status=belum" },
      rows: rowsOf(d.arrived).map((r) => ({ key: r.visitId, href: r.href, title: `${r.patient} · ${r.mrn}`, subtitle: [`Datang ${r.arrived}`, `menunggu ${waited(r.minutes)}`, r.about].filter(Boolean).join(" · ") })) },
    // only while somebody waits for it: the patient is still in the clinic, so it stands right after the arrivals
    ...(rowsOf(d.discuss ?? { state: "value", rows: [] }).length > 0 && d.discuss ? [{ id: "diskusi", title: "Siap Diskusi Pilihan", basis: "Sudah diperiksa dokter", empty: "", list: d.discuss,
      rows: rowsOf(d.discuss).map((r) => ({ key: r.visitId, href: r.href, title: `${r.patient} · ${r.mrn}`, subtitle: [`Datang ${r.arrived}`, "sudah diperiksa dokter", r.by && `didampingi ${r.by}`, r.about].filter(Boolean).join(" · ") })) }] : []),
    { id: "hubungi", title: "Perlu Dihubungi", basis: late > 0 ? `${count(late)}${d.contact.state === "value" && d.contact.incomplete ? "+" : ""} terlambat` : "Jatuh tempo hari ini", empty: "Tidak ada pasien yang perlu dihubungi hari ini.", list: d.contact,
      rows: sortContact(rowsOf(d.contact)).map((r) => ({
        key: r.id, href: r.href, more: profile(r), title: `${r.patient} · ${r.mrn}`, subtitle: [reasonText(r.reason), `jatuh tempo ${dayText(r.dueOn)}`, r.about].filter(Boolean).join(" · "),
        badge: r.overdue ? <StatusBadge tone="warning">Terlambat</StatusBadge> : undefined,
      })) },
    { id: "menunggu", title: "Menunggu Dokter", basis: "Kunjungan hari ini", empty: "Tidak ada pasien yang menunggu dokter.", list: d.waiting,
      rows: rowsOf(d.waiting).map((r) => ({ key: r.visitId, href: r.href, title: `${r.patient} · ${r.mrn}`, subtitle: [`Datang ${r.arrived}`, r.stage, ...(r.packages ?? []).map(packageLine), r.about].filter(Boolean).join(" · "), badge: r.late ? <StatusBadge tone="warning">Lama menunggu</StatusBadge> : undefined })) },
    // only while one of them is still in the clinic
    ...(d.here && rowsOf(d.here).length > 0 ? [{ id: "di-klinik", title: "Masih di Klinik", basis: "Pasien yang Anda dampingi", empty: "", list: d.here,
      rows: rowsOf(d.here).map((r) => ({ key: r.visitId, href: r.href, title: `${r.patient} · ${r.mrn}`, subtitle: [`Datang ${r.arrived}`, r.stage, r.about].filter(Boolean).join(" · "), badge: r.late ? <StatusBadge tone="warning">Lama menunggu</StatusBadge> : undefined })) }] : []),
    { id: "belum-memilih", title: "Belum Memilih", basis: "Tindak lanjut rencana", empty: "Belum ada tindak lanjut rencana.", list: d.unselected,
      rows: sortUnselected(rowsOf(d.unselected)).map((r) => ({
        key: r.id, href: r.href, title: `${r.patient} · ${r.mrn}`,
        subtitle: [r.items && `${count(r.items.selected)} dari ${count(r.items.recommended)} item dipilih`, r.value !== null && money({ state: "value", rp: r.value }), `tindak lanjut ${dayText(r.dueOn)}`, r.overdueDays > 0 && `terlambat ${count(r.overdueDays)} hari`].filter(Boolean).join(" · "),
      })) },
    { id: "paket", title: "Paket Hampir Habis", basis: "Pengingat paket", empty: "Belum ada pengingat paket.", list: d.packages,
      rows: sortPackages(rowsOf(d.packages)).map((r) => ({
        key: r.id, href: r.href, more: profile(r), title: `${r.patient} · ${r.mrn}`,
        subtitle: [r.sessionsLeft !== null && `Sisa ${count(r.sessionsLeft)} sesi${reservedText(r.reserved ?? 0)}`, r.validUntil !== null && `${r.expired ? "masa berlaku habis" : "berlaku sampai"} ${dayText(r.validUntil)}`, `pengingat ${dayText(r.dueOn)}`].filter(Boolean).join(" · "),
      })) },
  ];
}

// "3", "200+" for a list that may miss rows, or undefined: a missing answer has no count (it is not "0").
const tally = (s: Step) => (s.list.state === "value" ? `${count(s.list.rows.length)}${s.list.incomplete ? "+" : ""}` : undefined);

// One list. An unavailable one says so with its reason and NO count in the heading; an incomplete one says "n+" and never claims that
// nothing is left; a note names a fact the reader does not carry, once, instead of on every row.
function List({ s }: { s: Step }) {
  const n = tally(s);
  return (
    <SectionCard id={s.id} title={n === undefined ? s.title : `${s.title} (${n})`} link={s.link} className="[&>div>div:first-child]:basis-44">
      {s.list.state === "unavailable" ? (
        <div role="status" data-section="unavailable"><p data-kpi="unavailable" className="m-0 text-sm font-semibold text-muted-foreground">{UNAVAILABLE}</p><p className={muted}>{s.list.reason}</p></div>
      ) : (
        <>
          {s.rows.length > 0 && <CardRows label={s.title} rows={s.rows} limit={LIMIT} />}
          {s.list.incomplete && <p role="status" data-section="incomplete" className={muted}>{s.list.incomplete}</p>}
          {s.list.note && <p data-section="note" className={muted}>{s.list.note}</p>}
        </>
      )}
    </SectionCard>
  );
}

// A list that is certainly empty has no card: its count card says 0 and one quiet line says what that means. A list that could not be
// read, or may miss rows, keeps its card and says so.
const isEmpty = (s: Step) => s.list.state === "value" && s.rows.length === 0 && !s.list.incomplete;

function EmptyLists({ all }: { all: Step[] }) {
  if (all.length === 0) return null;
  return <p role="status" className={muted}>{all.map((s) => `${s.title} (0): ${s.empty}`).join(" ")}</p>;
}

// Which lists take their row alone. In contract order, two neighbours of about the same height share a line; a long list beside a short one
// would leave a hole, so it stands alone. Never half a line left empty.
export function wideLists(sizes: readonly number[]): boolean[] {
  const wide = sizes.map(() => true);
  for (let i = 0; i + 1 < sizes.length; i++) {
    if (Math.abs(Math.min(sizes[i], LIMIT) - Math.min(sizes[i + 1], LIMIT)) <= 2) { wide[i] = false; wide[i + 1] = false; i++; }
  }
  return wide;
}

// A money figure never breaks inside its digits; it shrinks with its card instead.
function Figure({ amount }: { amount: Amount }) {
  return amount.state === "value"
    ? <span data-kpi="value" className="tabular whitespace-nowrap text-2xl font-bold leading-8 tracking-tight @max-[22em]:text-xl">{money(amount)}</span>
    : <div><p data-kpi="unavailable" className="m-0 text-base font-semibold text-muted-foreground">{UNAVAILABLE}</p><p className={muted}>{amount.reason}</p></div>;
}

function sideCards(d: PasienkuData): React.ReactElement[] {
  const t = d.target;
  const a = attainment(t);
  const width = a.state === "value" ? Math.min(100, Math.max(0, a.pct)) : 0;
  return [
    <SectionCard key="k19" id="kpi-k19" title={`Target ${t.period}`} link={t.href ? { label: "Target Saya", href: t.href } : undefined}>
      <div className="grid min-w-0 gap-2">
        <Figure amount={t.closing} />
        {t.target !== null && <p className={muted}>{`Target ${money(t.target)}`}</p>}
        {a.state === "value" && (
          <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)} aria-label="Pencapaian target" className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${width}%` }} />
          </div>
        )}
        <p data-attainment={a.state} className="m-0 text-sm font-semibold">{a.text}</p>
        <p className={muted}>{t.plansActual === null ? `Rencana terpilih penuh: ${UNAVAILABLE}` : t.plansTarget === null ? `${count(t.plansActual)} rencana terpilih penuh` : `${count(t.plansActual)} rencana terpilih penuh, target ${count(t.plansTarget)}`}</p>
      </div>
    </SectionCard>,
    <SectionCard key="k17" id="kpi-k17" title="Komisi saya bulan ini" link={d.commission.href ? { label: "Komisi Saya", href: d.commission.href } : undefined}>
      <Figure amount={d.commission.amount} />
    </SectionCard>,
    // K9 and the dormant count have no reader a BC may call yet (load.ts REASONS): the cards appear when one exists, never as loud "Belum tersedia".
    ...("state" in d.k9 ? [] : [
      <KpiCard key="k9" id="k9" label="Rencana dipilih" value={d.k9.recommended > 0 ? ratio(d.k9.selected, d.k9.recommended) : undefined} href={d.k9.href ?? undefined}
        note={`${count(d.k9.selected)} dari ${count(d.k9.recommended)} item dalam ${d.k9.window} hari`} unavailable={`${count(d.k9.selected)} dari ${count(d.k9.recommended)} item dalam ${d.k9.window} hari`} />,
    ]),
    ...("state" in d.dormant ? [] : [<KpiCard key="dormant" id="dormant" label="Pasien lama tidak datang" value={count(d.dormant.count)} href={d.dormant.href ?? undefined} />]),
  ];
}

// The last lists share their row with the target and the commission (cells.ts). One short list has them as two cards of its row; without any
// list the two take the row.
function Cells({ d, open }: { d: PasienkuData; open: Step[] }) {
  const side = sideCards(d);
  const each = (span: CellLayout["span"], wider = span) => side.map((body, i) => ({ key: `sisi-${i}`, span: i === 0 ? wider : span, body }));
  let cells: Cell[];
  if (open.length === 0) cells = side.length === 2 ? each({ t2: 6, t3: 5 }, { t2: 6, t3: 7 }) : each({ t2: 6, t3: 6 });
  else if (open.length === 1 && open[0].rows.length <= SHORT) cells = [{ key: open[0].id, span: { t3: 4 }, body: <List s={open[0]} /> }, ...each({ t2: 6, t3: 4 })];
  else {
    const wide = wideLists(open.map((s) => s.rows.length));
    const last = open.length - 1;
    // a short list alone in the last row has the target and the commission as two cards of its row: beside the two stacked it would be half empty
    if (wide[last] && open[last].rows.length <= SHORT) {
      const before = open.slice(0, last).map((s, i) => ({ key: s.id, span: (wide[i] ? { t3: 12 } : { t2: 6, t3: 6 }) as CellLayout["span"], body: <List s={s} /> }));
      return grid([...before, { key: open[last].id, span: { t3: 4 }, body: <List s={open[last]} /> }, ...each({ t2: 6, t3: 4 })]);
    }
    const at = listCells(wide);
    cells = [...open.map((s, i) => ({ key: s.id, span: at.lists[i], body: <List s={s} /> })), { key: "sisi", ...at.side, body: <>{side}</> }];
  }
  return grid(cells);
}
type Cell = CellLayout & { key: string; body: React.ReactNode };
function grid(cells: Cell[]) {
  return <DashboardGrid>{fillRows(cells).map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>;
}

export function Pasienku(p: PasienkuProps) {
  const title = "Pasienku";
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={title} state={p.state} />;
  const d = p.state.data;
  const all = steps(d);
  const open = all.filter((s) => !isEmpty(s));
  return (
    <DashboardPage as={p.as}>
      <DashboardHeader title={title} scope="Langkah berikutnya untuk pasien, lalu target dan komisi Anda" />
      <KpiGrid label="Langkah berikutnya" cols={all.length === 6 ? 6 : 5}>
        {all.map((s, i) => {
          const card = <KpiCard key={s.id} id={s.id} label={s.title} value={tally(s)} unavailable={s.list.state === "unavailable" ? s.list.reason : undefined} note={s.basis} href={isEmpty(s) ? undefined : `#${s.id}`} />;
          return i === all.length - 1 && all.length === 5 ? <LastCard key={s.id} of={5}>{card}</LastCard> : card;
        })}
      </KpiGrid>
      <Cells d={d} open={open} />
      <EmptyLists all={all.filter(isEmpty)} />
    </DashboardPage>
  );
}
