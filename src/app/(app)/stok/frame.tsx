// Shared page frame of Stok (UX-11): the not-ok states, the way to the other Stok pages, the cells its tables repeat and the recall trace of a
// batch. The branch comes from shell/branch-select.
import { ArrowLeftRight, Boxes, CalendarClock, ClipboardCheck, Warehouse } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Role } from "../../../auth/policy";
import { SectionCard, type SectionCardProps } from "../../../components/dashboard/section-card";
import { besideTabs, pageTabsFor } from "../../../components/shell/nav";
import { PilihCabangScene } from "../../../components/art/scenes";
import type { HeaderLink } from "../../../components/templates/header-menu";
import { ListPage, type ListPageProps } from "../../../components/templates/templates";
import { Disclosure } from "../../../components/ui/disclosure";
import { PermissionState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { RecallTrace } from "../../../modules/pharmacy/pharmacy";
import { BATCH_STATE, qty, READERS, SEGMENTS, when } from "./labels";

type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
// Every stock reader (labels READERS) may open the other pages, also those outside its menu, so a refusal there names the readers.
const MENU_IS_GATE = new Set(["/stok/golongan", "/stok/nilai", "/stok/pemusnahan", "/stok/penarikan", "/stok/sampel"]);
// page: the list the page belongs to. art: the four list pages of ART-PLACEMENT show the scene for "no branch chosen".
export function NotOkState({ d, title, page, art = false }: { d: NotOk; title: string; page: string; art?: boolean }) {
  if (d.kind === "redirect") redirect(d.to);
  // a role that uses other Stok pages is refused this one only
  if (d.kind === "forbidden") return <PermissionState title={title} object={d.role && READERS.has(d.role) ? `halaman ${title}` : "stok"} page={page} role={d.role} roles={MENU_IS_GATE.has(page) ? undefined : [...READERS] as Role[]} />;
  if (d.kind === "not-found") return <ListPage as="section" title={title} state={{ kind: "empty", message: "Data tidak ditemukan di cabang ini.", action: "Buka Daftar", actionHref: page }} />;
  return <ListPage as="section" title={title} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang", art: art ? <PilihCabangScene /> : undefined }} />;
}

export const wideRole = (role: string) => !["manager", "pharmacist"].includes(role);
export const branchQ = (role: string, branch: string) => (wideRole(role) ? `?cabang=${branch}` : "");
export const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
export const link = "inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center font-medium text-primary no-underline hover:underline [overflow-wrap:anywhere]";

/** One titled card of a page with more than one list, with the padding of ListPage's own list card. */
export const Section = (p: SectionCardProps) => <SectionCard {...p} className={`min-[1180px]:[--card-pad:1.5rem] ${p.className ?? ""}`} />;

/** A table value with a quiet second line. */
export const Two = ({ a, b }: { a: string; b?: string | null }) => (
  <span className="grid min-w-0"><span>{a}</span>{b && <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{b}</span>}</span>
);

/** A table value with its badge above a link or a quiet reason; it follows the text direction of its cell (right on a phone, left in the table). */
export const Badged = ({ badge, children }: { badge: React.ReactNode; children?: React.ReactNode }) => (
  <><span className="block">{badge}</span>{children && <span className="mt-1 block">{children}</span>}</>
);

/** How long a registration number still holds (0388): nothing above 90 days. */
export function UntilBadge({ days }: { days: number | null }) {
  if (days === null || days > 90) return null;
  return days < 0 ? <StatusBadge tone="danger">Izin edar berakhir</StatusBadge> : <StatusBadge tone={days <= 30 ? "danger" : "warning"}>{days === 0 ? "Berakhir hari ini" : `${days} hari lagi`}</StatusBadge>;
}

/** Where a waiting request is followed: its proposer in Permintaan Saya, whoever may decide it in Persetujuan, nobody else. */
type Asked = { id: string | null; own: string[]; decides: boolean };
export function approvalLink({ id, own, decides }: Asked): { label: string; href: string } | null {
  if (!id) return null;
  if (own.includes(id)) return { label: "Lihat di Permintaan Saya", href: `/saya/permintaan/${id}` };
  return decides ? { label: "Tinjau di Persetujuan", href: `/persetujuan/${id}` } : null;
}
export function ApprovalLink(p: Asked) {
  const to = approvalLink(p);
  return to ? <Link href={to.href} className={link}>{to.label}</Link> : <>Menunggu keputusan</>;
}

// The other Stok pages a role may open. The shared tab bar shows those of its menu; what it reaches outside its menu are links in the page
// head, so no second row of tabs stands under the first. On a page outside the menu the role sees that same bar with this page as its last
// tab, so the tabs never change under its hand; a role without any Stok tab bar gets them all as tabs.
const PAGE: Record<string, { id: string; icon: React.ReactNode }> = {
  item: { id: "master-item", icon: <Boxes /> }, kartu: { id: "kartu-stok", icon: <ArrowLeftRight /> }, batch: { id: "batch", icon: <CalendarClock /> },
  opname: { id: "opname", icon: <ClipboardCheck /> }, depot: { id: "depot", icon: <Warehouse /> },
};
export const otherPages = (role: string, active: string, branch: string, own: HeaderLink[] = []): Pick<ListPageProps, "tabs" | "secondary"> => {
  const q = wideRole(role) ? `?cabang=${branch}` : "";
  const id = PAGE[active].id;
  const all = [...SEGMENTS(active, q), ...(active === "depot" ? [{ label: "Gudang & Depot", href: `/stok/depot${q}`, active: true }] : [])];
  const inMenu = pageTabsFor(role as Role, id).length > 0;
  const bar = inMenu ? [] : ["kartu-stok", "peringatan-stok"].map((p) => pageTabsFor(role as Role, p)).find((b) => b.length > 0) ?? [];
  if (!inMenu && bar.length === 0) return { tabs: all, secondary: own };
  const path = (href: string) => href.split("?")[0];
  const head = (inMenu ? besideTabs(role, id, all) : all).filter((s) => !s.active && !bar.some((b) => b.href === path(s.href)));
  return {
    tabs: inMenu ? undefined : [...bar.map(({ label, href }) => ({ label, href, active: false })), ...all.filter((s) => s.active)],
    secondary: [...own, ...head.map(({ label, href }) => ({ label, href, icon: PAGE[path(href).slice("/stok/".length)]?.icon }))],
  };
};
/** Whether another Stok page is already a tab of this one for the role; if so the page head does not repeat it. */
export const isTab = (role: string, id: string, other: string) => pageTabsFor(role as Role, id).some((t) => t.id === other);

const ROOM_BASIS = { consumed: "dipakai", estimated: "dipakai (perkiraan, tanpa batch)", issued: "dikeluarkan ke ruang, belum dicatat dipakai" } as const;

// PR-18 recall trace (audit E2-03; GAP-11): the handed dispensings of a recalled batch, the patients it reached in a treatment
// room (used, or issued to the room and not yet recorded as used) and its hold history. Only the pharmacist opens a dispensing.
export function RecallRecipients({ trace, linkDispensing }: { trace: RecallTrace; linkDispensing: boolean }) {
  const unit = trace.item.unit;
  const total = trace.dispensed.length + trace.room.length;
  return (
    <Disclosure open summary={`Penerima batch ini (${total})`} className="rounded-[var(--radius-field)] border border-destructive/25 bg-card px-3 py-1">
      <div className="grid min-w-0 gap-3 pb-2">
        {total === 0 && <p className="m-0 text-sm text-muted-foreground">Batch ini belum pernah diserahkan ke pasien atau dipakai di ruang tindakan.</p>}
        {trace.dispensed.length > 0 && (
          <ul aria-label={`Penerima batch ${trace.batch_no}`} className="m-0 grid min-w-0 list-none gap-1 p-0">
            {trace.dispensed.map((x) => {
              const text = `${x.patient.name}${x.patient.mrn ? ` · ${x.patient.mrn}` : ""} · ${qty(x.quantity, unit)} · diserahkan ${when(x.handed_at)}`;
              return (
                <li key={x.dispensing_id} className="min-w-0 text-sm [overflow-wrap:anywhere]">
                  {linkDispensing ? <Link href={`/apotek/serahkan/${x.dispensing_id}`} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary">{text}</Link> : text}
                </li>
              );
            })}
          </ul>
        )}
        {trace.room.length > 0 && (
          <div className="grid min-w-0 gap-1">
            <p className="m-0 text-xs font-semibold text-muted-foreground">Ruang tindakan</p>
            <ul aria-label={`Pasien ruang tindakan batch ${trace.batch_no}`} className="m-0 grid min-w-0 list-none gap-1 p-0">
              {trace.room.map((x) => (
                <li key={`${x.request_id}-${x.basis}`} className="min-w-0 text-sm [overflow-wrap:anywhere]">
                  {`${x.patient.name}${x.patient.mrn ? ` · ${x.patient.mrn}` : ""} · ${qty(x.quantity, unit)} · ${ROOM_BASIS[x.basis]} ${when(x.at)}${Number(x.returned) > 0 ? ` · ${qty(x.returned, unit)} dikembalikan` : ""}`}
                </li>
              ))}
            </ul>
          </div>
        )}
        {trace.holds.length > 0 && (
          <div className="grid min-w-0 gap-1">
            <p className="m-0 text-xs font-semibold text-muted-foreground">Riwayat status batch</p>
            <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
              {trace.holds.map((h, i) => (
                <li key={`${h.at}-${i}`} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {`${BATCH_STATE[h.to]?.label ?? h.to} · ${h.reason} · ${when(h.at)}`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Disclosure>
  );
}
