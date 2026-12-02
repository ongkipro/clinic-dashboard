"use client";
// Clinic app shell (PR-86, NAV-1–NAV-3, NAV-7, Hybrid shadcn/ui Admin Dashboard).
// Compact (< 700 px): slim top bar + content + glass bottom tab bar (4 role tabs + Menu).
// Regular (>= 700 px): collapsible 256 px / 48 px icon-rail sidebar + 64 px top header
// with branch switcher, breadcrumb, command palette (Ctrl/⌘+K), quick actions, and user menu.
import {
  ArrowLeftRight,
  BedDouble,
  Bell,
  Boxes,
  Building2,
  CalendarDays,
  ChartColumn,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  CircleUser,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FilePen,
  Globe,
  HandCoins,
  Landmark,
  LayoutDashboard,
  ListTodo,
  LogOut,
  Megaphone,
  Menu as MenuIcon,
  MessageCircle,
  MessageSquareWarning,
  Package,
  PackageCheck,
  PanelLeft,
  Percent,
  Pill,
  Pin,
  PinOff,
  Plug,
  Plus,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Stethoscope,
  Target,
  Truck,
  UserCog,
  Users,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Role } from "../../auth/policy";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { currentPageId, hasInbox, menuFor, type NavGroup, type NavPage, quickActionsFor, sayaFor, tabsFor } from "./nav";
import s from "./shell.module.css";

export type ShellProps = {
  staffId: string;
  role: Role;
  roleLabel: string;
  name: string;
  clinic: string;
  branches: { id: string; name: string }[];
  activeBranchId: string | null;
  tenantWide: boolean;
  canSwitchRole: boolean;
  canSwitchClinic: boolean;
  // NAV-3 header count (data.ts): open notifications; undefined when it was not read.
  counts?: { notifications: number };
  children: React.ReactNode;
};

// NAV-7 focus mode (opt-in per page): a clinical workspace renders <FocusMode /> anywhere in its
// tree, and the shell shows the sidebar as the 48 px icon rail below 1440 px (tablet, laptop) so
// the workspace gets the width. Pure CSS (`.shell:has([data-shell-focus])`), so it applies on the
// first paint without hydration; the sidebar toggle still expands it for that page.
export function FocusMode() {
  return <span data-shell-focus hidden />;
}

// Whether the sidebar renders as the 48 px icon rail. Besides the user's choice, CSS makes it the
// rail on a page that renders <FocusMode /> below 1440 px (NAV-7; no flash before hydration), so
// the shell reads the rendered width; 0 = hidden (compact), which is not the rail.
function useRenderedRail(ref: React.RefObject<HTMLElement | null>): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      const el = ref.current;
      if (!el) return () => {};
      const ro = new ResizeObserver(notify);
      ro.observe(el);
      return () => ro.disconnect();
    },
    [ref],
  );
  return useSyncExternalStore(
    subscribe,
    () => {
      const w = ref.current?.getBoundingClientRect().width ?? 0;
      return w > 0 && w < 100;
    },
    () => false,
  );
}

// The shortcut hint names the platform's own modifier ("⌘K" on Apple, "Ctrl K" elsewhere).
const noSubscribe = () => () => {};
function useIsApple(): boolean {
  return useSyncExternalStore(noSubscribe, () => /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent), () => false);
}

const pinKey = (staffId: string) => `shell.pinned.${staffId}`;
const recentKey = (staffId: string) => `shell.recent.${staffId}`;
function readList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 20) : [];
  } catch {
    return [];
  }
}
const listeners = new Set<() => void>();
function writeList(key: string, value: string[] | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
  cache.delete(key);
  listeners.forEach((l) => l());
}
const cache = new Map<string, string[]>();
function useList(key: string): string[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => {
      if (!cache.has(key)) cache.set(key, readList(key));
      return cache.get(key)!;
    },
    () => EMPTY,
  );
}
const EMPTY: string[] = [];

