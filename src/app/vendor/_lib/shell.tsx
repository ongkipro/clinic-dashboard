// The shell of the console (Konsol Pengelola; UI-17, 19 §3): the frame of the clinic app (components/shell/frame.tsx and shell.module.css) with the
// console's own menu, bell, search and account menu; its accent is the one difference (`data-console`, rail.tsx).
// No inline style (SEC-21 CSP): what opens is a native popover, <details> or <dialog>, never a Radix layer, whose scroll lock writes a style element.
// The page itself renders no <button> on a read-only route (tests/vendor/tree.spec.ts).
import { Activity, Bell, Building2, Cable, ChevronRight, ClipboardCheck, FileText, Flag, Globe, House, Inbox, KeyRound, Landmark, LifeBuoy, Lock, Megaphone, Palette, Receipt, ScrollText, Shield, ShieldCheck, TriangleAlert, Users, X } from "lucide-react";
import Link from "next/link";
import { headers } from "next/headers";
import { BarFrame, Brand, FootFace } from "../../../components/shell/frame";
import { KnownCount } from "../../../components/shell/menu-count";
import f from "../../../components/shell/shell.module.css";
import { BackLink } from "../../../components/templates/back-link";
import { PersonAvatar } from "../../../components/templates/person";
import { PageTitle } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { MENU_BOX, NATIVE_ROW } from "../../../components/ui/menu-styles";
import { Notice } from "../../../components/ui/notice";
import { PopLayer } from "../../../components/ui/pop-layer";
import { EmptyState } from "../../../components/ui/states";
import { StateTile } from "../../../components/ui/state-tile";
import { Tile } from "../../../components/ui/tile";
import { PRODUCT } from "../../../lib/product";
import { bellLines, NO_NAME, pageCount } from "../../../modules/vendor/home/labels";
import type { Subject } from "../../../styles/tokens";
import { EntryFrame } from "../../(auth)/entry-frame";
import { DetailsMenu } from "./details-menu";
import { MarkFrame } from "./mark";
import { CurrentInView, MenuButtons, MenuSection, ShellFrame } from "./rail";
import type { ConsoleUser, VendorRole } from "./server";
import { PintuKhususScene } from "./scene";
import { ConsoleSearch, ConsoleSearchButton, type Found } from "./search";
import { ReverifyDialog, ReverifyHere } from "./reverify";
import { VENDOR_ROLE_LABEL } from "./roles";
import { VendorSignOut } from "./sign-out";
import { BannerEnd } from "../sesi/session-actions";

// House date-time format of the console: "1 Des 2026, 01.40 WIB" (vendor staff read WIB).
const AT = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const whenWib = (iso: string | Date) => `${AT.format(typeof iso === "string" ? new Date(iso) : iso)} WIB`;
/** The same in a table cell: day, and the time under it, so a date never takes the width of the column that names the row. */
export function WhenCell({ at, before }: { at: string | Date; before?: string }) {
  const [date, time] = whenWib(at).split(", ");
  return <span className="whitespace-nowrap">{before}{date}<span className="block text-xs text-muted-foreground">{time}</span></span>;
}
// One branch time-zone label (UI-6).
export const ZONE_LABEL: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };

export { VENDOR_ROLE_LABEL };

export const VENDOR_ROLES = ["platform_owner", "onboarding", "support", "vendor_finance", "vendor_auditor"] as const satisfies readonly VendorRole[];

