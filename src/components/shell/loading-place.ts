// What the head of a page will have, read from its address while the page still loads (LoadingHead, FrameSkeleton): the way back, tabs of its own, the
// card of a record. So title and first block stand from the first picture where they stay (ADAPTIVE.md 14). tools/jump-check.cjs measures it.
import type { Role } from "../../auth/policy";
import { isAddressOf, landingFor, LIST_PAGES, menuFor, NAV, pageTabsFor, ROLE_LABEL, SAYA } from "./nav";

const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const RECORD = new RegExp(`^(.+)/${ID}(/terlambat)?$`, "i");

// Every record, form and row of a list page has the way back; a page of the menu, of the account and of the site frame has not. The rest is named.
const WAY_BACK: ReadonlySet<string> = new Set(["/saya/peran", "/saya/cabang", "/saya/klinik", "/saya/akses-vendor", "/audit/kebijakan-akses"]);
const NO_WAY_BACK: ReadonlySet<string> = new Set(["/saya", "/saya/mulai", "/hari-ini/ringkasan", "/pengaturan/cabang", "/pengaturan/cabang/jam", "/pengaturan/cabang/ruang", "/pesan/nomor", "/ringkasan/owner/cabang", "/simulasi", "/daftar-cadangan", "/templat"]);
export function hasWayBack(path: string): boolean {
  if (WAY_BACK.has(path)) return true;
  if (NO_WAY_BACK.has(path)) return false;
  const p = NAV.flatMap((g) => g.pages).find((x) => isAddressOf(x, path));
  if (p) return p.parent?.some((id) => LIST_PAGES.has(id)) ?? false;
  return !SAYA.some((x) => x.href === path) && !/^\/situs\/[^/]+$/.test(path);
}

/** Where the way back of a refused page leads: the nearest page above it that this role may open, else the role's first page. A refusal keeps the line of
 *  the way back, so the title stands where the picture before it had one. */
export function wayBackFrom(path: string, role?: string): { label: string; href: string } {
  if (!role || !Object.hasOwn(ROLE_LABEL, role)) return { label: "Halaman utama", href: "/" };
  const mine = menuFor(role as Role).flatMap((g) => g.pages);
  const at = NAV.flatMap((g) => g.pages).find((p) => isAddressOf(p, path));
  const above = mine.find((p) => at?.parent?.includes(p.id)) ?? mine.filter((p) => path.startsWith(`${p.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];
  const to = above ?? landingFor(role as Role);
  return { label: to.label, href: to.href };
}

/** Whether a bar of sibling pages will stand there, before the role is known: where most of the roles that open the page have one. */
export function hasBar(path: string): boolean {
  const roles = [...new Set(NAV.flatMap((g) => g.pages).filter((p) => isAddressOf(p, path)).flatMap((p) => p.roles))];
  const bars = roles.filter((r) => {
    const at = menuFor(r).flatMap((g) => g.pages).find((p) => isAddressOf(p, path));
    return at && pageTabsFor(r, at.id).length > 0;
  });
  return bars.length * 2 > roles.length;
}

// Its views, or its neighbours where the role has no shared bar. Finance has Utang alone, and the manager Pemakaian Bahan. A refused role keeps the
// place too: the first picture does not know the role, so the refusal would move up.
const OWN_TABS = /^\/(daftar-cadangan|hari-ini|otomasi|permintaan|persetujuan|piutang|jadwal(\/daftar|\/online)?|laporan\/(laba-cabang|paket|pasien-hilang|perawatan|stok(\/pemakaian)?)|pesan(\/nomor|\/templat)?|pembelian\/(pemasok|penerimaan|po|retur|utang)|stok\/(batch|depot|item|kartu|opname))$/;
const ALONE: Readonly<Record<string, string>> = { finance: "/pembelian/utang", manager: "/laporan/stok/pemakaian" };
export const hasOwnTabs = (path: string, role?: string) => OWN_TABS.test(path) && !(role && ALONE[role] === path);

export type RecordHead = { person: boolean; facts: boolean };
const PERSON_FACTS = ["/cek-online", "/jadwal", "/kasir/paket-saldo", "/kasir/tutup", "/keluhan", "/keluhan/telepon", "/lead", "/pemeriksaan", "/piutang", "/piutang/refund", "/staf", "/templat/surat"];
const PERSON = ["/jadwal/terlambat", "/pasien", "/permintaan", "/persetujuan-tindakan", "/ruang", "/situs/dokter"];
const THING_FACTS = ["/keluhan/insiden", "/layanan", "/pembelian/pemasok", "/pembelian/penerimaan", "/pembelian/po", "/pembelian/transfer", "/pembelian/utang", "/persetujuan", "/privasi/permintaan", "/stok/item"];
const THING = ["/katalog", "/katalog/harga-cabang", "/keuangan/biaya", "/komisi/batch", "/logbook/alat", "/saya/permintaan", "/stok/opname"];
/** The card at the head of a record; undefined where the page has a plain title. */
export function recordHead(path: string): RecordHead | undefined {
  const m = RECORD.exec(path);
  const at = m ? m[1] + (m[2] ?? "") : "";
  const person = PERSON_FACTS.includes(at) || PERSON.includes(at);
  return person || THING_FACTS.includes(at) || THING.includes(at) ? { person, facts: PERSON_FACTS.includes(at) || THING_FACTS.includes(at) } : undefined;
}

// The lists whose record stands beside them on a wide page (the folders with a slot `@daftar`): there the head is that of the list.
const BESIDE = /^\/(keluhan|keluhan\/insiden|keuangan\/biaya|lead|pembelian\/po|pembelian\/utang|permintaan|persetujuan|piutang|privasi\/calon-pasien|privasi\/permintaan|saya\/permintaan|staf|templat\/surat)$/;
export function listBeside(path: string): string | undefined {
  const m = RECORD.exec(path);
  return m && !m[2] && BESIDE.test(m[1]) ? m[1] : undefined;
}
