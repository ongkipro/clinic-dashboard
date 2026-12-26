// Harga Cabang (UX-25 branch price tab, PR-42, T-035): every sellable item with its normal price and,
// per branch, the price today and the next scheduled change. Every member reads; the Owner opens an
// item to change it. Filter by branch, search by name or code.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect, branchHref } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage, Row } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { BranchSummary, PriceBranch } from "../../../../modules/catalog/prices/prices";
import { KIND_LABEL, rupiah } from "../labels";
import { RefusedPage } from "../page-parts";
import { type ListRow, loadPrices } from "./data";

export const metadata: Metadata = { title: "Harga Cabang" };

const day = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: tz }).format(d);
const nextText = (s: BranchSummary, b: PriceBranch) => (s.next ? `mulai ${day(s.next.effectiveFrom, b.timezone)}: ${s.next.price === null ? "harga normal" : rupiah(s.next.price)}` : null);
const PATH = "/katalog/harga-cabang";
const itemHref = (r: ListRow) => `${PATH}/${r.item.itemId}`;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadPrices();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Harga Cabang" object="harga cabang" page="/katalog" />;
  const branch = p.branches.find((b) => b.id === q.cabang) ?? null;
  const shown = branch ? [branch] : p.branches;
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const of = (r: ListRow, b: PriceBranch) => r.branches.find((s) => s.branchId === b.id)!;
  // What differs from the normal price, now or soon, stands first: most items simply follow it.
  const special = (r: ListRow) => shown.some((b) => of(r, b).overridden || of(r, b).next);
  const rows = p.rows.filter(({ item }) => !cari || `${item.name} ${item.code}`.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id")))
    .sort((a, b) => Number(special(b)) - Number(special(a)));
  // One column per branch: the price today (quiet where it follows the normal price) and the next scheduled change.
  const columns: [DataColumn<ListRow>, ...DataColumn<ListRow>[]] = [
    { id: "item", label: "Item", fill: true, cell: (r) => <ItemCell href={itemHref(r)} name={r.item.name} code={`${KIND_LABEL[r.item.kind]} · ${r.item.code}`} /> },
    { id: "normal", label: "Harga normal", numeric: true, cell: (r) => rupiah(r.item.normalPrice) },
    ...shown.map((b): DataColumn<ListRow> => ({
      id: b.id, label: b.name, numeric: true,
      cell: (r) => {
        const s = of(r, b), next = nextText(s, b);
        return (
          <span className="grid gap-0.5">
            {s.overridden ? <span className="font-semibold">{rupiah(s.now)}</span> : <span className="text-muted-foreground">Normal</span>}
            {next && <span className="text-xs text-warning">{next}</span>}
          </span>
        );
      },
    })),
  ];
  const none = p.rows.length === 0;
  return (
    <ListPage noun="harga"
      title="Harga Cabang"
      subtitle={p.canEdit ? "Harga tiap item per cabang. Pilih item untuk mengubah harganya." : "Harga tiap item per cabang. Hanya Owner yang dapat mengubahnya."}
      back={{ label: "Produk & Bahan", href: "/katalog" }}
      branch={none ? undefined : <BranchSelect ctx={p.ctx} branches={p.branches} active={branch?.id ?? ""} path={PATH} keep={{ cari }} all />}
      search={none ? undefined : { name: "cari", label: "Cari nama atau kode", value: cari || undefined, action: PATH, keep: branch ? { cabang: branch.id } : undefined }}
      state={
        none ? { kind: "empty", message: "Belum ada item aktif di Katalog. Aktifkan item dulu, lalu atur harga cabangnya di sini." }
          : rows.length === 0 ? { kind: "filtered-empty", message: `Tidak ada item yang cocok dengan "${cari}".`, clearHref: branchHref(PATH, branch?.id ?? "") }
            : { kind: "rows" }
      }
    >
      <TableOrRows label="Harga per item" columns={columns} rows={rows} rowKey={(r) => r.item.itemId} wide={shown.length > 2} from={shown.length > 4 ? "104em" : undefined} row={(r) => {
        const lines = shown.map((b) => of(r, b));
        const overridden = lines.filter((s) => s.overridden).length;
        const next = lines.filter((s) => s.next).length;
        const one = branch ? nextText(lines[0], branch) : null;
        return (
          <Row
            key={r.item.itemId}
            href={itemHref(r)}
            title={r.item.name}
            subtitle={`${KIND_LABEL[r.item.kind]} · ${r.item.code}${branch && lines[0].overridden ? ` · harga normal ${rupiah(r.item.normalPrice)}` : ""}`}
            trailing={<span className="font-semibold tabular-nums">{rupiah(branch ? lines[0].now : r.item.normalPrice)}</span>}
          >
            {(overridden > 0 || next > 0) && (
              <div className="flex flex-wrap gap-2">
                {overridden > 0 && <StatusBadge tone="neutral">{branch ? "Harga khusus" : `Harga khusus di ${overridden} cabang`}</StatusBadge>}
                {next > 0 && <StatusBadge tone="warning">{one ? `Harga ${one}` : `${next} perubahan terjadwal`}</StatusBadge>}
              </div>
            )}
          </Row>
        );
      }} />
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat harga cabang" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
