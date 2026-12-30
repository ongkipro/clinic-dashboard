// The list of Persetujuan (UX-26, PR-44), beside the open request from t4 (../layout.tsx): one inbox of every waiting approval the acting role may
// read, filtered by type. A row says what is asked and only opens the detail; Setujui lives in the detail.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { cn } from "cn";
import { BeresScene } from "../../../../components/art/scenes";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { splitName } from "../../../../components/shell/sidebar";
import { type DataColumn, UntilTier } from "../../../../components/templates/data-table";
import { FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage, Row } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { FIELD_LABEL } from "../../../../components/ui/form-styles";
import { FormMonthPicker } from "../../../../components/ui/form-month";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { FormSelect } from "../../../../components/ui/form-select";
import { waitingText } from "../../../../modules/approvals/desk";
import { INBOX_LIMIT, rupiah } from "../../../../modules/approvals/inbox";
import { month as monthName } from "../../keuangan/buku-besar/labels";
import { type DecidedPage, type InboxPage, loadDecided, loadInbox } from "../data";

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const ABOUT = "Buka satu permintaan untuk melihat isinya, lalu setujui atau tolak.";
const when = (d: Date) => `${fmt.format(d)} WIB`;
// Koreksi Rekam Medis (menu entry of the records officer and facility head) opens this inbox filtered to late record
// corrections; the page then carries that menu label as its title (D-26).
const CORRECTION = "record_late_correction";

