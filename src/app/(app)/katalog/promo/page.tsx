// Promo Berlaku (/katalog/promo, q-market-2): what runs at a branch today and under which conditions, for the front office, CS and BC.
// Never an advertisement (Permenkes 1787/2010 Pasal 5): there is no text to copy and nothing here reaches the public site.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect, branchHref } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import type { PromoOffer } from "../../../../modules/promo/offers";
import { promoConditions, promoValue } from "../../../../modules/promo/terms";
import { AskBranch } from "../../pembelian/frame";
import { loadRunning } from "./data";

export const metadata: Metadata = { title: "Promo Berlaku" };
const TITLE = "Promo Berlaku";
const PATH = "/katalog/promo";
const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
// A platform's voucher has no end and no quota of its own: the database fills in 31 Dec 2099 and a million uses (0529), which is no fact for the desk.
const until = (o: PromoOffer) => (o.valid_to >= "2099" ? "Tanpa batas waktu" : `Sampai ${day.format(new Date(`${o.valid_to.slice(0, 10)}T00:00:00Z`))}`);
const left = (o: PromoOffer) => (o.valid_to >= "2099" && o.left > 900_000 ? "Tanpa batas" : new Intl.NumberFormat("id-ID").format(o.left));
const terms = (o: PromoOffer) => [...promoConditions(o), o.per_patient_limit ? `paling banyak ${o.per_patient_limit} kali per pasien` : ""].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase());
const items = (o: PromoOffer) => (o.items ?? []).join(", ") || "Item sudah tidak dijual";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadRunning(typeof q.cabang === "string" ? q.cabang : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "promo yang berlaku", page: PATH, role: p.role }} />;
  if (p.kind === "choose") return <ListPage title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/katalog/promo" ask="Cabang mana yang ditanyakan?" about="Halaman ini menampilkan promo satu cabang." /></ListPage>;
  if (p.kind === "no-branch") return <ListPage title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif.", unblock: "Promo tampil setelah klinik punya cabang." }} />;
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const picked = typeof q.cabang === "string" ? p.branch.id : "";
  const find = cari.toLocaleLowerCase("id");
  const rows = find ? p.offers.filter((o) => `${o.code} ${items(o)}`.toLocaleLowerCase("id").includes(find)) : p.offers;
  const none = p.offers.length === 0;
  const columns: [DataColumn<PromoOffer>, ...DataColumn<PromoOffer>[]] = [
    { id: "kode", label: "Kode", cell: (o) => <ItemCell name={o.code} code={until(o)} /> },
    { id: "potongan", label: "Potongan", cell: (o) => promoValue(o) },
    { id: "syarat", label: "Syarat", cell: (o) => terms(o) || "Tanpa syarat" },
    { id: "item", label: "Berlaku untuk", cell: (o) => <span className="[overflow-wrap:anywhere]">{items(o)}</span> },
    { id: "sisa", label: "Sisa kuota", numeric: true, cell: left },
  ];
  return (
    <ListPage noun="promo"
      title={TITLE}
      subtitle={`Kode yang bisa dipakai hari ini di ${p.branch.name}. Kasir memilihnya saat membuat tagihan. Sebutkan hanya saat pasien bertanya, jangan diiklankan.`}
      branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path={PATH} keep={{ cari }} />}
      search={none ? undefined : { name: "cari", label: "Cari kode atau item", value: cari || undefined, action: PATH, keep: picked ? { cabang: picked } : {} }}
      state={none ? { kind: "empty", message: `Tidak ada promo yang berlaku hari ini di ${p.branch.name}.` }
        : rows.length === 0 ? { kind: "filtered-empty", message: `Tidak ada promo yang cocok dengan "${cari}".`, clearHref: branchHref(PATH, picked) }
          : { kind: "rows" }}
    >
      <TableOrRows label="Promo yang berlaku" columns={columns} rows={rows} rowKey={(o) => o.code} row={(o) => (
        <li key={o.code} className="grid min-w-0 gap-1 px-[16px] py-3">
          <ItemCell name={`${o.code} · ${promoValue(o)}`} code={[terms(o), until(o), left(o) === "Tanpa batas" ? "" : `sisa ${left(o)}`].filter(Boolean).join(" · ")} />
          <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{items(o)}</span>
        </li>
      )} />
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat promo" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