// The menu (VENDOR-PLAN 4): Beranda alone, then three labelled groups. A group has the colour of its subject (DESIGN.md Subjects), Tagihan
// Server that of money and goods. `words`: what somebody may type to find the page; never shown.
export type NavGroup = "" | "Klinik" | "Layanan" | "KlinikMu";
export type VendorNavEntry = { href: string; label: string; icon: typeof Building2; roles: readonly VendorRole[]; group: NavGroup; subject: Subject; words?: string; menu?: false; under?: string }; // under: the menu row a page without its own row belongs to
export const VENDOR_NAV: readonly VendorNavEntry[] = [
  { href: "/vendor", label: "Beranda", icon: House, roles: VENDOR_ROLES, group: "", subject: "main", words: "dashboard home ringkasan tugas perlu ditangani" },
  { href: "/vendor/tenant", label: "Klinik", icon: Building2, roles: VENDOR_ROLES, group: "Klinik", subject: "main", words: "tenant daftar perusahaan cabang" },
  { href: "/vendor/tenant/[id]", label: "Detail Klinik", icon: Building2, roles: VENDOR_ROLES, group: "Klinik", subject: "main", menu: false },
  { href: "/vendor/onboarding", label: "Penyiapan Klinik", icon: ClipboardCheck, roles: ["onboarding", "platform_owner"], group: "Klinik", subject: "main", words: "onboarding ceklis go live mulai beroperasi klinik baru" },
  // HYG-AUDIT-94: the site's Ajukan Demo applications, for the two roles /kebijakan-privasi names (drizzle/0185).
  { href: "/vendor/pengajuan-demo", label: "Pengajuan Demo", icon: Inbox, roles: ["platform_owner", "onboarding"], group: "Klinik", subject: "main", words: "lead calon pelanggan prospek hubungi penawaran" },
  { href: "/vendor/tagihan", label: "Tagihan Server", icon: Receipt, roles: ["vendor_finance", "platform_owner", "vendor_auditor"], group: "Klinik", subject: "goods", words: "invoice biaya langganan pembayaran transfer pajak ppn rekening" },
  { href: "/vendor/gangguan", label: "Gangguan & Pengumuman", icon: Megaphone, roles: VENDOR_ROLES, group: "Layanan", subject: "office", words: "incident insiden pemeliharaan maintenance notice down" },
  { href: "/vendor/kesehatan", label: "Kesehatan Sistem", icon: Activity, roles: ["platform_owner", "support"], group: "Layanan", subject: "office", words: "platform status antrean backup error webhook integrasi whatsapp satusehat pembayaran worker" },
  // One row for all that belongs to the site of a clinic (AU-growth-vendor-32); the other three are its tabs (SiteTabs), at their own addresses and for their own roles.
  { href: "/vendor/domain", label: "Situs Klinik", icon: Globe, roles: ["platform_owner", "onboarding", "support"], group: "Layanan", subject: "office", words: "domain dns cname cloudflare turnstile sertifikat alamat situs subdomain sambungan api kunci akses key token widget desain tampilan izin fitur khusus flag" },
  { href: "/vendor/sambungan-api", label: "Sambungan API", icon: Cable, roles: ["platform_owner", "onboarding", "support"], group: "Layanan", subject: "office", menu: false, under: "/vendor/domain" },
  { href: "/vendor/sesi", label: "Sesi Dukungan", icon: LifeBuoy, roles: ["support", "onboarding", "platform_owner", "vendor_auditor"], group: "Layanan", subject: "office", words: "support bantuan akses izin owner" },
  { href: "/vendor/pemulihan", label: "Pemulihan Akses", icon: KeyRound, roles: ["platform_owner", "onboarding", "support"], group: "Layanan", subject: "office", words: "lupa kata sandi ponsel hilang autentikator owner recovery reset tautan" },
  { href: "/vendor/tim", label: "Tim", icon: Users, roles: ["platform_owner"], group: "KlinikMu", subject: "care", words: "vendor staf anggota undang peran akses autentikator" },
  { href: "/vendor/audit", label: "Catatan Aktivitas", icon: ScrollText, roles: ["platform_owner", "vendor_auditor"], group: "KlinikMu", subject: "care", words: "audit log riwayat aksi ekspor csv" },
  { href: "/vendor/profil", label: "Profil Perusahaan", icon: Landmark, roles: ["platform_owner"], group: "KlinikMu", subject: "care", words: "vendor badan usaha nib pse npwp lokasi data alamat jaringan ip bukti kepatuhan" },
  { href: "/vendor/templat", label: "Dokumen Klinik", icon: FileText, roles: ["platform_owner"], group: "KlinikMu", subject: "care", words: "templat global kebijakan privasi syarat ketentuan pembatalan legal perjanjian pengolahan data naskah situs" },
  { href: "/vendor/flag", label: "Fitur Khusus Klinik", icon: Flag, roles: ["platform_owner"], group: "KlinikMu", subject: "care", menu: false, under: "/vendor/domain" },
  { href: "/vendor/desain-situs", label: "Desain Situs Klinik", icon: Palette, roles: ["platform_owner"], group: "KlinikMu", subject: "care", menu: false, under: "/vendor/domain" },
];
const GROUPS: readonly NavGroup[] = ["", "Klinik", "Layanan", "KlinikMu"];
// Not a menu row: it stands in the account menu (foot and avatar) and in the search.
const ACCOUNT = { href: "/vendor/keamanan", label: "Keamanan Akun", icon: ShieldCheck, subject: "care" as Subject, words: "password kata sandi totp autentikator sesi perangkat" };

