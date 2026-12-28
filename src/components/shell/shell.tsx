"use client";
// Clinic app shell (PR-86, NAV-1–NAV-3, NAV-7), laid out like Volum Admin (DESIGN.md Direction).
// Compact (< 700 px): 56 px top bar + content + glass bottom tab bar (4 role tabs + Menu, a drawer from the left).
// Regular (>= 700 px): a sidebar on the grey frame beside a white content panel that holds the 56 px header: sidebar button, branch
// switcher, quick actions, Pesan, notifications and user menu. From 1180 px the sidebar is 256 px or a 48 px icon rail, as the person
// left it; below that it is always the rail and the button opens the same drawer over the page (ADAPTIVE.md 2).
import {
  ArrowLeftRight,
  ArrowRight,
  Bell,
  Boxes,
  Building2,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CircleDollarSign,
  CircleHelp,
  CircleUser,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Globe,
  HandCoins,
  Hospital,
  KeyRound,
  ListTodo,
  LogOut,
  Menu as MenuIcon,
  MessageCircle,
  MessageSquareWarning,
  PackageCheck,
  PanelLeft,
  Percent,
  Pill,
  Pin,
  PinOff,
  Plus,
  ReceiptText,
  ScrollText,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Truck,
  UserCog,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Dialog as DialogPrimitive } from "radix-ui";
import { startTransition, Suspense, use, useActionState, useCallback, useEffect, useId, useLayoutEffect, useMemo, useOptimistic, useRef, useState, useSyncExternalStore } from "react";
import type { Role } from "../../auth/policy";
import { type SwitchState, switchAction } from "../../modules/org/context/actions";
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
import { clinicInitials, PersonAvatar } from "../templates/person";
import { Tile } from "../ui/tile";
import "../ui/layer-press";
import { useGlide } from "../ui/tab-row";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { AREA_ICON } from "../art/icons";
import { PATIENT_SEARCHERS } from "../../modules/patients/search/roles";
import type { MenuCounts } from "./counts";
import { forgetPage, sayLocked } from "./last-page";
import { MenuCount } from "./menu-count";
import { areaOf, areaOfGroup, forTwoBranches, hasInbox, isShortMenu, isSummary, type MenuGroup, type MenuItem, menuFor, NAV, type NavPage, placeOf, type QuickAction, quickActionsFor, ROLE_LABEL, sayaFor, sectionsOf, sidebarFor, subjectOf, tabsFor } from "./nav";
import { HIT, onHit, PatientHits, wantsPatients } from "./patient-hits";
import type { RoleCounts } from "./role-counts";
import { matchPages, SIGN_OUT } from "./search";
import { sidebarCookie, splitName } from "./sidebar";
import s from "./shell.module.css";

export type ShellProps = {
  tenantId: string;
  staffId: string;
  role: Role;
  roleLabel: string;
  name: string;
  clinic: string;
  branches: { id: string; name: string }[];
  activeBranchId: string | null;
  tenantWide: boolean;
  roles: Role[];
  canSwitchRole: boolean;
  canSwitchClinic: boolean;
  clinicBranches?: number; // context.ts
  roleCounts?: Promise<RoleCounts>;
  // NAV-3 header count (data.ts): open notifications; undefined when it was not read.
  counts?: { notifications: number };
  // Counts beside menu items (counts.ts), streamed after the page; a failed one is absent.
  menuCounts?: Promise<MenuCounts>;
  menuOpen?: boolean; // the sidebar as the user left it (sidebar.ts)
  children: React.ReactNode;
};

// NAV-7 focus mode (opt-in per page): a clinical workspace renders <FocusMode /> anywhere in its
// tree, and the shell shows the sidebar as the 48 px icon rail below 1440 px (laptop; a tablet has
// the rail on every page) so the workspace gets the width. Pure CSS (`.shell:has([data-shell-focus])`),
// so it applies on the first paint without hydration; from 1180 px the sidebar toggle still expands it for that page.
export function FocusMode() {
  return <span data-shell-focus hidden />;
}

// Whether the sidebar renders as the 48 px icon rail. Besides the user's choice, CSS makes it the
// rail below 1180 px, and below 1440 px on a page that renders <FocusMode /> (NAV-7; no flash before
// hydration), so the shell reads the rendered width; 0 = hidden (compact), which is not the rail.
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

// The header turns to glass once the page has moved under it.
const onScroll = (notify: () => void) => {
  window.addEventListener("scroll", notify, { passive: true });
  return () => window.removeEventListener("scroll", notify);
};
const useScrolled = () => useSyncExternalStore(onScroll, () => window.scrollY > 10, () => false);

// The shortcut hint names the platform's own modifier ("⌘K" on Apple, "Ctrl K" elsewhere).
const noSubscribe = () => () => {};
function useIsApple(): boolean {
  return useSyncExternalStore(noSubscribe, () => /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent), () => false);
}

const pinKey = (staffId: string) => `shell.pinned.${staffId}`;
const recentKey = (staffId: string) => `shell.recent.${staffId}`;
const openKey = (staffId: string) => `shell.open.${staffId}`; // sidebar groups the user opened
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

// The letter in a branch's circle: the first of its own part of the name, two where another branch has the same first letter.
function branchMark(name: string, branches: readonly { name: string }[]): string {
  const own = branches.map((b) => b.name.slice(sharedPrefix(branches).length).toUpperCase());
  const mine = own[branches.findIndex((b) => b.name === name)] ?? name.toUpperCase();
  return mine.slice(0, own.filter((o) => o[0] === mine[0]).length > 1 ? 2 : 1);
}

// The chip slides when the current place changes; while a group opens or the menu folds it stays on its row (shell.module.css, [data-still]).
const still = (track: HTMLElement | null | undefined) => {
  if (!track) return;
  track.dataset.still = "";
  setTimeout(() => delete track.dataset.still, 150);
};

// The menu buttons in the header and on the phone's tab bar, and the search buttons: CSS draws the ones that fit the window.
const drawn = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((b) => b.offsetParent !== null);

