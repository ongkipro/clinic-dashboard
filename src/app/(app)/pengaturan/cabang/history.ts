// The lines of Riwayat (branch_history, 0588): what became different, before and after, in the words of the page. No server imports: the test reads it.
import type { BranchChange, Left } from "../../../../modules/org/branches/branches";
import { DAYS, DEVICE_LABEL, ROOM_LABEL, TZ_LABEL } from "./labels";

const FIELD: Record<string, string> = {
  name: "Nama cabang", code: "Kode", timezone: "Zona waktu", address: "Alamat", whatsapp_number: "Nomor WhatsApp", map_url: "Tautan peta", licence_number: "Nomor izin", nib: "NIB",
  facility_code: "Kode fasyankes", satusehat_org_id: "ID organisasi SATUSEHAT", responsible_staff: "Penanggung jawab", publish_from: "Tayang mulai", publish_until: "Tayang sampai", closes_on: "Hari terakhir buka",
};
export type ChangeLine = { what: string; before?: string; after?: string; note?: string };
type Row = Record<string, string | boolean | null>;
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const words = (k: string, v: unknown) => (v === null || v === undefined ? "kosong" : /^(publish_|closes_)/.test(k) ? day(String(v)) : k === "timezone" ? TZ_LABEL[String(v)] ?? String(v) : String(v));
const closure = (c: Row) => `Libur ${day(String(c.date))}${c.from ? ` ${c.from}–${c.until}` : ""} (${c.reason})`;

export function changeLines(section: string, changes: readonly BranchChange[] | null): ChangeLine[] {
  const own = changes ?? [];
  if (section === "hours") return own.map((c) => ({ what: DAYS[Number(c.key)] ?? c.key, before: c.before ? String(c.before) : "tutup", after: c.after ? String(c.after) : "tutup" }));
  if (section === "closures") return own.map((c) => ({ what: closure((c.after ?? c.before) as Row), note: c.after ? "ditambahkan" : "dihapus" }));
  if (section === "services") {
    const names = (side: "before" | "after") => own.filter((c) => c[side] && !c[side === "before" ? "after" : "before"]).map((c) => String(c[side])).sort((a, b) => a.localeCompare(b, "id"));
    const said = (list: string[], note: string): ChangeLine[] => (list.length === 0 ? [] : [{ what: list.length > 5 ? `${list.slice(0, 5).join(", ")} dan ${list.length - 5} lainnya` : list.join(", "), note }]);
    return [...said(names("after"), "ditambahkan"), ...said(names("before"), "dilepas")];
  }
  if (section === "rooms" || section === "devices") {
    const kind = section === "rooms" ? ROOM_LABEL : DEVICE_LABEL;
    return own.flatMap((c): ChangeLine[] => {
      const [b, a] = [c.before as Row | null, c.after as Row | null];
      if (!b || !a) return [{ what: String((a ?? b)?.name), note: a ? "ditambahkan" : "dihapus" }];
      return [
        ...(b.name !== a.name ? [{ what: "Nama", before: String(b.name), after: String(a.name) }] : []),
        ...(b.kind !== a.kind ? [{ what: `Jenis ${a.name}`, before: kind[String(b.kind)] ?? String(b.kind), after: kind[String(a.kind)] ?? String(a.kind) }] : []),
        ...(b.active !== a.active ? [{ what: String(a.name), note: a.active ? "diaktifkan" : "dinonaktifkan" }] : []),
        ...((b.satusehat ?? null) !== (a.satusehat ?? null) ? [{ what: `ID lokasi SATUSEHAT ${a.name}`, before: words("", b.satusehat), after: words("", a.satusehat) }] : []),
      ];
    });
  }
  return own.map((c) => ({ what: FIELD[c.key] ?? c.key, before: words(c.key, c.before), after: words(c.key, c.after) }));
}

const LEFT_WORDS: Record<Left["kind"], [(n: number) => string, string]> = {
  appointments: [(n) => `${n} janji temu belum selesai`, "/jadwal/daftar"], visits: [(n) => `${n} kunjungan belum ditutup`, "/antrean"], cash: [(n) => `${n} kas belum ditutup`, "/kasir/tutup"],
  stock: [(n) => `Stok ${n} barang masih ada`, "/stok"], transfers: [(n) => `${n} kiriman antar cabang di jalan`, "/pembelian/transfer"], orders: [(n) => `${n} pembelian belum selesai`, "/pembelian/po"],
  deposits: [(n) => `${n} DP booking masih dipegang`, "/jadwal/daftar"], refunds: [(n) => `${n} refund belum selesai`, "/piutang"],
  money: [() => "Uang tunai masih tercatat di kas kecil, laci, atau setoran. Setor dulu ke bank", "/keuangan/kas-kecil"],
  waitlist: [(n) => `${n} pasien di daftar tunggu`, "/jadwal/tunggu"], receivables: [(n) => `${n} piutang belum lunas, tetap bisa ditagih`, "/piutang"],
  staff: [(n) => `${n} staf masih ditugaskan di cabang ini`, "/staf"],
};
/** `opens`: may this role open the page? */
export const leftLines = (left: readonly Left[], opens: (href: string) => boolean) => left.map((l) => {
  const [say, href] = LEFT_WORDS[l.kind];
  return { text: say(l.n) + (l.after > 0 ? `, ${l.after} sesudah hari terakhir` : ""), stops: l.stops, ...(opens(href) ? { href } : {}) };
});
