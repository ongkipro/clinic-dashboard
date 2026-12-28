// Kode Promo copy: the newest version's terms, one fact per column.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { PromoCodeRow } from "../../../../modules/promo/promo";
import { promoConditions, promoValue } from "../../../../modules/promo/terms";
import type { Named } from "./data";

export const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "");
const fmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const day = (d: string) => fmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
const todayJakarta = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

export function promoFacts(p: PromoCodeRow, items: Named[], branches: Named[], today = todayJakarta()) {
  const v = p.versions[0];
  const ended = !!v && v.valid_to.slice(0, 10) < today;
  const status: { tone: StatusTone; label: string } = ended ? { tone: "neutral", label: "Berakhir" } : p.active ? { tone: "success", label: "Aktif" } : { tone: "neutral", label: "Nonaktif" };
  const given = p.versions.reduce((s, x) => s + Number(x.discount_given), 0);
  if (!v) return { status, given, discount: "Belum tercatat", terms: "", items: "Belum tercatat", where: "Belum tercatat", period: "Belum tercatat" };
  const names = v.item_ids.map((id) => items.find((s) => s.id === id)?.name ?? "Item nonaktif atau obat");
  return {
    status,
    given,
    discount: promoValue(v),
    terms: [...promoConditions(v), v.per_patient_limit ? `paling banyak ${v.per_patient_limit} kali per pasien` : ""].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase()),
    items: names.length > 2 ? `${names.slice(0, 2).join(", ")}, dan ${names.length - 2} item lain` : names.join(", "),
    where: v.branch_ids.length === 0 ? "Semua cabang" : v.branch_ids.map((id) => branches.find((b) => b.id === id)?.name ?? "Cabang lain").join(", "),
    period: `${day(v.valid_from)} – ${day(v.valid_to)}`,
  };
}