export function Shell(props: ShellProps) {
  const { role, children } = props;
  const path = usePathname();
  // The shell renders inside the (app) layout's Suspense boundary, after connection().
  const query = useSearchParams();
  // The menu as items (19 §2.0); search, pins and recent pages still know every page.
  const groups = useMemo(() => sidebarFor(role), [role]);
  const canSwitchBranch = props.branches.length > 1;
  const saya = useMemo(
    () => sayaFor(role, { roles: props.canSwitchRole, branches: canSwitchBranch, clinics: props.canSwitchClinic }),
    [role, props.canSwitchRole, canSwitchBranch, props.canSwitchClinic],
  );
  // The user menu lists the roles themselves, and the header has the branches: their two pages stay in the search and on Saya (AU-people-settings-7, -35).
  const account = useMemo(() => saya.filter((p) => p.id !== "ganti-peran" && p.id !== "ganti-cabang"), [saya]);
  const tabs = useMemo(() => tabsFor(role, props.clinicBranches), [role, props.clinicBranches]);
  const all = useMemo(
    () => [...menuFor(role).flatMap((g) => g.pages).filter((p) => (props.clinicBranches ?? 2) > 1 || !forTwoBranches(role, p.id)), ...saya],
    [role, saya, props.clinicBranches],
  );
  // Two pages with one name ("Antrean" and its settings) say in the search which menu each stands under.
  const placeNote = useCallback(
    (p: NavPage) => (all.some((x) => x.id !== p.id && x.label === p.label) ? placeOf(role, p.href.split("?")[0], saya).crumb?.group || NAV.find((g) => g.pages.some((x) => x.id === p.id))?.label : undefined),
    [all, role, saya],
  );
  // The breadcrumb: the sidebar item, then the page ("Jadwal · Daftar Reservasi"; "Kasir", not "Kasir · Kasir")
  const { current, crumb } = placeOf(role, path, saya, query);
  // The page a pressed link or a choice in the search leads to, until it is there: the chip goes to its row at once, wherever the link
  // stood, and the line runs under the header. It ends with the router's own transition (React runs the transitions of one press together),
  // so it also ends when the page fails or another press wins. The pressed look of the link itself is going.tsx.
  const [going, setGoing] = useOptimistic<{ id?: string } | null>(null);
  const here = going ? going.id : current; // aria-current stays with the page that is open
  const follow = (href: string) => {
    const to = new URL(href, window.location.href);
    if (to.origin === window.location.origin && to.pathname + to.search !== window.location.pathname + window.location.search)
      startTransition(() => setGoing({ id: placeOf(role, to.pathname, saya, to.searchParams).current }));
  };

  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The user's sidebar choice (button, Ctrl/⌘+B), from 1180 px; below that CSS shows the rail whatever was chosen. null = "auto":
  // expanded, but the rail on a focus-mode page below 1440 px. A choice made on an ordinary page holds across pages and visits
  // (sidebar.ts), except that "open" leaves the next focus-mode page its rail. A choice made on a focus-mode page holds on that page only.
  const [choice, setChoice] = useState<{ rail: boolean; path: string | null } | null>(props.menuOpen === undefined ? null : { rail: !props.menuOpen, path: null });
  const chosen = choice && (choice.path === null || choice.path === path) ? choice : null;
  const mode = !chosen ? "auto" : chosen.rail ? "true" : chosen.path === null ? "open" : "false";
  const sidebarRef = useRef<HTMLElement>(null);
  const renderedRail = useRenderedRail(sidebarRef);
  const rail = mode === "true" || renderedRail;
  // Also when the window, not the button, folds the menu: the chip stays on its row instead of sliding in from where the wide row stood.
  useLayoutEffect(() => still(sidebarRef.current?.querySelector<HTMLElement>(".chip-track")), [rail]);
  const setRail = (next: boolean) => {
    const focus = document.querySelector("[data-shell-focus]") !== null;
    if (!focus) document.cookie = sidebarCookie(!next);
    still(sidebarRef.current?.querySelector<HTMLElement>(".chip-track"));
    setChoice({ rail: next, path: focus ? path : null });
  };

  // The current row is in view after every page change: the owner's menu is longer than the screen. Only then, so opening another
  // group never moves the list; the next frame, when the remembered groups are rendered too.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const row = (sel: string) => sidebarRef.current?.querySelector(sel);
      const on = row('[aria-current="page"]') ?? row('[data-active-group="true"]');
      on?.closest("section")?.scrollIntoView({ block: "nearest" }); // the open group with all its pages, then the row itself where they do not fit
      on?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [current, rail]);

  // A new page fades in, once, and the focus goes to it from the menu it was chosen in. A page that opens with a warning stands there at once.
  const content = useRef<HTMLDivElement>(null);
  const tabbar = useRef<HTMLElement>(null);
  const toPage = () => content.current?.focus({ preventScroll: true });
  const shown = useRef(path);
  useLayoutEffect(() => {
    if (shown.current === path) return;
    shown.current = path;
    const page = content.current;
    if (!page?.querySelector('[role="alert"], [data-tone="danger"], [data-tone="blocked"]')) page?.classList.add("arrive");
    if ([sidebarRef, tabbar].some((r) => r.current?.contains(document.activeElement))) toPage();
  }, [path]);

  const opener = useRef<HTMLElement | null>(null);
  const remember = () => {
    const a = document.activeElement;
    opener.current = a instanceof HTMLElement && a.matches("a[href], button, input, [tabindex='0']") ? a : null;
  };
  // An opener that is gone, or that a turned tablet no longer draws, leaves the focus to the button that does the same now.
  const restoreFocus = (e: Event, fallback: HTMLElement | undefined) => {
    const target = opener.current?.isConnected && opener.current.offsetParent !== null ? opener.current : fallback;
    if (target) {
      e.preventDefault();
      target.focus();
    }
  };
  // The drawer that gives way to the search (Ctrl/⌘+K) leaves the focus in its field.
  const searching = useRef(false);
  useEffect(() => {
    searching.current = paletteOpen;
  });
  // The drawer or the search that closed because a page was chosen: the focus goes to the page, not to the button that opened the layer.
  // (A double press at the same place never reaches what a layer brings or leaves: ui/layer-press.ts.)
  const left = useRef(false);
  const leave = () => {
    left.current = true;
    setMenuOpen(false);
    setPaletteOpen(false);
  };
  const closed = (e: Event, fallback: HTMLElement | undefined) => {
    if (!left.current) return restoreFocus(e, fallback);
    left.current = false;
    e.preventDefault();
    toPage();
  };
  const onMenuClosed = (e: Event) => (searching.current ? e.preventDefault() : closed(e, drawn("[data-shell-menu]").at(-1)));
  const onPaletteClosed = (e: Event) => closed(e, drawn("[data-shell-search]")[0]);
  useEffect(() => {
    if (menuOpen || paletteOpen) left.current = false;
  }, [menuOpen, paletteOpen]);
  const openPalette = () => {
    remember();
    setPaletteOpen(true);
  };
  const openMenu = (e: React.MouseEvent<HTMLElement>) => {
    opener.current = e.currentTarget;
    setMenuOpen(true);
  };

  const RECENT_KEY = recentKey(props.staffId);
  const recent = useList(RECENT_KEY);
  useEffect(() => {
    if (!current) return;
    const next = [current, ...readList(RECENT_KEY).filter((x) => x !== current)].slice(0, 5);
    if (next.join() !== readList(RECENT_KEY).join()) writeList(RECENT_KEY, next);
  }, [current, RECENT_KEY]);

  // The pages this person keeps at the top (the pins of the Menu drawer too); one the acting role does not have waits for the role that has it.
  const PIN_KEY = pinKey(props.staffId);
  const pinned = useList(PIN_KEY);
  const pins = pinned.map((id) => all.find((p) => p.id === id)).filter((p): p is NavPage => !!p);
  const togglePin = (id: string) => writeList(PIN_KEY, pinned.includes(id) ? pinned.filter((x) => x !== id) : [id, ...pinned].slice(0, 8));
  const pin: Pinning = { page: all.find((p) => p.id === current), pinned, toggle: togglePin };

  const toggleCollapsed = () => setRail(!rail);
  // Ctrl/⌘+B does what the menu button of this window does: fold the sidebar, or open and close the drawer.
  const toggleMenu = () => {
    if (drawn('[data-shell-menu="beside"]').length > 0) return toggleCollapsed();
    if (paletteOpen) return;
    if (!menuOpen) remember();
    setMenuOpen(!menuOpen);
  };
  // The latest toggle, for the window key listener that is registered once.
  const toggleRef = useRef(toggleMenu);
  useEffect(() => {
    toggleRef.current = toggleMenu;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        remember();
        setMenuOpen(false); // one layer at a time: the page chosen in the search must not open behind the drawer
        setPaletteOpen((o) => !o);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const menuTabActive = !tabs.some((t) => t.id === here);

  return (
    // data-collapsed: "auto" and "open" leave the width to CSS (shell.module.css, "The 48 px icon rail"); "true"/"false" decide it.
    // Every link of the shell and of its pages, the ones in menus and drawers too, passes onClick; a router link has taken the press by then.
    <div
      className={s.shell}
      data-collapsed={mode}
      data-going={going ? "" : undefined}
      onClick={(e) => {
        const link = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
        if (link && e.isDefaultPrevented()) follow(link.href);
      }}
    >
      <a className={s.skip} href="#konten">
        Lewati ke konten
      </a>
      <TooltipProvider>
        <nav ref={sidebarRef} className={s.sidebar} data-slot="sidebar-container" aria-label="Menu utama">
          <div className={s.sideHead}>
            <Brand clinic={props.clinic} role={props.roleLabel} />
            <SearchButton className={s.sideSearch} onSearch={openPalette} />
          </div>
          <div className={s.treeScroll}>
            {pins.length > 0 && !rail && (
              <div className={s.pins}>
                <PageList title="Disematkan" pages={pins} pinned={pinned} onPin={togglePin} />
              </div>
            )}
            <Tree groups={groups} current={current} here={here} staffId={props.staffId} counts={props.menuCounts} pin={pin} sidebar collapsed={rail} />
          </div>
          <div className={s.sideFoot}>
            <FootUser {...props} saya={account} side="right" />
          </div>
        </nav>
      </TooltipProvider>
      <div className={s.main} data-light={isSummary(path) || undefined}>
        <TopBar
          {...props}
          activeCrumb={crumb}
          saya={account}
          collapsed={rail}
          going={going !== null}
          onToggleSidebar={toggleCollapsed}
          onMenu={openMenu}
          onSearch={openPalette}
        />
        {/* Each page renders its own <main> (one landmark per page). */}
        <div ref={content} id="konten" className={s.content} tabIndex={-1} onAnimationEnd={(e) => e.target === e.currentTarget && e.currentTarget.classList.remove("arrive")}>
          {children}
        </div>
      </div>
      <nav ref={tabbar} className={`${s.tabbar} bar-glass chip-track`} aria-label="Tab">
        {tabs.map((t) => {
          return (
            <Link key={t.id} href={t.href} className={s.tab} aria-current={t.id === current ? "page" : undefined}>
              <TabPlate on={t.id === here}>
                <TabIcon id={t.id} group={t.group} filled={t.id === here} />
              </TabPlate>
              <span className={s.tabLabel}>{t.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          data-shell-menu="tab"
          className={s.tab}
          aria-haspopup="dialog"
          onClick={openMenu}
        >
          <TabPlate on={menuTabActive}>
            <MenuIcon aria-hidden="true" strokeWidth={menuTabActive ? 2.5 : 1.75} />
          </TabPlate>
          <span className={s.tabLabel}>Menu</span>
        </button>
      </nav>
      <MenuSheet
        open={menuOpen}
        onOpenChange={setMenuOpen}
        shell={props}
        groups={groups}
        saya={account}
        all={all}
        pinned={pinned}
        pins={pins}
        onPin={togglePin}
        note={placeNote}
        recent={recent}
        quick={quickActionsFor(role)}
        current={current}
        here={here}
        onLeave={leave}
        onCloseAutoFocus={onMenuClosed}
      />
      <Palette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        all={all}
        note={placeNote}
        quick={quickActionsFor(role)}
        patients={PATIENT_SEARCHERS.includes(role)}
        staffId={props.staffId}
        onLeave={(href) => {
          leave();
          follow(href);
        }}
        onCloseAutoFocus={onPaletteClosed}
      />
    </div>
  );
}

function TabIcon({ id, group, filled }: { id: string; group: string; filled: boolean }) {
  const Icon = PAGE_ICON[id] ?? AREA_ICONS[group] ?? AREA_ICON.saya;
  return <Icon aria-hidden="true" className="[&_[data-tone]]:fill-none" strokeWidth={filled ? 2.4 : 1.75} />;
}

// The place of the chip on the phone bar: the capsule around the icon.
const TabPlate = ({ on, children }: { on: boolean; children: React.ReactNode }) => (
  <i className={`${s.tabPlate} ${chip(on)}`} data-here={on || undefined}>{children}</i>
);

// The row the chip stands on. One row of a track at a time: while a page is on its way that is the pressed one, not the current one.
const chip = (here: boolean) => (here ? "chip-item" : "");

// Phone tabs are read by icon first (H-19): a page's own icon where two tabs of one role
// would otherwise share their area's icon; other tabs fall back to the area icon, drawn without its tone.
const PAGE_ICON: Record<string, typeof Bell | typeof AREA_ICON.saya> = {
  "ringkasan-keuangan": AREA_ICON.keuangan,
  "ringkasan-cabang": Building2,
  "master-layanan": ClipboardList,
  "data-staf": Users,
  opname: ClipboardCheck,
  keluhan: MessageSquareWarning,
  "log-audit": ScrollText,
  "audit-internal": ShieldCheck,
  "laporan-audit": ChartColumn,
  "permintaan-klinis": ListTodo,
  lead: Target,
  "tindak-lanjut": ListTodo,
  "target-saya": Target,
  "komisi-saya": HandCoins,
  siapkan: Pill,
  serahkan: PackageCheck,
  "kartu-stok": Boxes,
  "master-item": Boxes,
  po: Truck,
  transfer: ArrowLeftRight,
  "utang-pemasok": CircleDollarSign,
  "rekap-komisi": HandCoins,
  pajak: Percent,
  situs: Globe,
  "kode-promo": Percent,
};

// The menu column uses the clinic's own area icons for every row that has one (DESIGN.md Icons: all or none).
const AREA_ICONS: Record<string, typeof AREA_ICON.saya> = AREA_ICON;

const MENU_LABEL = "text-xs font-medium text-muted-foreground"; // as the section labels of the sidebar

/** The pin beside the row of the page that is open: a tab of that row is pinned by its own name. */
type Pinning = { page?: NavPage; pinned: string[]; toggle: (id: string) => void };
function PinHere({ pin }: { pin: Pinning }) {
  const page = pin.page;
  if (!page) return null;
  const on = pin.pinned.includes(page.id);
  return (
    <button type="button" className={s.pinHere} aria-pressed={on} aria-label={`${on ? "Lepas sematan" : "Sematkan"} ${page.label}`} title={`${on ? "Lepas sematan" : "Sematkan"} ${page.label}`} onClick={() => pin.toggle(page.id)}>
      {on ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
    </button>
  );
}

type TreeProps = {
  groups: MenuGroup[];
  saya?: NavPage[]; // the Menu sheet's first group (NAV-2); beside the sidebar the user menu holds these pages (NAV-3)
  current?: string;
  here?: string; // where the chip stands: the current page, or the one that is on its way
  staffId: string;
  counts?: Promise<MenuCounts>;
  // The sidebar: every group of a short menu open, else only the current one; what the user opened or closed is remembered. Else the phone's Menu sheet: Saya first and closed,
  // every other group open (the sheet is a full page to scroll and search).
  sidebar?: boolean;
  pin?: Pinning; // the sidebar only; the drawer pins from its search
  collapsed?: boolean;
  onNavigate?: () => void;
};

function Tree({ groups, saya, current, here, staffId, counts, pin, sidebar = false, collapsed = false, onNavigate }: TreeProps) {
  const OPEN_KEY = openKey(staffId);
  const opened = useList(OPEN_KEY);
  // What is kept is the user's own choice against the start of this menu: a long one starts closed ("kasir" = opened), a short one open ("-kasir" = closed).
  const short = isShortMenu(groups);
  const keep = (key: string, on: boolean) => writeList(OPEN_KEY, on ? [...new Set([...opened, key])] : opened.filter((x) => x !== key));
  const remembered = (id: string) => (!sidebar ? undefined
    : short ? { open: !opened.includes(`-${id}`), set: (open: boolean) => keep(`-${id}`, !open) }
    : { open: opened.includes(id), set: (open: boolean) => keep(id, open) });
  const row = { current, here, counts, collapsed, onNavigate, pin: collapsed ? undefined : pin };
  // The groups the person had opened come with the first script: the chip does not slide then.
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => still(track.current), []);
  useGlide(track, `${here}|${current}`);
  return (
    <div ref={track} className={`${s.tree} chip-track`} data-still="" data-glide="off">
      {saya && (
        <Section label="Akun">
          <Group id="saya" subject="main" label="Saya" items={saya.map((p) => ({ id: p.id, label: p.label, href: p.href, pages: [p] }))} current={current} here={here} onNavigate={onNavigate}>
            <li>
              <SignOut staffId={staffId} />
            </li>
          </Group>
        </Section>
      )}
      {sectionsOf(groups).map((section) => (
        <Section key={section.label} label={section.label}>
          {section.groups.map((g) =>
            g.label === null ? <Loose key={g.id} group={g} {...row} /> : <Group key={g.id} id={g.id} subject={g.subject} remembered={remembered(g.id)} label={g.label} items={g.items} {...row} />,
          )}
        </Section>
      ))}
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={s.section}>
      <p id={id} className={`${s.sectionLabel} chip-over`}>{label}</p>
      {children}
    </div>
  );
}

// On the icon rail a row shows its name beside it, on hover and on keyboard focus.
function RailTip({ label, on, children }: { label: string; on: boolean; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {on && <TooltipContent side="right" sideOffset={6}>{label}</TooltipContent>}
    </Tooltip>
  );
}

// A group without a heading (the top one, and a group with one item for this role): its items stand alone, each with an icon, so they
// are also there on the 48 px rail.
function Loose({ group, current, here, counts, collapsed, onNavigate, pin }: { group: MenuGroup; pin?: Pinning; current?: string; here?: string; counts?: Promise<MenuCounts>; collapsed: boolean; onNavigate?: () => void }) {
  return (
    <ul className={s.loose}>
      {group.items.map((item) => {
        const on = item.pages.some((p) => p.id === current);
        const chosen = item.pages.some((p) => p.id === here);
        const Icon = AREA_ICONS[areaOf(item.id)] ?? AREA_ICON.saya;
        const link = (
          <Link href={item.href} prefetch={false} className={`${s.row} ${chip(chosen)}`} data-active-group={on} data-here={chosen || undefined} aria-current={on ? "page" : undefined} onClick={onNavigate}>
            <Tile icon={Icon} subject={group.subject} size="sm" />
            <span className={s.rowLabel}>{item.label}</span>
            <MenuCount counts={counts} ids={item.pages.map((p) => p.id)} />
          </Link>
        );
        return (
          <li key={item.id} className={on && pin ? s.pinRow : undefined}>
            {onNavigate ? link : <RailTip label={item.label} on={collapsed}>{link}</RailTip>}
            {on && pin && <PinHere pin={pin} />}
          </li>
        );
      })}
    </ul>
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
    sayLocked(); // the other tabs of this browser cover themselves
    if (staffId) {
      writeList(pinKey(staffId), null);
      writeList(recentKey(staffId), null);
      writeList(openKey(staffId), null);
    }
    forgetPage(); // the next person at this desk starts at their own home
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
        className={className ?? `${s.row} ${s.signOut}`}
        disabled={state === "busy"}
        onClick={run}
      >
        <LogOut aria-hidden="true" className="size-4 shrink-0" />
        Keluar
      </button>
      {state === "failed" && (
        <p role="alert" className={s.signOutError}>
          Belum bisa keluar. Periksa koneksi, lalu coba lagi.
        </p>
      )}
    </>
  );
}

function Group({
  id,
  subject,
  remembered,
  label,
  items,
  current,
  here,
  counts,
  collapsed = false,
  onNavigate,
  pin,
  children,
}: {
  id: string;
  subject: MenuGroup["subject"];
  remembered?: { open: boolean; set: (open: boolean) => void }; // the sidebar's stored choice; absent in the Menu sheet
  label: string;
  items: readonly MenuItem[];
  current?: string;
  here?: string;
  counts?: Promise<MenuCounts>;
  collapsed?: boolean;
  onNavigate?: () => void;
  pin?: Pinning;
  children?: React.ReactNode;
}) {
  const isCurrent = (i: MenuItem) => i.pages.some((p) => p.id === current);
  const hasCurrent = items.some(isCurrent);
  const isHere = (i: MenuItem) => i.pages.some((p) => p.id === here);
  const hasHere = items.some(isHere);
  const [sheetOpen, setSheetOpen] = useState(hasCurrent || id !== "saya");
  // The sidebar's current group is open until the user closes it on this page; the next page of the group opens it again.
  const [closed, setClosed] = useState(false);
  const [pressed, setPressed] = useState(false); // only a group that a person opens lets its rows rise
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    setClosed(false);
  }
  const open = !remembered ? sheetOpen : hasCurrent ? !closed : remembered.open;
  const setOpen = (next: boolean) => {
    if (!remembered) return setSheetOpen(next);
    if (hasCurrent) setClosed(!next);
    remembered.set(next); // the user's own click; a group that opened by itself is not stored
  };
  const Icon = AREA_ICONS[areaOfGroup(id)] ?? AREA_ICON.saya;
  const listId = `grup-${id}-${useId()}`;
  // The chip is on the page's own row; a closed group, and the rail, wear it for their page. The tile of the area is solid either way.
  const onGroup = hasHere && (collapsed || !open);
  const face = (count: boolean) => (
    <>
      <Tile icon={Icon} subject={subject} size="sm" solid={hasHere} />
      <span className={s.rowLabel}>{label}</span>
      {count && <MenuCount counts={counts} ids={items.flatMap((i) => i.pages.map((p) => p.id))} />}
      <ChevronRight aria-hidden="true" className={s.chevron} data-open={open} />
    </>
  );
  // The rail has no room for the pages: they open beside the icon.
  if (collapsed)
    return (
      <section className={s.group}>
        <DropdownMenu modal={false}>
          <RailTip label={label} on>
            <DropdownMenuTrigger asChild>
              <button type="button" className={`${s.row} ${chip(onGroup)}`} data-active-group={hasCurrent} data-here={onGroup || undefined}>{face(true)}</button>
            </DropdownMenuTrigger>
          </RailTip>
          <DropdownMenuContent side="right" align="start" sideOffset={8} className="w-auto min-w-40 max-w-64">
            <DropdownMenuLabel>{label}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {items.map((i) => (
              <DropdownMenuItem key={i.id} asChild className="aria-[current=page]:bg-tint-select aria-[current=page]:font-medium">
                <Link href={i.href} prefetch={false} aria-current={isCurrent(i) ? "page" : undefined} className="no-underline">
                  {i.label}
                  <MenuCount counts={counts} ids={i.pages.map((p) => p.id)} />
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </section>
    );
  return (
    <section className={s.group}>
      <button
        type="button"
        className={`${s.row} ${chip(onGroup)}`}
        data-active-group={hasCurrent}
        data-here={onGroup || undefined}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={(e) => {
          still(e.currentTarget.closest<HTMLElement>(".chip-track"));
          setPressed(true);
          setOpen(!open);
        }}
      >
        {face(!open)}
      </button>
      {open && (
        <ul id={listId} className={pressed ? `${s.pages} rise` : s.pages}>
          {items.map((i) => (
            <li key={i.id} className={isCurrent(i) && pin ? s.pinRow : undefined}>
              <Link href={i.href} prefetch={false} className={`${s.row} ${chip(isHere(i))}`} data-here={isHere(i) || undefined} aria-current={isCurrent(i) ? "page" : undefined} onClick={onNavigate}>
                <span className={s.rowLabel}>{i.label}</span>
                <MenuCount counts={counts} ids={i.pages.map((p) => p.id)} />
              </Link>
              {isCurrent(i) && pin && <PinHere pin={pin} />}
            </li>
          ))}
          {children}
        </ul>
      )}
    </section>
  );
}

function Brand({ clinic, role }: { clinic: string; role: string }) {
  return (
    <div className={s.brandRow}>
      <span className={s.brandMark} aria-hidden="true">
        {clinicInitials(clinic)}
      </span>
      <div className={s.brandText}>
        <span className={s.brand} title={clinic}>
          {clinic}
        </span>
        <span className={s.brandSub}>{role}</span>
      </div>
    </div>
  );
}

// Opens the command palette: a field-like button in the open sidebar; beside the rail the same field in the header where it has the room,
// else an icon, as on a phone (shell.module.css).
function SearchButton({ className, onSearch }: { className: string; onSearch: () => void }) {
  const apple = useIsApple();
  return (
    <button
      type="button"
      data-shell-search
      className={className}
      onClick={onSearch}
      aria-keyshortcuts="Control+K Meta+K"
    >
      <Search aria-hidden="true" />
      <span className={s.searchText}>
        Cari<span className="sr-only"> halaman atau aksi</span>
        <span aria-hidden="true">...</span>
      </span>
      {/* Decorative hint (the name stays "Cari halaman atau aksi"); it reads "Ctrl K" off Apple (data-ctrl). */}
      <kbd className={s.kbd} aria-hidden="true" data-ctrl={apple ? undefined : ""}>⌘K</kbd>
    </button>
  );
}

// NAV-3 user menu: the Saya pages of the role and Keluar. The same menu opens from the avatar in the header and from the foot of the
// sidebar; it also shows the clinic, the name and the acting role (PR-84).
const SAYA_ICON: Record<string, typeof Bell> = {
  "ganti-peran": UserCog,
  "ganti-cabang": Building2,
  "ganti-klinik": Hospital,
  keamanan: ShieldCheck,
  "komisi-saya": HandCoins,
  "target-saya": Target,
  "jadwal-saya": CalendarDays,
  "kehadiran-saya": Clock,
  "bayaran-saya": ReceiptText,
  "permintaan-saya": ListTodo,
  notifikasi: Bell,
  tampilan: SlidersHorizontal,
  "akses-vendor": KeyRound,
  bantuan: CircleHelp,
};
type Who = Pick<ShellProps, "staffId" | "name" | "roleLabel" | "clinic" | "tenantId" | "role" | "roles" | "activeBranchId" | "counts" | "roleCounts">;
type UserMenuProps = Who & { saya: NavPage[]; side?: "top" | "right" | "bottom"; onNavigate?: () => void };

// What waits for a role, beside its name; nothing for 0 and for a number that could not be read.
const WaitingBadge = ({ n }: { n?: number }) => !n ? null : (
  <span className="tabular ml-auto inline-flex h-[min(1.25rem,26px)] min-w-[min(1.25rem,26px)] items-center justify-center rounded-full border border-border px-1.5 text-[min(0.75rem,16px)] font-medium">
    <span aria-hidden="true">{n > 99 ? "99+" : n}</span><span className="sr-only">{`, ${n} pekerjaan menunggu`}</span>
  </span>
);
const RoleWaiting = ({ role, counts }: { role: Role; counts: Promise<RoleCounts> }) => <WaitingBadge n={use(counts)[role]} />;

function UserMenu({ staffId, name, roleLabel, clinic, saya, side = "bottom", onNavigate, children, ...p }: UserMenuProps & { children: React.ReactNode }) {
  const signOut = useSignOut(staffId);
  const [switched, switchTo, switching] = useActionState<SwitchState, FormData>(switchAction, {});
  const change = (role: Role) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ kind: "role", value: role, ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.activeBranchId ?? "" })) f.set(k, v);
    onNavigate?.();
    startTransition(() => switchTo(f));
  };
  const [shown, rest] = splitName(name, roleLabel);
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent side={side} align="end" className="w-60">
          <DropdownMenuLabel className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
            <PersonAvatar name={name} staffId={staffId} />
            <span className="grid min-w-0 leading-tight">
              <span className="text-sm leading-tight font-semibold text-foreground [overflow-wrap:anywhere]">{shown}<span className="sr-only">{rest}</span></span>
              <span>Sebagai {roleLabel}</span>
              <span className="[overflow-wrap:anywhere]">{clinic}</span>
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {/* One press changes the role and opens its first page (modules/org/context/actions.ts). */}
          {p.roles.length > 1 && (
            <>
              <DropdownMenuLabel className={MENU_LABEL}>Ganti peran</DropdownMenuLabel>
              {p.roles.map((r) => (
                <DropdownMenuItem key={r} aria-current={r === p.role ? "true" : undefined} disabled={switching} onSelect={r === p.role ? undefined : () => change(r)}>
                  {r === p.role ? <Check aria-hidden="true" className="text-primary" /> : <UserCog aria-hidden="true" className="text-muted-foreground" />}
                  <span className="min-w-0 [overflow-wrap:anywhere]">{ROLE_LABEL[r]}</span>
                  {r === p.role ? <WaitingBadge n={p.counts?.notifications} /> : p.roleCounts && <Suspense fallback={null}><RoleWaiting role={r} counts={p.roleCounts} /></Suspense>}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          {[{ id: "saya", label: "Saya", href: "/saya" }, ...saya].map((p) => {
            const Icon = SAYA_ICON[p.id] ?? CircleUser;
            return (
              <DropdownMenuItem key={p.id} asChild>
                <Link href={p.href} prefetch={false} className="no-underline" onClick={onNavigate}>
                  <Icon aria-hidden="true" className="text-muted-foreground" />
                  {p.label}
                </Link>
              </DropdownMenuItem>
            );
          })}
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
            {signOut.state === "failed" ? "Belum bisa keluar. Coba lagi" : "Keluar"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {switched.error && !switching && <p role="alert" className={s.signOutError}>{switched.error}</p>}
      {/* Outside the menu (only menu items belong in role="menu"); announced once. */}
      {signOut.state === "failed" && (
        <p role="alert" className="sr-only">
          Belum bisa keluar. Periksa koneksi, lalu coba lagi.
        </p>
      )}
    </>
  );
}

function FootUser(props: UserMenuProps) {
  const [shown, rest] = splitName(props.name, props.roleLabel);
  return (
    <UserMenu {...props}>
      <button type="button" className={s.footUser}>
        <PersonAvatar name={props.name} staffId={props.staffId} />
        <span className={s.footMeta}>
          <span className={s.footName}>{shown}</span>
          <span className="sr-only">{rest}</span>
          <span className={s.footRole}>Sebagai {props.roleLabel}</span>
          <span className="sr-only">, buka menu akun</span>
        </span>
        <ChevronsUpDown aria-hidden="true" className={s.updown} />
      </button>
    </UserMenu>
  );
}

// The branch every page works in (NAV-3, PR-84), as Volum's workspace switcher. The menu posts the same switch, with the same checks, as
// Saya › Ganti Cabang (modules/org/context/actions.ts), and ends on the page the user was on (switch-target.ts). With one branch there is
// nothing to open.
function BranchSwitcher({ branches, activeBranchId, tenantWide, ...p }: ShellProps) {
  const [state, action, pending] = useActionState<SwitchState, FormData>(switchAction, {});
  const current = branches.find((b) => b.id === activeBranchId);
  const label = current?.name ?? (tenantWide ? "Semua Cabang" : (branches[0]?.name ?? ""));
  const face = (name: string, all: boolean, short = false) => (
    <>
      <span className={s.branchMark} aria-hidden="true">
        {all ? <Building2 /> : branchMark(name, branches)}
      </span>
      <span className={s.branchName}>{name}</span>
      {/* A phone has room for the branch's own word only ("Kemang"), and only at normal text size (shell.module.css). */}
      {short && <span className={s.branchShort} aria-hidden="true">{all ? name : name.slice(sharedPrefix(branches).length)}</span>}
    </>
  );
  if (branches.length < 2) return <div className={s.branchBox}><span className={s.branch}>{face(label, !current && tenantWide, true)}</span></div>;
  const choose = (value: string) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ kind: "branch", value, ctx_t: p.tenantId, ctx_r: p.role, ctx_b: activeBranchId ?? "", from: `${window.location.pathname}${window.location.search}` })) f.set(k, v);
    startTransition(() => action(f));
  };
  const options = [...(tenantWide ? [{ id: "semua", name: "Semua Cabang" }] : []), ...branches];
  return (
    <div className={s.branchBox}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className={s.branch} aria-busy={pending || undefined} disabled={pending}>
            <span className="sr-only">Ganti cabang. Cabang aktif: {label}</span>
            <span className="contents" aria-hidden="true">{face(label, !current && tenantWide, true)}</span>
            <ChevronsUpDown aria-hidden="true" className={s.updown} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className={MENU_LABEL}>Cabang</DropdownMenuLabel>
          {options.map((b) => {
            const on = b.id === (current?.id ?? (tenantWide ? "semua" : branches[0].id));
            return (
              <DropdownMenuItem key={b.id} aria-current={on ? "true" : undefined} onSelect={on ? undefined : () => choose(b.id)} className={s.branchItem}>
                {face(b.name, b.id === "semua")}
                {on && <Check aria-hidden="true" className="ml-auto text-primary" />}
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="grid text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">
            <span>{p.clinic}</span>
            <span>Sebagai {p.roleLabel}</span>
          </DropdownMenuLabel>
          {p.canSwitchClinic && (
            <>
              <DropdownMenuItem asChild>
                <Link href="/saya/klinik" prefetch={false} className="no-underline">
                  <Hospital aria-hidden="true" className="text-muted-foreground" />
                  Ganti Klinik
                </Link>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {state.error && !pending && <p role="alert" className={s.switchError}>{state.error}</p>}
    </div>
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

// The line under the header (styles/layer.css, [data-going]) in words. It waits as long as the line does, so a quick page says nothing.
function OnItsWay() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 120);
    return () => clearTimeout(t);
  }, []);
  return late && "Memuat";
}

function TopBar(
  props: ShellProps & {
    activeCrumb: { group: string; page: string } | null;
    saya: NavPage[];
    collapsed: boolean;
    going: boolean; // a page is on its way
    onToggleSidebar: () => void;
    onMenu: (e: React.MouseEvent<HTMLElement>) => void;
    onSearch: () => void;
  },
) {
  const scrolled = useScrolled();
  const quick = quickActionsFor(props.role);
  const notes = props.counts?.notifications ?? 0;
  return (
    <header data-slot="shell-header" className={scrolled ? `${s.topbar} bar-glass` : s.topbar} data-scrolled={scrolled || undefined}>
      <button
        type="button"
        data-shell-menu="beside"
        className={`${s.iconButton} ${s.menuBeside}`}
        onClick={props.onToggleSidebar}
        aria-label={props.collapsed ? "Bentangkan menu samping" : "Ciutkan menu samping"}
        aria-expanded={!props.collapsed}
      >
        <PanelLeft aria-hidden="true" />
      </button>
      {/* Below 1180 px: the drawer over the page, which keeps its width. On a phone it is the one of the tab "Menu", within reach of the other hand. */}
      <button type="button" data-shell-menu="over" className={`${s.iconButton} ${s.menuOver}`} onClick={props.onMenu} aria-haspopup="dialog" aria-label="Buka navigasi">
        <PanelLeft aria-hidden="true" />
      </button>
      <span className={s.divider} aria-hidden="true" />
      <BranchSwitcher {...props} />
      {/* PR-84 and the place in the menu, for assistive technology; the eye finds them in the switcher, the user menu and the sidebar. */}
      <span className="sr-only" data-slot="active-context">
        {props.clinic} · {props.name} · Sebagai {props.roleLabel}
      </span>
      {/* On paper this line stands for the menu and the top bar (globals.css): whose page it is and who printed it. */}
      <p className="m-0 hidden" data-slot="paper-head">
        {props.clinic} · {props.branches.find((b) => b.id === props.activeBranchId)?.name ?? (props.tenantWide ? "Semua Cabang" : (props.branches[0]?.name ?? ""))} · dicetak oleh {props.name}
      </p>
      {props.activeCrumb && (
        <span className="sr-only" data-slot="shell-crumb">
          {props.activeCrumb.group ? `${props.activeCrumb.group} · ` : ""}
          {props.activeCrumb.page}
        </span>
      )}
      <div className={s.actions}>
        <SearchButton className={`${s.iconButton} ${s.headSearch}`} onSearch={props.onSearch} />
        {quick.length > 0 && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" className={`${s.iconButton} ${s.regularOnly}`} aria-label="Aksi cepat">
                <Plus aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel className={MENU_LABEL}>Aksi cepat</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {quick.map((a) => (
                <DropdownMenuItem key={a.id} asChild>
                  <Link href={a.href} prefetch={false} className="no-underline">
                    <Plus aria-hidden="true" className="text-muted-foreground" />
                    {a.label}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {hasInbox(props.role) && (
          <Link className={`${s.iconButton} ${s.regularOnly}`} href="/pesan" aria-label="Pesan">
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
        {/* On a phone only: from 700 px the foot of the sidebar has the same menu (AU-people-settings-35). */}
        <UserMenu {...props}>
          {/* The name is text, not an aria-label: that would have to begin with the initials that are drawn (WCAG 2.5.3). */}
          <button type="button" className={`${s.iconButton} ${s.phoneOnly}`}>
            <span className="sr-only">Akun {props.name}</span>
            <PersonAvatar name={props.name} staffId={props.staffId} />
          </button>
        </UserMenu>
      </div>
      <span role="status" className="sr-only">{props.going && <OnItsWay />}</span>
    </header>
  );
}

function MenuSheet(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  shell: ShellProps;
  groups: MenuGroup[];
  saya: NavPage[];
  all: NavPage[];
  pinned: string[];
  pins: NavPage[];
  onPin: (id: string) => void;
  note: (p: NavPage) => string | undefined;
  recent: string[];
  quick: QuickAction[]; // the phone's top bar has no "+"
  current?: string;
  here?: string;
  onLeave: () => void; // a page was chosen
  onCloseAutoFocus: (e: Event) => void;
}) {
  const [q, setQ] = useState("");
  const { staffId, clinic, roleLabel, menuCounts } = props.shell;
  const { pinned, pins: pinnedPages, onPin: togglePin } = props;
  const byId = new Map(props.all.map((p) => [p.id, p]));
  const recentPages = props.recent.map((id) => byId.get(id)).filter((p): p is NavPage => !!p && p.id !== props.current);
  const close = props.onLeave;
  const hits = matchPages(props.all, q);
  const actions = q.trim() ? matchPages(props.quick, q) : [];
  const leaving = q.trim() !== "" && matchPages([SIGN_OUT], q).length > 0;
  return (
    <DialogPrimitive.Root open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={`${s.overlay} overlay-scrim`} />
        <DialogPrimitive.Content className={`${s.sheet} overlay-drawer`} aria-describedby={undefined} onCloseAutoFocus={props.onCloseAutoFocus}>
          <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
          <div className={s.sheetHead}>
            <Brand clinic={clinic} role={roleLabel} />
            <DialogPrimitive.Close className={s.iconButton} aria-label="Tutup menu">
              <X aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
          <label className={s.searchField}>
            <Search aria-hidden="true" />
            <input
              type="search"
              placeholder="Cari..."
              aria-label="Cari halaman"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <div className={s.sheetBody}>
            {q.trim() ? (
              hits.length + actions.length === 0 && !leaving ? (
                <p className={s.empty} role="status">
                  Tidak ada halaman untuk pencarian ini.
                </p>
              ) : (
                <>
                  {actions.length > 0 && <PageList title="Aksi cepat" icon={Plus} pages={actions} onNavigate={close} />}
                  {leaving && <Section label="Akun"><SignOut staffId={staffId} /></Section>}
                  {hits.length > 0 && <PageList title="Hasil" pages={hits.map((p) => ({ ...p, note: props.note(p) }))} pinned={pinned} onPin={togglePin} onNavigate={close} current={props.current} here={props.here} />}
                </>
              )
            ) : (
              <>
                {pinnedPages.length > 0 && (
                  <PageList title="Disematkan" pages={pinnedPages} pinned={pinned} onPin={togglePin} onNavigate={close} />
                )}
                <Tree groups={props.groups} saya={props.saya} current={props.current} here={props.here} staffId={staffId} counts={menuCounts} onNavigate={close} />
                {/* Shortcuts come after the menu, as nothing stands before it in Volum; the search in the header offers the quick actions at once. */}
                {props.quick.length > 0 && (
                  <PageList title="Aksi cepat" icon={Plus} pages={props.quick} onNavigate={close} />
                )}
                {recentPages.length > 0 && (
                  <PageList title="Terakhir dibuka" icon={Clock} pages={recentPages} onNavigate={close} />
                )}
              </>
            )}
          </div>
          <div className={s.sideFoot}>
            <FootUser {...props.shell} saya={props.saya} side="top" onNavigate={close} />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function PlaceNote({ text }: { text?: string }) {
  return text ? <span className="block text-xs text-muted-foreground"><span className="sr-only">, </span>{text}</span> : null;
}

function PageList(props: {
  title: string;
  pages: readonly (QuickAction & { note?: string })[]; // a menu page or a quick action
  current?: string;
  here?: string;
  pinned?: string[];
  icon?: typeof Clock;
  onPin?: (id: string) => void;
  onNavigate?: () => void;
}) {
  return (
    <section className={s.section}>
      <h2 className={s.sectionLabel}>{props.title}</h2>
      <ul className={`${s.loose} chip-track`}>
        {props.pages.map((p) => {
          const isPinned = props.pinned?.includes(p.id);
          const Icon = props.icon ?? AREA_ICONS[areaOf(p.id)] ?? AREA_ICON.saya;
          return (
            <li key={p.id} className={s.pinRow}>
              <Link
                href={p.href}
                prefetch={false}
                className={`${s.row} ${chip(p.id === props.here)}`}
                data-here={p.id === props.here || undefined}
                aria-current={p.id === props.current ? "page" : undefined}
                onClick={props.onNavigate}
              >
                <Tile icon={Icon} subject={subjectOf(p.href)} size="sm" />
                <span className={s.rowLabel}>{p.label}<PlaceNote text={p.note} /></span>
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
  note: (p: NavPage) => string | undefined; // the second line of a page whose name another page has too
  quick: { id: string; label: string; href: string }[];
  patients: boolean; // the role may search patients (PR-76): the section Pasien
  staffId: string;
  onLeave: (href: string) => void; // a page was chosen
  onCloseAutoFocus: (e: Event) => void;
}) {
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState("");
  const router = useRouter();
  const hits = matchPages(props.all, q).slice(0, 14);
  const actions = matchPages(props.quick, q);
  const signOut = useSignOut(props.staffId);
  const leaving = q.trim() !== "" && matchPages([SIGN_OUT], q).length > 0;
  const go = (href: string) => {
    if (!props.open) return; // a second Enter while the search closes
    setQ("");
    props.onLeave(href);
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
        <DialogPrimitive.Overlay className={`${s.overlay} overlay-scrim`} />
        <DialogPrimitive.Content className={`${s.palette} overlay-menu`} aria-describedby={undefined} onCloseAutoFocus={props.onCloseAutoFocus}>
          <DialogPrimitive.Title className="sr-only">Cari</DialogPrimitive.Title>
          <Command shouldFilter={false} value={selected} onValueChange={setSelected} className="rounded-none p-0">
            <CommandInput
              autoFocus
              placeholder={props.patients ? "Cari halaman, aksi atau pasien" : "Cari halaman atau aksi"}
              aria-label={props.patients ? "Cari halaman, aksi atau pasien" : "Cari halaman atau aksi"}
              value={q}
              onValueChange={setQ}
              className="h-12 pr-9"
            />
            <CommandList className="max-h-[min(18rem,60vh)] p-1">
              {actions.length === 0 && hits.length === 0 && !leaving && !(props.patients && wantsPatients(q)) && (
                <CommandEmpty role="status">Tidak ada hasil untuk pencarian ini.</CommandEmpty>
              )}
              {actions.length > 0 && (
                <CommandGroup heading="Aksi cepat">
                  {actions.map((a) => (
                    <CommandItem key={a.id} value={`action-${a.id}`} onSelect={() => go(a.href)} className="p-0">
                      <Link
                        href={a.href}
                        prefetch={false}
                        onClick={onHit}
                        className={HIT}
                      >
                        <Plus aria-hidden="true" />
                        <span>{a.label}</span>
                      </Link>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {leaving && (
                <CommandGroup heading="Akun">
                  <CommandItem value="action-keluar" disabled={signOut.state === "busy"} onSelect={() => void signOut.run()} className="text-destructive">
                    <LogOut aria-hidden="true" />
                    <span>{signOut.state === "failed" ? "Belum bisa keluar. Coba lagi" : SIGN_OUT.label}</span>
                  </CommandItem>
                </CommandGroup>
              )}
              {hits.length > 0 && (
                <CommandGroup heading="Halaman">
                  {hits.map((p) => (
                    <CommandItem key={p.id} value={`page-${p.id}`} onSelect={() => go(p.href)} className="p-0">
                      <Link
                        href={p.href}
                        prefetch={false}
                        onClick={onHit}
                        className={HIT}
                      >
                        <ArrowRight aria-hidden="true" />
                        <span>{p.label}<PlaceNote text={props.note(p)} /></span>
                      </Link>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {props.patients && <PatientHits q={q} onGo={go} onSelect={setSelected} />}
            </CommandList>
          </Command>
          <DialogPrimitive.Close className={`${s.iconButton} ${s.paletteClose}`} aria-label="Tutup pencarian">
            <X aria-hidden="true" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
