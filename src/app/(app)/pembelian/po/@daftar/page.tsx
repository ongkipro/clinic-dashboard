// The list of Purchase Order (UX-52, 19:143), beside the open PO from t4 (../layout.tsx): the POs at a branch, or at every branch under "Semua
// Cabang", those still running first; Buat PO (draft) for purchasing, admin pusat, owner and manager. Totals for cost readers only.
import { Plus } from "lucide-react";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../../components/art/scenes";
import { BranchSelect, branchHref } from "../../../../../components/shell/branch-select";
import { type DataColumn, Pager, UntilTier } from "../../../../../components/templates/data-table";
import { FILTER_FORM, FilterFields } from "../../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../components/templates/templates";
import { FIELD_LABEL } from "../../../../../components/ui/form-styles";
import { FormSelect } from "../../../../../components/ui/form-select";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { loadPos } from "../../data";
import { listQ, NotOkState, siblings, wideRole } from "../../frame";
import { canSee, date, matches, PO_STATE, poApprovalBadge, poState, poStateOf, rp, runs } from "../../labels";

const TITLE = "Order Pembelian (PO)";
const ABOUT = "Barang yang dipesan ke pemasok, dari draf sampai barangnya datang.";
const SHOWN = 30; // finished POs
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ searchParams }: Props) {
  const q = await searchParams;
  const d = await loadPos(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/po" />;
  if (!canSee(d.p.role, "po")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/po" />;
  // NAV-4 search (audit E2-14): PO number or supplier; the branch and the status are kept.
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const status = poStateOf(q.status);
  const found = d.pos.filter((p) => matches(cari, p.number, p.supplier_name) && (!status || p.state === status));
  const rest = found.filter((p) => !runs(p));
  const rows = [...found.filter(runs), ...rest.slice(0, SHOWN)];
  const bq = listQ(d);
  const cabang = wideRole(d.p.role) && !d.all ? d.branch.id : "";
  const names = new Map(d.p.branches.map((b) => [b.id, b.name]));
  type Po = (typeof d.pos)[number];
  const at = (p: Po) => (d.all ? names.get(p.branch_id) ?? "" : "");
  const badges = (p: Po) => {
    const owner = poApprovalBadge(d.approvals[p.id]);
    return (
      <span className="inline-flex min-w-0 flex-wrap gap-1.5">
        <StatusBadge tone={poState(p).tone}>{poState(p).label}</StatusBadge>
        {owner && <StatusBadge tone={owner.tone}>{owner.label}</StatusBadge>}
      </span>
    );
  };
  const columns: [DataColumn<Po>, ...DataColumn<Po>[]] = [
    { id: "nomor", label: "Nomor PO", cell: (p) => <ItemCell href={`/pembelian/po/${p.id}`} name={p.number} code={<>{at(p)}<UntilTier at="t3">{`Dibuat ${date(p.created_at)}`}</UntilTier></>} /> },
    { id: "pemasok", label: "Pemasok", cell: (p) => p.supplier_name },
    { id: "status", label: "Status", cell: badges },
    { id: "dibuat", label: "Dibuat", at: "t3", cell: (p) => date(p.created_at) },
    { id: "tiba", label: "Perkiraan tiba", at: "t3", cell: (p) => (p.expected_date ? date(p.expected_date) : "Belum diisi"), off: (p) => !p.expected_date },
    ...(d.p.money ? [{ id: "total", label: "Total", numeric: true, cell: (p: Po) => rp(p.total) }] : []),
  ];
  return (
    <ListPage pane as="section" title={TITLE} subtitle={ABOUT} {...siblings(d.p.role, "po", bq)}
      primaryAction={d.p.can_po ? { label: "Buat PO", href: `/pembelian/po/baru${bq}`, icon: <Plus /> } : undefined}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.p.branches} active={d.all ? "" : d.branch.id} path="/pembelian/po" keep={{ cari, status }} />}
      search={{ name: "cari", label: "Cari nomor PO atau pemasok", value: cari || undefined, action: "/pembelian/po", keep: { ...(cabang && { cabang }), ...(status && { status }) } }}
      toolbar={d.pos.length > 0 && (
        <form method="get" action="/pembelian/po" aria-label="Filter PO" className={FILTER_FORM}>
          {cabang && <input type="hidden" name="cabang" value={cabang} />}
          {cari && <input type="hidden" name="cari" value={cari} />}
          <FilterFields applied={status ? [{ label: PO_STATE[status].label, clearHref: branchHref("/pembelian/po", cabang, { cari }) }] : []}>
            <div className="grid min-w-0 gap-1.5">
              <label className={FIELD_LABEL} htmlFor="status-po">Status PO</label>
              <FormSelect id="status-po" name="status" defaultValue={status ?? ""}>
                <option value="">Semua status</option>
                {Object.entries(PO_STATE).map(([k, s]) => <option key={k} value={k}>{`${s.label} (${d.pos.filter((p) => p.state === k).length})`}</option>)}
              </FormSelect>
            </div>
          </FilterFields>
        </form>
      )}
      state={d.pos.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: `${d.all ? "Belum ada PO." : "Belum ada PO di cabang ini."}${d.p.can_po ? " Buat PO untuk memesan ke pemasok." : ""}` }
        : rows.length === 0 ? { kind: "filtered-empty", message: cari ? `Tidak ada PO yang cocok dengan "${cari}".` : "Tidak ada PO dengan status ini.", clearHref: `/pembelian/po${bq}` } : { kind: "rows" }}>
      <TableOrRows label="Daftar PO" columns={columns} rows={rows} rowKey={(p) => p.id} row={(p) => (
        <Row key={p.id} href={`/pembelian/po/${p.id}`} title={p.number} subtitle={[p.supplier_name, at(p), date(p.created_at)].filter(Boolean).join(" · ")}
          trailing={d.p.money && <span className="text-sm font-medium tabular-nums text-foreground">{rp(p.total)}</span>}>{badges(p)}</Row>
      )} />
      {rest.length > SHOWN && <Pager shown={SHOWN} total={rest.length} noun="PO selesai terbaru" hint="Cari nomor PO atau pemasok untuk yang lebih lama." />}
    </ListPage>
  );
}

export default function DaftarPo(props: Props) {
  return <Suspense fallback={<ListPage pane as="section" title={TITLE} subtitle={ABOUT} state={{ kind: "loading" }} />}><Body {...props} /></Suspense>;
}
