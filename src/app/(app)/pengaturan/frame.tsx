// The settings page around every page of Pengaturan, as Volum's: the sections as a column at the left, the chosen one at the right. The
// sections are the menu's (nav.ts listedUnder), so a role sees exactly the pages it may open; here they only get an icon and a subject.
import {
  Building2, CalendarCheck, ChartColumn, Coins, FileText, HeartHandshake, LogIn, MessageSquare, Package, QrCode, ReceiptText, Settings, Sparkles, Stamp,
  Stethoscope, Store, Ticket, UserCog, Wallet,
} from "lucide-react";
import type { Role } from "../../../auth/policy";
import { listedUnder } from "../../../components/shell/nav";
import { SettingsFrame, type SettingsLink } from "../../../components/templates/settings-frame";
import { PermissionState } from "../../../components/ui/states";
import { digestSending } from "../../../lib/sending";
import type { Subject } from "../../../styles/tokens";
import { WholeColumn } from "./whole-column";

const BRANCHES = "data-cabang";
// Not in the column: parts of Data Cabang, and the two groups that only pointed at a page of the menu itself (Situs Klinik, Privasi & Data).
const PARTS = new Set(["jam-operasional", "ruang-alat", "set-situs", "set-privasi"]);
// A group that only pointed at one page is that page (data.ts MOVED sends its old address on).
const LEADS: Record<string, string> = { "set-dokumen": "/templat/dokumen" };
// Each run wears the colour of the area it sets (DESIGN.md Subjects), as the menu does.
const GROUPS: [string, Subject, Record<string, React.ReactElement>][] = [
  ["Klinik", "office", { "set-klinik": <Building2 />, [BRANCHES]: <Store />, "halaman-masuk": <LogIn />, "set-dokumen": <FileText /> }],
  ["Pelayanan", "care", { "set-layanan": <Sparkles />, "set-jadwal": <CalendarCheck />, "set-antrean": <Ticket />, "set-klinis": <Stethoscope />, "set-stok": <Package /> }],
  ["Uang", "office", { "set-uang": <Wallet />, pembayaran: <QrCode />, "set-pajak": <ReceiptText />, "set-komisi": <Coins /> }],
  ["Pesan ke pasien", "goods", { "set-komunikasi": <MessageSquare />, "set-crm": <HeartHandshake /> }],
  ["Akses dan laporan", "office", { "set-akses": <UserCog />, "matriks-persetujuan": <Stamp />, "set-laporan": <ChartColumn /> }],
];

/** The sections of a role. `active`: the menu id of the open page (nav.ts), or "data-cabang". */
export function settingsSections(role: Role, active?: string): (SettingsLink & { id: string })[] {
  const listed = listedUnder(role, "pengaturan").map(({ id, label, href }) => ({ id, label, href: LEADS[id] ?? href }));
  // One entry for the branches (AU-people-settings-34): hours, rooms and permits are tabs of a branch. Its readers are those of the opening hours (cabang/data.ts READERS).
  // Laporan holds only the daily summary: it stands here once a summary can be sent.
  const pages = listed.filter((p) => !PARTS.has(p.id) && (p.id !== "set-laporan" || digestSending() || active === p.id));
  if (listed.some((p) => p.id === "jam-operasional")) pages.push({ id: BRANCHES, label: "Data Cabang", href: "/pengaturan/cabang" });
  const known = GROUPS.flatMap(([group, subject, icons]) => Object.entries(icons).flatMap(([id, icon]) => pages.filter((p) => p.id === id).map((p) => ({ ...p, icon, group, subject: id === "set-stok" ? ("goods" as const) : subject }))));
  // A page the menu gains later still shows, at the end.
  const rest = pages.filter((p) => !known.some((k) => k.id === p.id)).map((p) => ({ ...p, icon: <Settings />, group: "Lainnya" }));
  return [...known, ...rest].map((p) => ({ ...p, active: p.id === active }));
}

/** `side`, `body`: how a wide page is used (settings-frame.tsx). */
export function PengaturanFrame({ role, active, side, body, children }: { role: Role; active?: string; side?: React.ReactNode; body?: "fill" | "pair"; children: React.ReactNode }) {
  const items = settingsSections(role, active);
  if (items.length === 0) return <>{children}{side}</>;
  return (
    <SettingsFrame label="Bagian pengaturan" items={items} side={side} body={body}>
      {children}
      <WholeColumn />
    </SettingsFrame>
  );
}

/** A page of Pengaturan this role may not open: the reason, beside the sections it does have. `page`: the menu row that names who may; `roles` where it is fewer. */
export function PengaturanRefused({ role, object, page, roles }: { role?: string; object: string; page: string; roles?: readonly Role[] }) {
  const refused = <PermissionState object={object} page={page} roles={roles} role={role} />;
  return role ? <PengaturanFrame role={role as Role}>{refused}</PengaturanFrame> : refused;
}