/** The name of a page as the menu gives it; a page takes its title from here, so both never differ. */
export const pageName = (href: string): string => [...VENDOR_NAV, ACCOUNT].find((p) => p.href === href)?.label ?? "Konsol Pengelola";

const holds = (held: readonly VendorRole[], wanted: readonly VendorRole[]) => wanted.some((r) => held.includes(r));
export const navFor = (roles: readonly VendorRole[]): VendorNavEntry[] => VENDOR_NAV.filter((p) => p.menu !== false && holds(roles, p.roles));
export function mayOpen(roles: readonly VendorRole[], href: string): boolean {
  const p = VENDOR_NAV.find((x) => x.href === href);
  return p !== undefined && holds(roles, p.roles);
}

// A tenant's own views (19 §3 Tenant ▸ Ringkasan · Cabang · Onboarding · Tagihan · Sesi Dukungan · Audit). Ringkasan and
// Cabang are the detail page itself; every other view opens filtered to the tenant. A view is listed only for a role its menu entry
// admits (absent, never disabled; NAV-1). `here` marks the current one.
const TENANT_VIEWS = [
  { label: "Ringkasan", section: "/vendor/tenant", href: (id: string) => `/vendor/tenant/${id}` },
  { label: "Penyiapan", section: "/vendor/onboarding", href: (id: string) => `/vendor/onboarding/${id}` },
  { label: "Tagihan", section: "/vendor/tagihan", href: (id: string) => `/vendor/tagihan/${id}` },
  { label: "Sesi Dukungan", section: "/vendor/sesi", href: (id: string) => `/vendor/sesi?tenant=${id}` },
  { label: "Aktivitas", section: "/vendor/audit", href: (id: string) => `/vendor/audit?tenant=${id}` },
] as const;
export function tenantViews(roles: readonly VendorRole[], id: string, here: string): { label: string; href: string; active: boolean }[] {
  return TENANT_VIEWS.filter((v) => mayOpen(roles, v.section)).map((v) => ({ label: v.label, href: v.href(id), active: v.section === here }));
}

const TENANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type TenantParam = { kind: "none" } | { kind: "tenant"; id: string } | { kind: "invalid" };
export function tenantParam(v: string | string[] | undefined): TenantParam {
  if (v === undefined) return { kind: "none" };
  return typeof v === "string" && TENANT_ID.test(v) ? { kind: "tenant", id: v } : { kind: "invalid" };
}

// Breadcrumb section of a page: the menu label of its route, also for a page the role may not open (the permission state keeps a
// truthful crumb).
const underPage = (current: string, href: string) => current === href || (href !== "/vendor" && current.startsWith(`${href}/`));
/** The menu row (icon, subject) a page belongs to. */
const rowOf = (current: string) => VENDOR_NAV.find((p) => p.href === current)?.under ?? current;
export const entryOf = (current: string) => [...VENDOR_NAV.filter((p) => p.menu !== false), ACCOUNT].find((p) => underPage(rowOf(current), p.href));

const SITE_TABS = [
  { href: "/vendor/domain", label: "Domain" }, { href: "/vendor/sambungan-api", label: "Sambungan API" }, { href: "/vendor/desain-situs", label: "Desain" }, { href: "/vendor/flag", label: "Izin" },
];
/** The parts of Situs Klinik this person may open; a tab he may not open is absent. */
export function SiteTabs({ roles, here }: { roles: readonly VendorRole[]; here: string }) {
  return <LinkTabs as="nav" label="Bagian Situs Klinik" items={SITE_TABS.filter((t) => mayOpen(roles, t.href)).map((t) => ({ ...t, active: t.href === here }))} />;
}

