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
import { FormSelect } from "../../../../components/ui/form-select";
import { INBOX_LIMIT, rupiah } from "../../../../modules/approvals/inbox";
import { type InboxPage, loadInbox } from "../data";

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const ABOUT = "Buka satu permintaan untuk melihat isinya, lalu setujui atau tolak.";
const when = (d: Date) => `${fmt.format(d)} WIB`;
// Koreksi Rekam Medis (menu entry of the records officer and facility head) opens this inbox filtered to late record
// corrections; the page then carries that menu label as its title (D-26).
const CORRECTION = "record_late_correction";

type Item = Extract<InboxPage, { kind: "ok" }>["rows"][number];
const roleOf = (r: Item) => ROLE_LABEL[r.requestedAs] ?? r.requestedAs;
// The name without its own "(Perawat)": the role stands beside it.
const requester = (r: Item) => splitName(r.requesterName ?? "Staf", roleOf(r))[0];
const COLUMNS: [DataColumn<Item>, ...DataColumn<Item>[]] = [
  { id: "permintaan", label: "Permintaan", cell: (r) => <ItemCell name={r.typeLabel} href={`/persetujuan/${r.id}`} code={<>{[r.what, r.reason].filter(Boolean).join(" · ")}<UntilTier at="t3">{`${requester(r)} · ${roleOf(r)}`}</UntilTier><UntilTier at="t4">{[r.branchName ?? "Semua cabang", when(r.requestedAt)].join(" · ")}</UntilTier></>} /> },
  { id: "pengaju", label: "Pengaju", at: "t3", cell: (r) => <PersonCell name={r.requesterName ?? "Staf"} role={roleOf(r)} detail={roleOf(r)} /> },
  { id: "cabang", label: "Cabang", at: "t4", cell: (r) => r.branchName ?? "Semua cabang" },
  { id: "diajukan", label: "Diajukan", at: "t4", cell: (r) => <span className="tabular-nums">{when(r.requestedAt)}</span> },
  { id: "nilai", label: "Nilai", numeric: true, off: (r) => r.amountRupiah === null, cell: (r) => (r.amountRupiah === null ? "Lihat isinya" : rupiah(r.amountRupiah)) },
  { id: "aksi", label: "Tindakan", cell: (r) => (
    <Link href={`/persetujuan/${r.id}`} aria-label={`Tinjau ${r.typeLabel} dari ${requester(r)}`} className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "no-underline")}>Tinjau</Link>
  ) },
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadInbox(typeof q.jenis === "string" ? q.jenis : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title="Persetujuan" state={{ kind: "permission", object: "persetujuan", page: "/persetujuan", role: p.role }} />;
  const title = p.type === CORRECTION ? "Koreksi Rekam Medis" : "Persetujuan";
  const waiting = p.types.reduce((n, t) => n + t.count, 0);
  const chosen = p.types.find((t) => t.key === p.type);
  const state =
    p.rows.length > 0 ? { kind: "rows" as const }
    : p.type ? { kind: "filtered-empty" as const, message: p.type === CORRECTION ? "Tidak ada koreksi rekam medis yang menunggu." : "Tidak ada permintaan jenis ini yang menunggu.", clearHref: "/persetujuan" }
    : { kind: "empty" as const, message: "Tidak ada permintaan yang menunggu persetujuan.", art: <BeresScene /> };
  return (
    <ListPage pane as="section" title={title} subtitle={ABOUT} state={state}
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
      {p.more && <p role="status" className="m-0 text-sm text-muted-foreground">{`Menampilkan ${INBOX_LIMIT} permintaan yang paling lama menunggu.`}</p>}
      <TableOrRows
        label="Permintaan menunggu"
        columns={COLUMNS.filter((c) => c.id !== "nilai" || p.rows.some((r) => r.amountRupiah !== null)) as typeof COLUMNS}
        rows={p.rows}
        rowKey={(r) => r.id}
        row={(r) => (
          <Row
            key={r.id}
            href={`/persetujuan/${r.id}`}
            title={r.what ? `${r.typeLabel}: ${r.what}` : r.typeLabel}
            trailing={r.amountRupiah !== null && <span className="text-sm font-medium tabular-nums text-foreground">{rupiah(r.amountRupiah)}</span>}
            subtitle={[`${requester(r)} · ${roleOf(r)}`, r.branchName, when(r.requestedAt)].filter(Boolean).join(" · ")}
          >
            {r.reason && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.reason}</p>}
          </Row>
        )}
      />
    </ListPage>
  );
}

export default function PermintaanMenunggu({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title="Persetujuan" subtitle={ABOUT} state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