// `waits`: somebody stands at the desk for it now; it takes the place of the time.
type Item = Extract<InboxPage, { kind: "ok" }>["rows"][number] & { waits?: string | null };
const Waits = ({ children }: { children: React.ReactNode }) => <span className="block font-medium text-warning tabular-nums">{children}</span>;
const roleOf = (r: Item) => ROLE_LABEL[r.requestedAs] ?? r.requestedAs;
// The name without its own "(Perawat)": the role stands beside it.
const requester = (r: Item) => splitName(r.requesterName ?? "Staf", roleOf(r))[0];
const COLUMNS: [DataColumn<Item>, ...DataColumn<Item>[]] = [
  { id: "permintaan", label: "Permintaan", cell: (r) => <ItemCell name={r.typeLabel} href={`/persetujuan/${r.id}`} code={<>{[r.what, r.reason].filter(Boolean).join(" · ")}<UntilTier at="t3">{`${requester(r)} · ${roleOf(r)}`}</UntilTier><UntilTier at="t4">{[r.branchName ?? "Semua cabang", !r.waits && when(r.requestedAt)].filter(Boolean).join(" · ")}</UntilTier>{r.waits && <Waits>{r.waits}</Waits>}</>} /> },
  { id: "pengaju", label: "Pengaju", at: "t3", cell: (r) => <PersonCell name={r.requesterName ?? "Staf"} role={roleOf(r)} detail={roleOf(r)} /> },
  { id: "cabang", label: "Cabang", at: "t4", cell: (r) => r.branchName ?? "Semua cabang" },
  { id: "diajukan", label: "Diajukan", at: "t4", cell: (r) => <span className="tabular-nums">{when(r.requestedAt)}</span> },
  { id: "nilai", label: "Nilai", numeric: true, off: (r) => r.amountRupiah === null, cell: (r) => (r.amountRupiah === null ? "Lihat isinya" : rupiah(r.amountRupiah)) },
  { id: "aksi", label: "Aksi", cell: (r) => (
    <Link href={`/persetujuan/${r.id}`} aria-label={`Tinjau ${r.typeLabel} dari ${requester(r)}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Tinjau</Link>
  ) },
];

const tabs = (decided: boolean) => [{ label: "Menunggu", href: "/persetujuan", active: !decided }, { label: "Diputuskan", href: "/persetujuan?status=diputuskan", active: decided }];

type Done = Extract<DecidedPage, { kind: "ok" }>["rows"][number];
const STATE = { approved: { tone: "success", label: "Disetujui" }, rejected: { tone: "danger", label: "Ditolak" } } as const;
const outcome = (r: Done) => STATE[r.state as keyof typeof STATE];
const deciderRole = (r: Done) => (r.decidedAs ? ROLE_LABEL[r.decidedAs] ?? r.decidedAs : "");
const decider = (r: Done) => splitName(r.deciderName ?? "Staf", deciderRole(r))[0];
const DONE_COLUMNS: [DataColumn<Done>, ...DataColumn<Done>[]] = [
  { id: "permintaan", label: "Permintaan", cell: (r) => <ItemCell name={r.typeLabel} href={`/persetujuan/${r.id}`} badge={<StatusBadge tone={outcome(r).tone}>{outcome(r).label}</StatusBadge>}
    code={<>{[r.what, `Diajukan ${requester(r)}`].filter(Boolean).join(" · ")}<UntilTier at="t4">{r.branchName ?? "Semua cabang"}</UntilTier></>} /> },
  { id: "pemutus", label: "Diputuskan oleh", cell: (r) => <PersonCell name={r.deciderName ?? "Staf"} role={deciderRole(r)} detail={deciderRole(r)} /> },
  { id: "kapan", label: "Waktu", cell: (r) => <span className="tabular-nums">{when(r.decidedAt)}</span> },
  { id: "cabang", label: "Cabang", at: "t4", cell: (r) => r.branchName ?? "Semua cabang" },
  { id: "nilai", label: "Nilai", numeric: true, off: (r) => r.amountRupiah === null, cell: (r) => (r.amountRupiah === null ? "-" : rupiah(r.amountRupiah)) },
];
const DONE = "/persetujuan?status=diputuskan";

// What was decided, per month: to look up a decision later, with who made it.
async function Decided({ month, type }: { month: unknown; type: unknown }) {
  const p = await loadDecided(month, type);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title="Persetujuan" state={{ kind: "permission", object: "persetujuan", page: "/persetujuan", role: p.role }} />;
  const at = (o: { bulan?: string; jenis?: string }) => `/persetujuan?${new URLSearchParams({ status: "diputuskan", ...o })}`;
  const keepMonth = p.month === p.now ? {} : { bulan: p.month };
  const chosen = p.types.find((t) => t.key === p.type);
  const applied = [
    ...(p.month === p.now ? [] : [{ label: monthName(p.month), clearHref: at(chosen ? { jenis: chosen.key } : {}) }]),
    ...(chosen ? [{ label: chosen.label, clearHref: at(keepMonth) }] : []),
  ];
  return (
    <ListPage noun="keputusan" pane as="section" title="Persetujuan" subtitle={`Yang disetujui dan ditolak pada ${monthName(p.month)}.`} tabsLabel="Status" tabs={tabs(true)}
      state={p.rows.length > 0 ? { kind: "rows" } : applied.length > 0 ? { kind: "filtered-empty", message: "Tidak ada keputusan untuk filter ini.", clearHref: DONE } : { kind: "empty", message: "Belum ada permintaan yang diputuskan bulan ini." }}
      toolbar={
        <form method="get" action="/persetujuan" aria-label="Filter keputusan" className={FILTER_FORM}>
          <input type="hidden" name="status" value="diputuskan" />
          <FilterFields applied={applied} resetHref={DONE}>
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">Bulan<FormMonthPicker name="bulan" defaultValue={p.month} max={p.now} /></label>
            {p.types.length > 1 && (
              <div className="grid min-w-0 gap-1.5">
                <label className={FIELD_LABEL} htmlFor="jenis">Jenis permintaan</label>
                <FormSelect id="jenis" name="jenis" defaultValue={chosen?.key ?? ""}>
                  <option value="">Semua jenis</option>
                  {p.types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </FormSelect>
              </div>
            )}
          </FilterFields>
        </form>
      }>
      {p.more && <p role="status" className="m-0 text-sm text-muted-foreground">{`Menampilkan ${INBOX_LIMIT} keputusan terbaru bulan itu. Pilih jenis permintaan untuk mempersempit.`}</p>}
      <TableOrRows label="Permintaan yang sudah diputuskan" columns={DONE_COLUMNS.filter((c) => c.id !== "nilai" || p.rows.some((r) => r.amountRupiah !== null)) as typeof DONE_COLUMNS} rows={p.rows} rowKey={(r) => r.id}
        row={(r) => (
          <Row key={r.id} href={`/persetujuan/${r.id}`} title={r.what ? `${r.typeLabel}: ${r.what}` : r.typeLabel} trailing={<StatusBadge tone={outcome(r).tone}>{outcome(r).label}</StatusBadge>}
            subtitle={[`${outcome(r).label} oleh ${decider(r)}`, when(r.decidedAt), r.branchName, r.amountRupiah !== null && rupiah(r.amountRupiah)].filter(Boolean).join(" · ")} />
        )} />
    </ListPage>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  if (q.status === "diputuskan") return <Decided month={q.bulan} type={q.jenis} />;
  const p = await loadInbox(typeof q.jenis === "string" ? q.jenis : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title="Persetujuan" state={{ kind: "permission", object: "persetujuan", page: "/persetujuan", role: p.role }} />;
  const now = new Date();
  const rows: Item[] = p.rows.map((x) => ({ ...x, waits: waitingText(x.type, x.requestedAt, now) }));
  const title = p.type === CORRECTION ? "Koreksi Rekam Medis" : "Persetujuan";
  const waiting = p.types.reduce((n, t) => n + t.count, 0);
  const chosen = p.types.find((t) => t.key === p.type);
  const state =
    p.rows.length > 0 ? { kind: "rows" as const }
    : p.type ? { kind: "filtered-empty" as const, message: p.type === CORRECTION ? "Tidak ada koreksi rekam medis yang menunggu." : "Tidak ada permintaan jenis ini yang menunggu.", clearHref: "/persetujuan" }
    : { kind: "empty" as const, message: "Tidak ada permintaan yang menunggu persetujuan.", art: <BeresScene /> };
  // The refresh stands beside the page of the list, never in the open request: a reason typed there stays.
  return (
    <>
    <WorklistRefresh />
    <ListPage noun="permintaan" pane as="section" title={title} subtitle={ABOUT} state={state} tabsLabel="Status" tabs={tabs(false)}
      secondary={p.copies === null ? undefined : [{ label: `Salinan Rekam Medis (${p.copies})`, href: "/salinan-rekam-medis" }]} toolbar={(p.types.length > 1 || p.type !== null) && (
      <form method="get" action="/persetujuan" aria-label="Filter persetujuan" className={FILTER_FORM}>
        <FilterFields applied={chosen ? [{ label: chosen.label, clearHref: "/persetujuan" }] : []}>
          <div className="grid min-w-0 gap-1.5">
            <label className={FIELD_LABEL} htmlFor="jenis">Jenis permintaan</label>
            <FormSelect id="jenis" name="jenis" defaultValue={chosen?.key ?? ""}>
              <option value="">{`Semua jenis (${waiting})`}</option>
              {p.types.map((t) => <option key={t.key} value={t.key}>{`${t.label} (${t.count})`}</option>)}
            </FormSelect>
          </div>
        </FilterFields>
      </form>
    )}>
      {/* HYG-AUDIT-59: late record corrections requested before 0169 can only be rejected; one line so none waits unseen. */}
      {p.lateCorrections > 0 && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {`${p.lateCorrections} koreksi rekam medis lama masih menunggu. Isi klinis yang lewat 2×24 jam tidak dapat dikoreksi (Permenkes 24/2022 Pasal 30): buka, lalu Tolak; dokter menambahkan adendum bertanda tangan. `}
          {p.type !== CORRECTION && <Link href={`/persetujuan?jenis=${CORRECTION}`} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary">Lihat koreksi rekam medis</Link>}
        </p>
      )}
      {p.more && <p role="status" className="m-0 text-sm text-muted-foreground">{`Menampilkan ${INBOX_LIMIT} permintaan: yang ditunggu di kasir dulu, lalu yang paling lama menunggu.`}</p>}
      <TableOrRows
        label="Permintaan menunggu"
        columns={COLUMNS.filter((c) => c.id !== "nilai" || p.rows.some((r) => r.amountRupiah !== null)) as typeof COLUMNS}
        rows={rows}
        rowKey={(r) => r.id}
        row={(r) => (
          <Row
            key={r.id}
            href={`/persetujuan/${r.id}`}
            title={r.what ? `${r.typeLabel}: ${r.what}` : r.typeLabel}
            trailing={r.amountRupiah !== null && <span className="text-sm font-medium tabular-nums text-foreground">{rupiah(r.amountRupiah)}</span>}
            subtitle={[`${requester(r)} · ${roleOf(r)}`, r.branchName, !r.waits && when(r.requestedAt)].filter(Boolean).join(" · ")}
          >
            {r.waits && <p className="m-0 text-xs"><Waits>{r.waits}</Waits></p>}
            {r.reason && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.reason}</p>}
          </Row>
        )}
      />
    </ListPage>
    </>
  );
}

export default function PermintaanMenunggu({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title="Persetujuan" subtitle={ABOUT} tabsPlace state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