// The bell: what this person can act on, a line per kind (the same source as Beranda, vendor_home_queue). Nothing is stored or marked read:
// a line goes when its matter is done.
function BellMenu({ user }: { user: ConsoleUser }) {
  const lines = bellLines(user.around?.todo ?? {});
  const n = lines.reduce((sum, l) => sum + l.n, 0);
  const unread = !user.around; // the read failed: said on the closed bell too, or it would look like nothing waits
  return (
    <DetailsMenu className="relative flex-none">
      <summary className={`${f.iconButton} list-none [&::-webkit-details-marker]:hidden`} aria-label={unread ? "Perlu ditangani, belum bisa dimuat" : n > 0 ? `Perlu ditangani, ${n}` : "Perlu ditangani"} title="Perlu ditangani">
        <Bell aria-hidden="true" />
        {(unread || n > 0) && <span aria-hidden="true" className={f.countBadge}>{unread ? "!" : n > 99 ? "99+" : n}</span>}
      </summary>
      {/* on a phone the bell is not the last control, so the box follows the screen, not the button */}
      <div className={`overlay-menu ${MENU_BOX} absolute top-[calc(100%+4px)] right-0 z-50 w-80 max-w-[calc(100vw-1.5rem)] max-[699px]:fixed max-[699px]:top-[calc(60px+var(--notice,0px))] max-[699px]:right-3`}>
        <p className="m-0 px-2 py-1.5 text-sm font-semibold">Perlu ditangani</p>
        {lines.length > 0 ? (
          <ul className="m-0 max-h-[50dvh] list-none overflow-y-auto p-0">
            {lines.map((l) => (
              <li key={l.kind}>
                <Link prefetch={false} className={NATIVE_ROW} href={l.href}>
                  <Tile size="sm" icon={entryOf(l.page)?.icon ?? Bell} subject={entryOf(l.page)?.subject} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{l.label}</span>
                  <span className="tabular text-xs font-medium text-muted-foreground">{l.n}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 px-2 pb-2 text-sm text-muted-foreground">{user.around ? "Tidak ada yang menunggu Anda." : "Daftar ini belum bisa dimuat. Muat ulang halaman."}</p>
        )}
        <div className="mt-1 border-t border-border pt-1">
          <Link prefetch={false} className={NATIVE_ROW} href="/vendor">
            <House aria-hidden="true" />
            Buka Beranda
          </Link>
        </div>
      </div>
    </DetailsMenu>
  );
}

const rolesOf = (user: ConsoleUser) => user.roles.map((r) => VENDOR_ROLE_LABEL[r]).join(" · ");
// Who is signed in, Keamanan Akun and Keluar. Two of them, because each stands at its own button: over the foot of the sidebar or the drawer, and
// under the header on a phone.
function AccountMenu({ id, user, className }: { id: string; user: ConsoleUser; className: string }) {
  return (
    <PopLayer id={id} className={`overlay-menu ${MENU_BOX} w-60 max-w-[calc(100vw-1.5rem)] ${className}`}>
      <div className="flex min-w-0 items-center gap-2 px-2 py-1.5">
        <PersonAvatar name={user.name} />
        <span className="grid min-w-0">
          <span className="text-sm font-semibold [overflow-wrap:anywhere]">{user.name}</span>
          <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{rolesOf(user)}</span>
        </span>
      </div>
      <div className="mt-1 border-t border-border pt-1">
        <Link prefetch={false} className={NATIVE_ROW} href={ACCOUNT.href}>
          <ACCOUNT.icon aria-hidden="true" />
          {ACCOUNT.label}
        </Link>
      </div>
      <div className="mt-1 border-t border-border pt-1">
        <VendorSignOut menu />
      </div>
    </PopLayer>
  );
}
const FootUser = ({ user }: { user: ConsoleUser }) => (
  <div className={f.sideFoot}>
    <button type="button" className={f.footUser} popoverTarget="akun-konsol" title={user.name}>
      <FootFace avatar={<PersonAvatar name={user.name} />} name={user.name} role={rolesOf(user)} />
    </button>
  </div>
);

// `leaf`: a detail page names its record. One way back ("‹ Klinik") then stands above the page, as in the clinic app.
export function ConsoleShell({ user, current, leaf, children }: { user: ConsoleUser; current: string; leaf?: string; children: React.ReactNode }) {
  const pages = navFor(user.roles);
  const groups = GROUPS.map((g) => ({ label: g, items: pages.filter((p) => p.group === g) })).filter((g) => g.items.length > 0);
  const here = entryOf(current);
  const section = here?.label ?? null;
  const todo = user.around?.todo ?? {};
  // The search knows only what this person may open: his own pages, and the clinics that Klinik lists for every role.
  const found: Found[] = [
    ...[...pages, ACCOUNT].map((p) => ({ key: p.href, href: p.href, label: p.label, words: p.words ?? "", kind: "page" as const, icon: <Tile size="sm" icon={<p.icon />} subject={p.subject} /> })),
    ...(user.around?.clinics ?? []).map((c) => ({ key: c.id, href: `/vendor/tenant/${c.id}`, label: c.name ?? NO_NAME, note: c.codes.join(", "), words: c.codes.join(" "), kind: "clinic" as const, icon: <Tile size="sm" icon={<Building2 />} subject="main" /> })),
  ];

  const brand = <Brand mark={<Shield className="size-1/2" />} name={PRODUCT} sub="Konsol Pengelola" />;
  const isHere = (href: string) => underPage(rowOf(current), href);
  const navList = (
    <div className={`${f.tree} chip-track`} data-still="" data-glide="off">
      {groups.map((g) => {
        const rows = g.items.map((p) => (
          <li key={p.href}>
            <Link className={isHere(p.href) ? `${f.row} chip-item` : f.row} href={p.href} aria-current={isHere(p.href) ? "page" : undefined} data-here={isHere(p.href) || undefined} title={p.label} prefetch={false}>
              <Tile size="sm" icon={p.icon} subject={p.subject} />
              <span className={f.rowLabel}>{p.label}</span>
              <KnownCount n={pageCount(todo, p.href)} of={p.href} words="perlu ditangani" />
            </Link>
          </li>
        ));
        return g.label
          ? <MenuSection key={g.label} label={g.label} here={g.items.some((p) => isHere(p.href))} waiting={g.items.reduce((n, p) => n + pageCount(todo, p.href), 0)}>{rows}</MenuSection>
          : <div key="utama" className={f.section}><ul className={f.loose} aria-label="Utama">{rows}</ul></div>;
      })}
    </div>
  );

  return (
    <ShellFrame>
      <a className={f.skip} href="#konten">
        Lewati ke isi
      </a>
      <aside className={f.sidebar} data-slot="sidebar-container">
        <div className={f.sideHead}>
          {brand}
          <ConsoleSearchButton place="side" />
        </div>
        <nav className={f.treeScroll} aria-label="Konsol Pengelola">
          <CurrentInView at={current} />
          {navList}
        </nav>
        <FootUser user={user} />
      </aside>
      <div className={f.main} data-light={current === "/vendor" || undefined}>
        <BarFrame>
          <MenuButtons menu="menu-konsol" />
          <span className={f.divider} aria-hidden="true" />
          <div className={f.branchBox}>
            <span className={f.branch}>
              <span className={f.branchMark} aria-hidden="true">K</span>
              <span className={f.branchName}>{PRODUCT}</span>
              <span className={f.branchShort} aria-hidden="true">{PRODUCT}</span>
            </span>
          </div>
          <span className="sr-only" data-slot="shell-crumb">{["Konsol Pengelola", section, leaf].filter(Boolean).join(" · ")}</span>
          <div className={f.actions}>
            <ConsoleSearchButton place="bar" />
            <BellMenu user={user} />
            {/* On a phone only: from 700 px the foot of the sidebar has the same menu. */}
            <button type="button" className={`${f.iconButton} ${f.phoneOnly}`} popoverTarget="akun-konsol-atas">
              <span className="sr-only">Akun {user.name}</span>
              <PersonAvatar name={user.name} />
            </button>
          </div>
        </BarFrame>
        <ReverifyDialog name={user.name} session={user.session} />
        <div id="konten" tabIndex={-1} className={f.content}>
          <main className="min-w-0 text-sm/[1.4286]">
            {(user.sessions ?? []).map((x) => (
              // UI-17 / 17 :270: the clinic, the end time and Akhiri, in --warning.
              <Notice key={x.id} tone="warning" className="mb-4" data-support-session={x.id} action={<BannerEnd sessionId={x.id} />}>
                Sesi dukungan: {x.tenantName ?? NO_NAME}{x.endsAt ? `, berakhir ${whenWib(x.endsAt)}` : ""}
              </Notice>
            ))}
            {leaf && section && <div className="mb-1 grid print:hidden"><BackLink label={section} href={current} /></div>}
            <MarkFrame mark={here && <Tile size="lg" solid icon={<here.icon />} subject={here.subject} />}>{children}</MarkFrame>
          </main>
        </div>
      </div>
      <PopLayer id="menu-konsol" label="Menu" className={`${f.sheet} overlay-drawer`}>
        <div className={f.sheetHead}>
          {brand}
          <button type="button" className={f.iconButton} popoverTarget="menu-konsol" popoverTargetAction="hide" aria-label="Tutup menu">
            <X aria-hidden="true" />
          </button>
        </div>
        <div className="mt-2 grid px-3 [&_button]:min-h-[44px]!"><ConsoleSearchButton place="side" /></div>
        <div className={f.sheetBody}>{navList}</div>
        <FootUser user={user} />
      </PopLayer>
      <AccountMenu id="akun-konsol" user={user} className="[inset:auto_auto_5rem_0.75rem]" />
      <AccountMenu id="akun-konsol-atas" user={user} className="[inset:calc(60px+var(--notice,0px))_0.75rem_auto_auto]" />
      <ConsoleSearch items={found} clinics={user.around !== undefined} />
    </ShellFrame>
  );
}

/** The head of a page: PageTitle of the library, with the page's name from the menu. */
export function PageHead({ href, title, lead, badge, actions }: { href: string; title?: string; lead?: React.ReactNode; badge?: React.ReactNode; actions?: React.ReactNode }) {
  return <PageTitle title={title ?? pageName(href)} subtitle={lead} stays badge={badge} buttons={actions} />;
}

// Permission state (10 State Copy Patterns: "Anda tidak memiliki akses ke {objek}."), with a lock, the roles the page is for (from the
// navigation table, so it never drifts) and a way back to Beranda, which every role opens. `art`: a scene from the page itself,
// never on a money or audit page (DESIGN.md Illustration).
const WHY = "m-0 max-w-md text-sm text-muted-foreground [overflow-wrap:anywhere]"; // the line under the message of an empty or refused page
const EITHER = new Intl.ListFormat("id", { type: "disjunction" });
export function PermissionState({ title, href, art }: { title: string; href?: string; art?: React.ReactNode }) {
  const roles = VENDOR_NAV.find((p) => p.href === href)?.roles ?? [];
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead href={href ?? ""} title={title} />
      <EmptyState message={`Anda tidak memiliki akses ke ${title}.`} art={art ?? <Tile icon={Lock} size="xl" />}>
        {roles.length > 0 && <p className={WHY}>Halaman ini untuk peran {EITHER.format(roles.map((r) => VENDOR_ROLE_LABEL[r]))}.</p>}
        <Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} mt-1 no-underline`} href="/vendor">
          Buka Beranda
        </Link>
      </EmptyState>
    </div>
  );
}

// "Perlu ditangani", as the strip of the clinic app's summary pages: one matter in one line, a link to its place when it has one (`goes`
// says where, for a screen reader). An address on this page ("#...") is a plain anchor.
const MATTER = "press inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-lg border border-border bg-background py-1 pr-2 pl-3 has-data-[slot=tile]:pl-1.5 text-sm text-foreground no-underline shadow-xs hover:bg-accent active:bg-pressed max-md:min-h-[44px] pointer-coarse:min-h-[44px]";
type Matter = { text: React.ReactNode; href?: string; goes?: string };
function MatterLine({ text, href, goes }: Matter) {
  if (!href) return <span>{text}</span>;
  const to = href.startsWith("#") ? undefined : entryOf(href.replace(/[?#].*$/, "")); // the plate of the page it leads to
  const body = (
    <>
      {to && <Tile size="sm" icon={to.icon} subject={to.subject} />}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {text}
        {goes && <span className="sr-only"> {goes}</span>}
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </>
  );
  return href.startsWith("#") ? <a className={MATTER} href={href}>{body}</a> : <Link prefetch={false} className={MATTER} href={href}>{body}</Link>;
}
/** One strip for all matters of a page, never one box each; nothing when there is none. */
export function Attentions({ items }: { items: (Matter | false)[] }) {
  const matters = items.filter((x) => x !== false);
  if (matters.length === 0) return null;
  // On a phone the links are boxes of their own; a sentence without one keeps the box of the strip, or it would float beside the sign.
  const bare = matters.every((m) => m.href) ? "max-[699px]:border-0 max-[699px]:p-0" : "max-[699px]:p-3";
  return (
    <div role="status" className={`flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-group)] border border-border bg-card px-4 py-3 text-sm max-[699px]:flex-nowrap max-[699px]:items-start max-[699px]:gap-x-2 ${bare}`}>
      <p className="m-0 flex items-center gap-2 font-semibold max-[699px]:min-h-5">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
        <span className="max-[699px]:sr-only">Perlu ditangani</span>
      </p>
      <div className="flex min-w-0 flex-[1_1_24rem] flex-wrap items-center gap-x-4 gap-y-2 [overflow-wrap:anywhere]">{matters.map((m, i) => <MatterLine key={i} {...m} />)}</div>
    </div>
  );
}
export const Attention = ({ children, ...m }: Omit<Matter, "text"> & { children: React.ReactNode }) => <Attentions items={[{ text: children, ...m }]} />;

// The one empty state of a console list: centred, one sentence, then why or what comes next, then at most one link (the outline button).
// `filtered`: the list has rows, this filter has none.
export function ListEmpty({ title, filtered = false, children, action }: { title: string; filtered?: boolean; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <EmptyState message={title} state={filtered ? "filtered-empty" : "empty"} art={<StateTile of={filtered ? "filtered" : "empty"} />}>
      {children && <p className={WHY}>{children}</p>}
      {action}
    </EmptyState>
  );
}

// The code is bound to the sign-in that was refused, as in the dialog: typed after somebody else signed in here, it does not count as his wrong one.
async function CodeHere() {
  const { vendorAuth } = await import("./server");
  const gate = await (await vendorAuth()).checkSession(await headers());
  return <ReverifyHere session={gate.gate === "anonymous" ? null : gate.sessionId} />;
}

export function RefusedScreen({ reason }: { reason: string }) {
  const copy: Record<string, [string, string]> = {
    ip_not_allowed: ["Alamat jaringan ini belum diizinkan", "Buka konsol dari jaringan kantor KlinikMu, atau minta Pemilik Platform menambahkan alamat ini"],
    totp_not_verified: ["Perlu kode autentikator lagi", "Kode terakhir Anda sudah lewat waktunya untuk halaman ini"],
    vendor_staff_inactive: ["Akses Anda sedang dinonaktifkan", "Pemilik Platform dapat mengaktifkannya kembali"],
  };
  const [title, body] = copy[reason] ?? ["Akun ini bukan anggota tim KlinikMu", "Pemilik Platform dapat mengundang Anda dari halaman Tim"];
  return (
    <EntryFrame surface="vendor" scene={<PintuKhususScene className="block h-auto w-full" />} title="Konsol belum bisa dibuka">
      <Notice tone="warning"><strong>{title}.</strong> {body}.</Notice>
      {reason === "totp_not_verified" && <><CodeHere /><Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`} href="/vendor">Kembali ke Beranda</Link></>}
      <VendorSignOut />
    </EntryFrame>
  );
}
