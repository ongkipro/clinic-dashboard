// The rows behind the figures of Ringkasan Audit (ADAPTIVE.md section 13): the first ones of each list of Audit Internal for this month, through
// that page's reader, so a row here is a row there. No patient name (data.ts never reads one). Branches come from the reader too.
import { type HomeList, HomeLists } from "../../../../components/dashboard/rows-card";
import type { AuditInternalData } from "../../audit/internal/data";
import { AUDIT_DETAIL_PATH, formatDateTime, rp } from "../../audit/internal/labels";

const at = AUDIT_DETAIL_PATH;
const off = (n: number, text: string) => `${n < 0 ? "Kurang" : "Lebih"} ${text}`;

export function AuditLists({ d }: { d: AuditInternalData }) {
  // as the figure counts them: given, on a bill that still stands
  const discounts = d.manualDiscounts.filter((x) => x.discount > 0 && x.invoice_state === "issued");
  const lists: HomeList[] = [
    { id: "ra-diskon", title: "Diskon manual", href: `${at}#diskon-manual`, rows: discounts.map((x) => ({ key: x.line_id, href: `/kasir/${x.invoice_id}`, title: x.invoice_number ?? "Tanpa nomor", subtitle: [rp(x.discount), x.branch.name, formatDateTime(x.issued_at)].join(" · ") })) },
    { id: "ra-batal", title: "Tagihan batal", href: `${at}#void`, rows: d.voids.map((x) => ({ key: x.id, href: `/kasir/${x.id}`, title: x.number ?? "Tanpa nomor", subtitle: [rp(x.total), x.branchName, formatDateTime(x.voidedAt)].join(" · ") })) },
    { id: "ra-kas", title: "Hitungan kas berselisih", href: `${at}#selisih-kas`, rows: d.cashVariances.filter((x) => !x.replaced).map((x) => ({ key: x.id, href: `/kasir/tutup/${x.shiftId}`, title: off(x.difference, rp(Math.abs(x.difference))), subtitle: [x.branchName, `Hitungan ke-${x.seq}`, formatDateTime(x.countedAt)].join(" · ") })) },
    { id: "ra-stok", title: "Selisih stok", href: `${at}#selisih-stok`, rows: d.stockVariances.map((x) => ({ key: `${x.countId}-${x.batchNo}-${x.itemName}`, href: `/stok/opname/${x.countId}`, title: x.itemName, subtitle: [off(x.difference, `${Math.abs(x.difference)} ${x.unit}`), x.branchName, formatDateTime(x.countedAt)].join(" · ") })) },
    { id: "ra-hapus-buku", title: "Hapus buku piutang", href: `${at}#writeoff`, rows: d.writeOffs.map((x) => ({ key: x.id, href: null, title: rp(x.amount), subtitle: [x.branchName, x.ownerSelf ? "Diputuskan Owner" : "Lewat persetujuan", formatDateTime(x.createdAt)].join(" · ") })) },
  ];
  return <HomeLists lists={lists} />;
}
