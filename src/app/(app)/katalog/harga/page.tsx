// Daftar Harga (/katalog/harga, B-06): what a treatment, product or package costs at a branch today, for the front office, CS and BC.
// Read only: prices are set in Katalog & Harga and Harga Cabang.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect, branchHref } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { CopyText } from "../../../../components/ui/copy-text";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { minDp } from "../../layanan/paket/model";
import { KIND_LABEL, rupiah } from "../labels";
import { AskBranch } from "../../pembelian/frame";
import { loadPriceList, type PriceLine } from "./data";

export const metadata: Metadata = { title: "Daftar Harga" };
const TITLE = "Daftar Harga";
const PATH = "/katalog/harga";
const KINDS = Object.entries(KIND_LABEL).filter(([k]) => k !== "material");

const NOT_HERE = "Belum dilayani di cabang ini";
const EMPTY = "Belum bisa dijual, isi paket belum diatur";
const notYet = (r: PriceLine) => (r.empty ? EMPTY : r.offered ? null : NOT_HERE);
const kindText = (r: PriceLine) => (r.kind === "package" && r.validityDays ? `${KIND_LABEL[r.kind]} · berlaku ${r.validityDays} hari` : KIND_LABEL[r.kind]);
// The down payment is counted from the price at the branch, as the cashier does.
function deposit(r: PriceLine): string | null {
  if (r.kind === "package") { const dp = minDp(r.price.now, r.minDpPct); return dp === null ? null : `${rupiah(dp)} (${r.minDpPct}%)`; }
  return r.bookingDpEnabled && r.bookingDpAmount ? rupiah(r.bookingDpAmount) : null;
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadPriceList(typeof q.cabang === "string" ? q.cabang : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "daftar harga", page: PATH, role: p.role }} />;
  if (p.kind === "choose") return <ListPage title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/katalog/harga" ask="Cabang mana yang ditanyakan?" about="Halaman ini menampilkan harga satu cabang." /></ListPage>;
  if (p.kind === "no-branch") return <ListPage title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif.", unblock: "Harga tampil setelah klinik punya cabang." }} />;
  const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: p.branch.timezone });
  const kind = typeof q.jenis === "string" && KINDS.some(([k]) => k === q.jenis) ? q.jenis : undefined;
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const picked = typeof q.cabang === "string" ? p.branch.id : "";
  const rows = p.rows.filter((r) => (!kind || r.kind === kind) && (!cari || `${r.name} ${r.code}`.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id"))));
  const next = (r: PriceLine) => (r.price.next ? `mulai ${day.format(r.price.next.effectiveFrom)}: ${rupiah(r.price.next.price ?? r.normalPrice)}` : null);
  const none = p.rows.length === 0;
  // The official price only, for a chat: no promo, and nothing the branch cannot sell yet.
  const sold = rows.filter((r) => !notYet(r));
  const text = [`Harga di ${p.branch.name}, ${day.format(new Date())}`, ...sold.map((r) => `${r.name}: ${rupiah(r.price.now)}`), "", "Harga bisa berubah."].join("\n");
  const columns: [DataColumn<PriceLine>, ...DataColumn<PriceLine>[]] = [
    { id: "item", label: "Item", cell: (r) => <span className="grid justify-items-start gap-1"><ItemCell name={r.name} code={r.code} />{notYet(r) && <StatusBadge tone="neutral">{notYet(r)!}</StatusBadge>}</span> },
    { id: "jenis", label: "Jenis", cell: kindText },
    { id: "harga", label: "Harga di cabang ini", numeric: true, cell: (r) => (
      // what few rows have stands under the price, not in a column that is empty for the rest; a price that cannot be charged yet is quiet
      <span className="grid gap-0.5"><span className={notYet(r) ? "text-muted-foreground" : "font-semibold"}>{rupiah(r.price.now)}</span>
        {[r.price.now !== r.normalPrice && `harga normal ${rupiah(r.normalPrice)}`, deposit(r) && `DP minimal ${deposit(r)}`, next(r)].filter(Boolean).map((x) => <span key={String(x)} className="text-xs text-muted-foreground">{x}</span>)}
      </span>
    ) },
  ];
  return (
    <ListPage noun="item"
      title={TITLE}
      subtitle={`Harga hari ini di ${p.branch.name}. Promo dan diskon dihitung di kasir.`}
      actionSlot={sold.length > 0 ? <CopyText text={text} name={cari || kind ? "harga yang tampil" : "daftar harga"} /> : undefined}
      branch={none ? undefined : <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path={PATH} keep={{ jenis: kind, cari }} />}
      filters={none ? undefined : [{ label: "Semua", href: branchHref(PATH, picked, { cari }), active: !kind }, ...KINDS.map(([k, label]) => ({ label, href: branchHref(PATH, picked, { cari, jenis: k }), active: kind === k }))]}
      search={none ? undefined : { name: "cari", label: "Cari nama atau kode", value: cari || undefined, action: PATH, keep: { ...(kind && { jenis: kind }), ...(picked && { cabang: picked }) } }}
      state={none ? { kind: "empty", art: <RakKosongScene />, message: "Belum ada layanan, produk, atau paket yang bisa dijual." }
        : rows.length === 0 ? { kind: "filtered-empty", message: cari ? `Tidak ada item yang cocok dengan "${cari}".` : `Tidak ada item jenis ${KIND_LABEL[kind!]}.`, clearHref: branchHref(PATH, picked) }
          : { kind: "rows" }}
    >
      <TableOrRows label="Layanan, produk, dan paket" columns={columns} rows={rows} rowKey={(r) => r.itemId} row={(r) => {
        const dp = deposit(r);
        const change = next(r);
        return (
          <li key={r.itemId} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-[16px] py-3">
            <div className="min-w-0 flex-[1_1_9rem]">
              <ItemCell name={r.name} code={[kindText(r), notYet(r)?.toLowerCase(), dp && `DP minimal ${dp}`, r.price.now !== r.normalPrice && `harga normal ${rupiah(r.normalPrice)}`, change && `Harga ${change}`].filter(Boolean).join(" · ")} />
            </div>
            <span className="ml-auto text-sm font-semibold tabular-nums">{rupiah(r.price.now)}</span>
          </li>
        );
      }} />
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat daftar harga" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