function initialsOf(name: string): string {
  const parts = name
    .replace(/\([^)]*\)/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

// The leading words every branch name shares, with their trailing space ("Klinik Estetika "
// for "Klinik Estetika Kemang" / "Klinik Estetika Senopati"); "" when there is none or when it
// would leave a branch with no word of its own.
function sharedPrefix(branches: readonly { name: string }[]): string {
  if (branches.length < 2) return "";
  const words = branches.map((b) => b.name.split(" "));
  let n = 0;
  while (words.every((w) => w.length > n + 1 && w[n] !== "" && w[n] === words[0][n])) n++;
  return n ? `${words[0].slice(0, n).join(" ")} ` : "";
}

function matchPages(pages: NavPage[], q: string): NavPage[] {
  const t = q.trim().toLocaleLowerCase("id");
  return t ? pages.filter((p) => p.label.toLocaleLowerCase("id").includes(t)) : pages;
}

export function Shell(props: ShellProps) {
  const { role, children } = props;
  const path = usePathname();
  // The shell renders inside the (app) layout's Suspense boundary, after connection().
  const query = useSearchParams();
  const groups = useMemo(() => menuFor(role), [role]);
  const canSwitchBranch = props.branches.length > 1;
  const saya = useMemo(
    () => sayaFor(role, { roles: props.canSwitchRole, branches: canSwitchBranch, clinics: props.canSwitchClinic }),
    [role, props.canSwitchRole, canSwitchBranch, props.canSwitchClinic],
  );
  const tabs = useMemo(() => tabsFor(role), [role]);
  const all = useMemo(() => [...groups.flatMap((g) => g.pages), ...saya], [groups, saya]);
  const current = currentPageId(path, all, query);

  // Locate active breadcrumb group + page label ("Kasir", not "Kasir · Kasir", when they match)
  let activeCrumb: { group: string; page: string } | null = null;
  for (const g of groups) {
    const hit = g.pages.find((p) => p.id === current);
    if (hit) {
      activeCrumb = { group: g.label === hit.label ? "" : g.label, page: hit.label };
      break;
    }
  }
  if (!activeCrumb) {
    const hitSaya = saya.find((p) => p.id === current);
    if (hitSaya) activeCrumb = { group: "Saya", page: hitSaya.label };
  }

  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The user's sidebar choice (button, Ctrl/⌘+B, a group icon on the rail). null = "auto":
  // expanded, or the rail on a focus-mode page below 1440 px. A collapse made on an ordinary page
  // holds across pages (as before); a choice made on a focus-mode page holds on that page only, so
  // the next workspace opens in focus mode again.
  const [choice, setChoice] = useState<{ rail: boolean; path: string | null } | null>(null);
  const chosen = choice && (choice.path === null || choice.path === path) ? choice.rail : null;
  const sidebarRef = useRef<HTMLElement>(null);
  const renderedRail = useRenderedRail(sidebarRef);
  const rail = chosen ?? renderedRail;
  const setRail = (next: boolean) => {
    const focusPage = document.querySelector("[data-shell-focus]") !== null;
    setChoice(focusPage ? { rail: next, path } : next ? { rail: true, path: null } : null);
  };

  const opener = useRef<HTMLElement | null>(null);
  const remember = () => {
    const a = document.activeElement;
    opener.current = a instanceof HTMLElement && a.matches("a[href], button, input, [tabindex='0']") ? a : null;
  };
  const menuButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = (e: Event, fallback: HTMLElement | null) => {
    const target = opener.current?.isConnected ? opener.current : fallback;
    if (target) {
      e.preventDefault();
      target.focus();
    }
  };
  const onMenuClosed = (e: Event) => restoreFocus(e, menuButton.current);
  const onPaletteClosed = (e: Event) => restoreFocus(e, document.querySelector<HTMLElement>("[data-shell-search]"));

  const RECENT_KEY = recentKey(props.staffId);
  const recent = useList(RECENT_KEY);
  useEffect(() => {
    if (!current) return;
    const next = [current, ...readList(RECENT_KEY).filter((x) => x !== current)].slice(0, 5);
    if (next.join() !== readList(RECENT_KEY).join()) writeList(RECENT_KEY, next);
  }, [current, RECENT_KEY]);

  // The latest toggle, for the window key listener that is registered once.
  const toggleCollapsed = () => setRail(!rail);
  const toggleRef = useRef(toggleCollapsed);
  useEffect(() => {
    toggleRef.current = toggleCollapsed;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        remember();
        setPaletteOpen((o) => !o);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const menuTabActive = !tabs.some((t) => t.id === current);

  return (
    // data-collapsed: "auto" lets CSS apply a page's focus mode; "true"/"false" is the user's choice.
    <div className={s.shell} data-collapsed={chosen === null ? "auto" : chosen ? "true" : "false"}>
      <a className={s.skip} href="#konten">
        Lewati ke konten
      </a>
      <nav ref={sidebarRef} className={s.sidebar} data-slot="sidebar-container" aria-label="Menu utama">
        <div className={s.brandRow}>
          <Stethoscope aria-hidden="true" className={s.brandIcon} strokeWidth={2} />
          <div className={s.brandText}>
            <span className={s.brand} title={props.clinic}>
              {props.clinic}
            </span>
            <span className={s.brandSub}>{props.roleLabel}</span>
          </div>
        </div>
        <div className={s.treeScroll}>
          <Tree
            groups={groups}
            saya={saya}
            current={current}
            staffId={props.staffId}
            sayaPosition="bottom"
            collapsed={rail}
            onExpandSidebar={() => setRail(false)}
          />
        </div>
        <div className={s.sidebarFooter}>
          <span className={s.avatarCircle} aria-hidden="true">
            {initialsOf(props.name)}
          </span>
          <div className={s.footerMeta}>
            <p className={s.footerName} title={props.name}>
              {props.name}
            </p>
            <p className={s.footerRole}>Sebagai {props.roleLabel}</p>
          </div>
        </div>
      </nav>
      <div className={s.main}>
        <TopBar
          {...props}
          activeCrumb={activeCrumb}
          saya={saya}
          collapsed={rail}
          onToggleSidebar={toggleCollapsed}
          onSearch={() => {
            remember();
            setPaletteOpen(true);
          }}
        />
        {/* Each page renders its own <main> (one landmark per page). */}
        <div id="konten" className={s.content} tabIndex={-1}>
          {children}
        </div>
      </div>
      <nav className={`${s.tabbar} bar-glass`} aria-label="Tab">
        {tabs.map((t) => {
          const on = t.id === current;
          return (
            <Link key={t.id} href={t.href} className={s.tab} aria-current={on ? "page" : undefined}>
              <TabIcon id={t.id} group={t.group} filled={on} />
              <span className={s.tabLabel}>{t.label}</span>
            </Link>
          );
        })}
        <button
          ref={menuButton}
          type="button"
          className={s.tab}
          aria-haspopup="dialog"
          data-active={menuTabActive}
          onClick={(e) => {
            opener.current = e.currentTarget;
            setMenuOpen(true);
          }}
        >
          <MenuIcon aria-hidden="true" strokeWidth={menuTabActive ? 2.5 : 1.75} />
          <span className={s.tabLabel}>Menu</span>
        </button>
      </nav>
      <MenuSheet
        open={menuOpen}
        onOpenChange={setMenuOpen}
        groups={groups}
        saya={saya}
        all={all}
        recent={recent}
        current={current}
        staffId={props.staffId}
        onCloseAutoFocus={onMenuClosed}
      />
      <Palette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        all={all}
        quick={quickActionsFor(role)}
        onCloseAutoFocus={onPaletteClosed}
      />
    </div>
  );
}

function TabIcon({ id, group, filled }: { id: string; group: string; filled: boolean }) {
  const Icon = PAGE_ICON[id] ?? GROUP_ICON[group] ?? CircleUser;
  return <Icon aria-hidden="true" strokeWidth={filled ? 2.4 : 1.75} />;
}

// Phone tabs are read by icon first (H-19): a page's own icon where two tabs of one role
// would otherwise share their group's icon; other tabs fall back to the group icon.
const PAGE_ICON: Record<string, typeof Bell> = {
  "ringkasan-cabang": Building2,
  "master-layanan": ClipboardList,
  "data-staf": Users,
  opname: ClipboardCheck,
  keluhan: MessageSquareWarning,
  "koreksi-rm": FilePen,
  "log-audit": ScrollText,
  "audit-internal": ShieldCheck,
  "laporan-audit": ChartColumn,
  "permintaan-klinis": ListTodo,
  "daftar-pasien": Users,
  lead: Target,
  "tindak-lanjut": ListTodo,
  "target-saya": Target,
  "komisi-saya": HandCoins,
  siapkan: Pill,
  serahkan: PackageCheck,
  "kartu-stok": Boxes,
  po: Truck,
  transfer: ArrowLeftRight,
  "utang-pemasok": CircleDollarSign,
  "rekap-komisi": HandCoins,
  pajak: Percent,
  situs: Globe,
  "kode-promo": Percent,
};

const GROUP_ICON: Record<string, typeof Bell> = {
  dashboard: LayoutDashboard,
  "front-office": ClipboardList,
  jadwal: CalendarDays,
  pasien: Users,
  klinis: Stethoscope,
  ruang: BedDouble,
  kasir: Wallet,
  paket: Package,
  apotek: Pill,
  staf: UserCog,
  marketing: Megaphone,
  keuangan: Landmark,
  laporan: ChartColumn,
  persetujuan: ShieldCheck,
  integrasi: Plug,
  pengaturan: Settings,
  saya: CircleUser,
};

type TreeProps = {
  groups: NavGroup[];
  saya: NavPage[];
  current?: string;
  staffId: string;
  sayaPosition?: "top" | "bottom";
  collapsed?: boolean;
  onExpandSidebar?: () => void;
  onNavigate?: () => void;
};

function Tree({
  groups,
  saya,
  current,
  staffId,
  sayaPosition = "top",
  collapsed = false,
  onExpandSidebar,
  onNavigate,
}: TreeProps) {
  const sayaGroup = (
    <Group
      id="saya"
      label="Saya"
      pages={saya}
      current={current}
      divider={sayaPosition === "bottom"}
      collapsed={collapsed}
      onExpandSidebar={onExpandSidebar}
      onNavigate={onNavigate}
    >
      <li>
        <SignOut staffId={staffId} />
      </li>
    </Group>
  );
  return (
    <div className={s.tree}>
      {sayaPosition === "top" && sayaGroup}
      {groups.map((g) => (
        <Group
          key={g.id}
          id={g.id}
          label={g.label}
          pages={[...g.pages]}
          current={current}
          collapsed={collapsed}
          onExpandSidebar={onExpandSidebar}
          onNavigate={onNavigate}
        />
      ))}
      {sayaPosition === "bottom" && sayaGroup}
    </div>
  );
}

// §2.16 Keluar: ends the session (Better Auth sign-out, same origin).
function useSignOut(staffId?: string) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const router = useRouter();
  const run = async () => {
    setState("busy");
    const ok = await fetch("/api/auth/sign-out", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).then(
      (r) => r.ok,
      () => false,
    );
    if (!ok) return setState("failed");
    if (staffId) {
      writeList(pinKey(staffId), null);
      writeList(recentKey(staffId), null);
    }
    router.replace("/masuk");
    router.refresh();
  };
  return { state, run };
}

export function SignOut({ staffId, className }: { staffId?: string; className?: string }) {
  const { state, run } = useSignOut(staffId);
  return (
    <>
      <button
        type="button"
        className={className ?? `${s.pageLink} ${s.signOut}`}
        disabled={state === "busy"}
        onClick={run}
      >
        <LogOut aria-hidden="true" className="size-4 shrink-0" />
        Keluar
      </button>
      {state === "failed" && (
        <p role="alert" className={s.signOutError}>
          Gagal keluar. Periksa koneksi lalu coba lagi.
        </p>
      )}
    </>
  );
}

function Group({
  id,
  label,
  pages,
  current,
  divider,
  collapsed,
  onExpandSidebar,
  onNavigate,
  children,
}: {
  id: string;
  label: string;
  pages: NavPage[];
  current?: string;
  divider?: boolean;
  collapsed?: boolean;
  onExpandSidebar?: () => void;
  onNavigate?: () => void;
  children?: React.ReactNode;
}) {
  const hasCurrent = pages.some((p) => p.id === current);
  const [open, setOpen] = useState(hasCurrent || id !== "saya");
  const Icon = GROUP_ICON[id] ?? CircleUser;
  const listId = `grup-${id}-${useId()}`;
  return (
    <section className={divider ? `${s.group} ${s.groupDivider}` : s.group}>
      <button
        type="button"
        className={s.groupHead}
        data-active-group={hasCurrent ? "true" : "false"}
        aria-expanded={collapsed ? false : open}
        aria-controls={!collapsed && open ? listId : undefined}
        title={collapsed ? label : undefined}
        onClick={() => {
          if (collapsed && onExpandSidebar) {
            onExpandSidebar();
            setOpen(true);
          } else {
            setOpen(!open);
          }
        }}
      >
        <Icon aria-hidden="true" className={s.groupIcon} strokeWidth={hasCurrent ? 2.2 : 1.75} />
        <span>{label}</span>
        <ChevronDown aria-hidden="true" className={s.chevron} data-open={open} />
      </button>
      {!collapsed && open && (
        <ul id={listId} className={s.pages}>
          {pages.map((p) => (
            <li key={p.id}>
              <Link
                href={p.href}
                prefetch={false}
                className={s.pageLink}
                aria-current={p.id === current ? "page" : undefined}
                onClick={onNavigate}
              >
                {p.label}
              </Link>
            </li>
          ))}
          {children}
        </ul>
      )}
    </section>
  );
}

// A count on a header icon (NAV-3; 10:64 "Badge only for critical counts"). The icon link's
// accessible name carries the number, so the badge itself is hidden from assistive technology.
function CountBadge({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span className={s.countBadge} aria-hidden="true">
      {n > 99 ? "99+" : n}
    </span>
  );
}

function TopBar(
  props: ShellProps & {
    activeCrumb: { group: string; page: string } | null;
    saya: NavPage[];
    collapsed: boolean;
    onToggleSidebar: () => void;
    onSearch: () => void;
  },
) {
  const { branches, activeBranchId, tenantWide } = props;
  const current = branches.find((b) => b.id === activeBranchId);
  const branchLabel = current?.name ?? (tenantWide ? "Semua Cabang" : (branches[0]?.name ?? ""));
  // Compact: the words every branch shares are not drawn, so the distinguishing part ("Kemang",
  // "Semua") fits the chip; the full name stays the text and the link's name.
  const lead = current ? sharedPrefix(branches) : "";
  const rest = branchLabel.slice(lead.length);
  const quick = quickActionsFor(props.role);
  const apple = useIsApple();
  const signOut = useSignOut(props.staffId);
  const notes = props.counts?.notifications ?? 0;
  return (
    <header data-slot="shell-header" className={s.topbar}>
      <div className={s.topLeft}>
        <button
          type="button"
          className={s.collapseBtn}
          onClick={props.onToggleSidebar}
          aria-label={props.collapsed ? "Bentangkan menu samping" : "Ciutkan menu samping"}
          aria-expanded={!props.collapsed}
        >
          <PanelLeft aria-hidden="true" />
        </button>
        <div className={s.context}>
          <div className={s.contextRow}>
            {branches.length > 1 ? (
              <Link className={s.branch} href="/saya/cabang" aria-label={`Ganti cabang. Cabang aktif: ${branchLabel}`}>
                <Building2 aria-hidden="true" />
                <span className={s.branchName}>
                  {lead && <span className={s.compactHidden}>{lead}</span>}
                  {current || !tenantWide ? rest : (
                    <>
                      Semua<span className={s.compactHidden}> Cabang</span>
                    </>
                  )}
                </span>
                <ChevronDown aria-hidden="true" />
              </Link>
            ) : (
              <span className={s.branchStatic}>
                <Building2 aria-hidden="true" />
                <span className={s.branchName}>{branchLabel}</span>
              </span>
            )}
            {props.activeCrumb && (
              <>
                <ChevronRight aria-hidden="true" className={s.crumbSep} />
                <span className={s.crumbText}>
                  {props.activeCrumb.group ? `${props.activeCrumb.group} · ` : ""}
                  {props.activeCrumb.page}
                </span>
              </>
            )}
          </div>
          {/* PR-84: active brand, name and acting role preserved for context proofs. */}
          <span className={s.roleLine} data-slot="active-context">
            {props.clinic} · {props.name} · Sebagai {props.roleLabel}
          </span>
        </div>
      </div>
      <div className={s.actions}>
        <button
          type="button"
          data-shell-search
          className={s.searchSlot}
          onClick={props.onSearch}
          aria-keyshortcuts="Control+K Meta+K"
        >
          <span className="inline-flex items-center gap-1.5">
            <Search aria-hidden="true" />
            <span className={s.searchText}>
              Cari<span className="sr-only"> halaman, pasien atau aksi</span>
            </span>
          </span>
          {/* Decorative hint (the name stays "Cari halaman, pasien atau aksi"); it reads "Ctrl K" off Apple (data-ctrl). */}
          <kbd className={s.kbd} aria-hidden="true" data-ctrl={apple ? undefined : ""}>⌘K</kbd>
        </button>
        {quick.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={s.iconButton} aria-label="Aksi cepat">
                <Plus aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>Aksi cepat</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {quick.map((a) => (
                <DropdownMenuItem key={a.id} asChild>
                  <Link href={a.href} prefetch={false} className="cursor-pointer no-underline">
                    <Plus aria-hidden="true" className="size-4 text-muted-foreground" />
                    {a.label}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {hasInbox(props.role) && (
          <Link className={s.iconButton} href="/pesan" aria-label="Pesan">
            <MessageCircle aria-hidden="true" />
          </Link>
        )}
        <Link
          className={s.iconButton}
          href="/saya/notifikasi"
          aria-label={notes > 0 ? `Notifikasi, ${notes} belum selesai` : "Notifikasi"}
        >
          <Bell aria-hidden="true" />
          <CountBadge n={notes} />
        </Link>
        {/* NAV-3 user menu (Saya): the role's Saya pages and Keluar. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={s.iconButton} aria-label={`Akun ${props.name}`}>
              <CircleUser aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel className="grid gap-0.5">
              <span className="truncate text-sm font-semibold text-foreground">{props.name}</span>
              <span className="truncate text-xs font-normal text-muted-foreground">Sebagai {props.roleLabel}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {props.saya.map((p) => (
              <DropdownMenuItem key={p.id} asChild>
                <Link href={p.href} prefetch={false} className="cursor-pointer no-underline">
                  {p.label}
                </Link>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={signOut.state === "busy"}
              onSelect={(e) => {
                e.preventDefault(); // keep the menu open until the session has ended (or failed)
                void signOut.run();
              }}
            >
              <LogOut aria-hidden="true" />
              {signOut.state === "failed" ? "Gagal keluar. Coba lagi" : "Keluar"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {/* Outside the menu (only menu items belong in role="menu"); announced once. */}
        {signOut.state === "failed" && (
          <p role="alert" className="sr-only">
            Gagal keluar. Periksa koneksi lalu coba lagi.
          </p>
        )}
      </div>
    </header>
  );
}

function MenuSheet(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  groups: NavGroup[];
  saya: NavPage[];
  all: NavPage[];
  recent: string[];
  current?: string;
  staffId: string;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const [q, setQ] = useState("");
  const PIN_KEY = pinKey(props.staffId);
  const pinned = useList(PIN_KEY);
  const byId = new Map(props.all.map((p) => [p.id, p]));
  const pinnedPages = pinned.map((id) => byId.get(id)).filter((p): p is NavPage => !!p);
  const recentPages = props.recent.map((id) => byId.get(id)).filter((p): p is NavPage => !!p);
  const close = () => props.onOpenChange(false);
  const togglePin = (id: string) =>
    writeList(PIN_KEY, pinned.includes(id) ? pinned.filter((x) => x !== id) : [id, ...pinned].slice(0, 8));
  const hits = matchPages(props.all, q);
  return (
    <DialogPrimitive.Root open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={s.overlay} />
        <DialogPrimitive.Content className={s.sheet} aria-describedby={undefined} onCloseAutoFocus={props.onCloseAutoFocus}>
          <div className={s.sheetHead}>
            <DialogPrimitive.Title className={s.sheetTitle}>Menu</DialogPrimitive.Title>
            <DialogPrimitive.Close className={s.iconButton} aria-label="Tutup menu">
              <X aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
          <label className={s.searchField}>
            <Search aria-hidden="true" />
            <input
              type="search"
              placeholder="Cari halaman"
              aria-label="Cari halaman"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <div className={s.sheetBody}>
            {q.trim() ? (
              hits.length === 0 ? (
                <p className={s.empty} role="status">
                  Tidak ada halaman untuk pencarian ini.
                </p>
              ) : (
                <PageList title="Hasil" pages={hits} pinned={pinned} onPin={togglePin} onNavigate={close} current={props.current} />
              )
            ) : (
              <>
                {pinnedPages.length > 0 && (
                  <PageList title="Disematkan" pages={pinnedPages} pinned={pinned} onPin={togglePin} onNavigate={close} current={props.current} />
                )}
                {recentPages.length > 0 && (
                  <PageList title="Terakhir dibuka" icon pages={recentPages} onNavigate={close} current={props.current} />
                )}
                <Tree groups={props.groups} saya={props.saya} current={props.current} staffId={props.staffId} sayaPosition="top" onNavigate={close} />
              </>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function PageList(props: {
  title: string;
  pages: NavPage[];
  current?: string;
  pinned?: string[];
  icon?: boolean;
  onPin?: (id: string) => void;
  onNavigate: () => void;
}) {
  return (
    <section className={s.group}>
      <h2 className={s.listTitle}>{props.title}</h2>
      <ul className={s.pages}>
        {props.pages.map((p) => {
          const isPinned = props.pinned?.includes(p.id);
          return (
            <li key={p.id} className={s.pinRow}>
              <Link
                href={p.href}
                prefetch={false}
                className={s.pageLink}
                aria-current={p.id === props.current ? "page" : undefined}
                onClick={props.onNavigate}
              >
                {props.icon && <Clock aria-hidden="true" className={s.groupIcon} />}
                {p.label}
              </Link>
              {props.onPin && (
                <button
                  type="button"
                  className={s.iconButton}
                  aria-pressed={isPinned}
                  aria-label={`${isPinned ? "Lepas sematan" : "Sematkan"} ${p.label}`}
                  onClick={() => props.onPin!(p.id)}
                >
                  {isPinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Command palette (NAV-2): real cmdk arrow-key navigation inside Radix Dialog,
// preserving accessible <Link> elements for screen readers and Playwright checks.
function Palette(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  all: NavPage[];
  quick: { id: string; label: string; href: string }[];
  onCloseAutoFocus: (e: Event) => void;
}) {
  const [q, setQ] = useState("");
  const router = useRouter();
  const hits = matchPages(props.all, q).slice(0, 14);
  const actions = props.quick.filter((a) => a.label.toLocaleLowerCase("id").includes(q.trim().toLocaleLowerCase("id")));
  const close = () => props.onOpenChange(false);
  const go = (href: string) => {
    close();
    router.push(href);
  };
  return (
    <DialogPrimitive.Root
      open={props.open}
      onOpenChange={(o) => {
        if (!o) setQ("");
        props.onOpenChange(o);
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={s.overlay} />
        <DialogPrimitive.Content className={s.palette} aria-describedby={undefined} onCloseAutoFocus={props.onCloseAutoFocus}>
          <DialogPrimitive.Title className={s.srOnly}>Cari</DialogPrimitive.Title>
          <Command shouldFilter={false} className="rounded-none p-0">
            <CommandInput
              autoFocus
              placeholder="Cari halaman atau aksi"
              aria-label="Cari halaman atau aksi"
              value={q}
              onValueChange={setQ}
            />
            <CommandList className="max-h-80 p-1">
              {actions.length === 0 && hits.length === 0 && (
                <CommandEmpty role="status">Tidak ada hasil untuk pencarian ini.</CommandEmpty>
              )}
              {actions.length > 0 && (
                <CommandGroup heading="Aksi cepat">
                  {actions.map((a) => (
                    <CommandItem key={a.id} value={`action-${a.id}`} onSelect={() => go(a.href)} className="p-0">
                      <Link
                        href={a.href}
                        prefetch={false}
                        onClick={close}
                        className="flex w-full items-center gap-2 px-2.5 py-2 text-sm text-foreground no-underline"
                      >
                        <Plus aria-hidden="true" className="size-4 text-primary" />
                        <span>{a.label}</span>
                      </Link>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {hits.length > 0 && (
                <CommandGroup heading="Halaman">
                  {hits.map((p) => (
                    <CommandItem key={p.id} value={`page-${p.id}`} onSelect={() => go(p.href)} className="p-0">
                      <Link
                        href={p.href}
                        prefetch={false}
                        onClick={close}
                        className="flex w-full items-center gap-2 px-2.5 py-2 text-sm text-foreground no-underline"
                      >
                        <span>{p.label}</span>
                      </Link>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
