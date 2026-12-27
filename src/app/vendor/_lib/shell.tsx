// The shell of the console (Konsol Pengelola; UI-17, 19 §3) in the Volum Admin frame: a sidebar on the tinted frame (256 px, or a 48 px icon rail), and
// from 700 px the page in an inset white panel with a 56 px sticky header. Below 700 px the menu is a drawer from the left.
// No inline style (SEC-21 CSP); menus are native <details>. The page itself renders no <button> on a read-only route
// (tests/vendor/tree.spec.ts); the sidebar button exists only inside the layout's RailFrame.
import { Activity, Bell, Building2, Cable, ChevronLeft, ChevronRight, ChevronsUpDown, ClipboardCheck, FileText, Flag, Globe, House, Inbox, KeyRound, Landmark, LifeBuoy, Lock, Megaphone, Palette, PanelLeft, Receipt, ScrollText, Shield, ShieldCheck, TriangleAlert, Users, X } from "lucide-react";
import Link from "next/link";
import { headers } from "next/headers";
import { KosongIcon } from "../../../components/art/icons";
import { HEAD_ACTIONS, HEAD_BODY, HEAD_LINE, HEAD_SUB, HEAD_TITLE } from "../../../components/templates/tiers";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { TitleMark } from "../../../components/templates/title-tabs";
import { Tile } from "../../../components/ui/tile";
import { PRODUCT } from "../../../lib/product";
import { bellLines, NO_NAME, pageCount } from "../../../modules/vendor/home/labels";
import type { Subject } from "../../../styles/tokens";
import { DetailsMenu } from "./details-menu";
import { initialsOf } from "./initials";
import { MarkFrame } from "./mark";
import { CurrentInView, RailToggle } from "./rail";
import type { ConsoleUser, VendorRole } from "./server";
import { ScreenBrand } from "./screen-brand";
import { ConsoleSearch, type Found, SearchButton } from "./search";
import { ReverifyDialog, ReverifyHere } from "./reverify";
import { VENDOR_ROLE_LABEL } from "./roles";
import { VendorSignOut } from "./sign-out";
import { BannerEnd } from "../sesi/session-actions";
import s from "./console.module.css";

// House date-time format of the console: "1 Des 2026, 01.40 WIB" (vendor staff read WIB).
const AT = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const whenWib = (iso: string | Date) => `${AT.format(typeof iso === "string" ? new Date(iso) : iso)} WIB`;
/** The same in a table cell: day, and the time under it, so a date never takes the width of the column that names the row. */
export function WhenCell({ at, before }: { at: string | Date; before?: string }) {
  const [date, time] = whenWib(at).split(", ");
  return <span className="whitespace-nowrap">{before}{date}<span className={`${s.help} block`}>{time}</span></span>;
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
    <DetailsMenu className={s.barMenu}>
      <summary className={`${s.iconBtn} ${s.bellBtn}`} aria-label={unread ? "Perlu ditangani, belum dapat dimuat" : n > 0 ? `Perlu ditangani, ${n}` : "Perlu ditangani"} title="Perlu ditangani">
        <Bell aria-hidden="true" />
        {(unread || n > 0) && <span aria-hidden="true" className={s.bellCount}>{unread ? "!" : n > 99 ? "99+" : n}</span>}
      </summary>
      <div className={`${s.popup} ${s.bellPopup}`}>
        <p className={s.popupHead}>Perlu ditangani</p>
        {lines.length > 0 ? (
          <ul className={s.bellList}>
            {lines.map((l) => (
              <li key={l.kind}>
                <Link prefetch={false} className={s.popupRow} href={l.href}>
                  <Tile size="sm" icon={entryOf(l.page)?.icon ?? Bell} subject={entryOf(l.page)?.subject} />
                  <span className={s.bellLabel}>{l.label}</span>
                  <span className={s.navCount}>{l.n}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.bellNone}>{user.around ? "Tidak ada yang menunggu Anda." : "Daftar ini belum dapat dimuat. Muat ulang halaman."}</p>
        )}
        <div className={s.popupGroup}>
          <Link prefetch={false} className={s.popupRow} href="/vendor">
            <House aria-hidden="true" />
            Buka Beranda
          </Link>
        </div>
      </div>
    </DetailsMenu>
  );
}

function UserMenu({ user, place }: { user: ConsoleUser; place: "foot" | "bar" }) {
  const roles = user.roles.map((r) => VENDOR_ROLE_LABEL[r]).join(" · ");
  const who = (
    <span className={s.whoMeta}>
      <span className={s.whoName}>{user.name}</span>
      <span className={s.whoRoles}>{roles}</span>
    </span>
  );
  return (
    <DetailsMenu className={place === "foot" ? s.footMenu : s.barMenu}>
      {place === "foot" ? (
        <summary className={s.whoRow} title={user.name}>
          <span className={s.avatar} aria-hidden="true">{initialsOf(user.name)}</span>
          {who}
          <ChevronsUpDown aria-hidden="true" className={s.whoChevron} />
        </summary>
      ) : (
        <summary className={s.avatarBtn} aria-label={`Menu akun ${user.name}`}>
          <span aria-hidden="true">{initialsOf(user.name)}</span>
        </summary>
      )}
      <div className={s.popup}>
        <div className={s.popupWho}>
          <span className={s.avatar} aria-hidden="true">{initialsOf(user.name)}</span>
          {who}
        </div>
        <div className={s.popupGroup}>
          <Link prefetch={false} className={s.popupRow} href={ACCOUNT.href}>
            <ACCOUNT.icon aria-hidden="true" />
            {ACCOUNT.label}
          </Link>
        </div>
        <div className={s.popupGroup}>
          <VendorSignOut />
        </div>
      </div>
    </DetailsMenu>
  );
}

// `leaf`: a detail page names its record. The header then shows one way back ("‹ Klinik"); the whole path stays readable for
// assistive technology, as the H1 below already says where the reader is.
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

  const brand = (
    <div className={s.brandRow}>
      <span className={s.brandTile} aria-hidden="true">
        <Shield />
      </span>
      <div className={s.brandText}>
        <p className={s.product}>{PRODUCT}</p>
        <p className={s.productSub}>Konsol Pengelola</p>
      </div>
    </div>
  );
  const navList = groups.map((g) => (
    <div key={g.label} className={s.navGroup}>
      {g.label && <p className={s.navGroupLabel} aria-hidden="true">{g.label}</p>}
      <ul className={s.nav} aria-label={g.label || "Utama"}>
        {g.items.map((p) => {
          const n = pageCount(todo, p.href);
          return (
            <li key={p.href}>
              <Link className={s.navLink} href={p.href} aria-current={underPage(rowOf(current), p.href) ? "page" : undefined} title={p.label} prefetch={false}>
                <Tile size="sm" icon={p.icon} subject={p.subject} />
                <span className={s.navLabel}>{p.label}</span>
                {n > 0 && (
                  <span className={s.navCount}>
                    <span aria-hidden="true">{n > 99 ? "99+" : n}</span>
                    <span className="sr-only">{`, ${n} perlu ditangani`}</span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  ));

  return (
    <div className={s.shell}>
      <a className={s.skip} href="#isi">
        Lewati ke isi
      </a>
      <aside className={s.sidebar} data-slot="sidebar-container">
        {brand}
        <SearchButton place="side" />
        <nav className={s.navScroll} aria-label="Konsol Pengelola">
          <CurrentInView at={current} />
          {navList}
        </nav>
        <UserMenu user={user} place="foot" />
      </aside>
      <div className={s.mainArea} data-light={current === "/vendor" || undefined}>
        <header data-slot="shell-header" className={s.topbar}>
          <DetailsMenu className={s.mobileNav}>
            <summary className={s.iconBtn} aria-label="Buka menu navigasi">
              <PanelLeft aria-hidden="true" className={s.whenClosed} />
              <X aria-hidden="true" className={s.whenOpen} />
            </summary>
            <div className={s.drawer}>
              {brand}
              <div className={s.navScroll}>{navList}</div>
              <UserMenu user={user} place="foot" />
            </div>
          </DetailsMenu>
          <RailToggle />
          <span className={s.barLine} aria-hidden="true" />
          <span className={s.workspace} data-detail={leaf && section ? "" : undefined}>
            <span className={s.workspaceMark} aria-hidden="true">K</span>
            {PRODUCT}
          </span>
          <nav className={s.crumb} aria-label="Lokasi">
            <span className="sr-only">Konsol Pengelola</span>
            {leaf && section && (
              <Link prefetch={false} className={s.crumbLink} href={current}>
                <ChevronLeft aria-hidden="true" />
                {section}
              </Link>
            )}
            <span className="sr-only" aria-current="page">{leaf ?? section ?? "Konsol"}</span>
          </nav>
          <SearchButton place="bar" />
          <BellMenu user={user} />
          <UserMenu user={user} place="bar" />
        </header>
        <ReverifyDialog name={user.name} session={user.session} />
        <main id="isi" tabIndex={-1} className={s.content}>
          {(user.sessions ?? []).map((x) => (
            // UI-17 / 17 :270: the clinic, the end time and Akhiri, in --warning.
            <div key={x.id} className={`${s.warnNotice} ${s.noticeRow}`} role="status" data-support-session={x.id}>
              <p className={s.boxText}>
                Sesi dukungan: {x.tenantName ?? NO_NAME}{x.endsAt ? `, berakhir ${whenWib(x.endsAt)}` : ""}
              </p>
              <BannerEnd sessionId={x.id} />
            </div>
          ))}
          <MarkFrame mark={here && <Tile size="lg" solid icon={<here.icon />} subject={here.subject} />}>{children}</MarkFrame>
        </main>
      </div>
      <ConsoleSearch items={found} clinics={user.around !== undefined} />
    </div>
  );
}

/** The head of a page: the plate of its area, the title (its menu name), one muted line, the actions at the right. */
export function PageHead({ href, title, lead, badge, actions }: { href: string; title?: string; lead?: React.ReactNode; badge?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    // The same head as in the clinic app (PageTitle): plate, title and buttons stand still, the muted line has the row under them.
    <div data-slot="page-header" data-line="" className="grid min-w-0 grid-cols-[minmax(0,1fr)] low:flex low:flex-wrap low:items-center low:gap-x-4 low:gap-y-2">
      <div className={HEAD_LINE}>
        <TitleMark />
        <div className={HEAD_BODY}>
          <div className={HEAD_TITLE}>
            <h1 className={s.title}>{title ?? pageName(href)}</h1>
            {badge}
          </div>
          {lead && <p className={`${HEAD_SUB} low:order-3`}>{lead}</p>}
          {actions && <div className={HEAD_ACTIONS}>{actions}</div>}
        </div>
      </div>
    </div>
  );
}

// Permission state (10 State Copy Patterns: "Anda tidak memiliki akses ke {objek}."), with a lock, the roles the page is for (from the
// navigation table, so it never drifts) and a way back to Beranda, which every role opens. `art`: a scene from the page itself,
// never on a money or audit page (DESIGN.md Illustration).
const EITHER = new Intl.ListFormat("id", { type: "disjunction" });
export function PermissionState({ title, href, art }: { title: string; href?: string; art?: React.ReactNode }) {
  const roles = VENDOR_NAV.find((p) => p.href === href)?.roles ?? [];
  return (
    <div className={s.page}>
      {href ? <PageHead href={href} title={title} /> : <h1 className={s.title}>{title}</h1>}
      <div className={`${s.box} ${s.refusal}`} role="status">
        {art}
        <p className={s.boxText}>
          <Lock aria-hidden="true" className={s.inlineIcon} />
          Anda tidak memiliki akses ke {title}.
        </p>
        {roles.length > 0 && <p className={s.boxMuted}>Halaman ini untuk peran {EITHER.format(roles.map((r) => VENDOR_ROLE_LABEL[r]))}.</p>}
        <Link prefetch={false} className={s.plain} href="/vendor">
          Buka Beranda
        </Link>
      </div>
    </div>
  );
}

// "Perlu ditangani", as the strip of the clinic app's summary pages: one matter in one line, a link to its place when it has one (`goes`
// says where, for a screen reader). An address on this page ("#...") is a plain anchor.
type Matter = { text: React.ReactNode; href?: string; goes?: string };
function MatterLine({ text, href, goes }: Matter) {
  if (!href) return <span>{text}</span>;
  const body = (
    <>
      <span>
        {text}
        {goes && <span className="sr-only"> {goes}</span>}
      </span>
      <ChevronRight aria-hidden="true" />
    </>
  );
  return href.startsWith("#") ? <a className={s.attentionLink} href={href}>{body}</a> : <Link prefetch={false} className={s.attentionLink} href={href}>{body}</Link>;
}
/** One strip for all matters of a page, never one box each; nothing when there is none. */
export function Attentions({ items }: { items: (Matter | false)[] }) {
  const matters = items.filter((x) => x !== false);
  if (matters.length === 0) return null;
  return (
    <div className={s.attention} role="status">
      <p className={s.attentionTitle}>
        <TriangleAlert aria-hidden="true" />
        <span>Perlu ditangani</span>
      </p>
      <div className={s.attentionItems}>{matters.map((m, i) => <MatterLine key={i} {...m} />)}</div>
    </div>
  );
}
export const Attention = ({ children, ...m }: Omit<Matter, "text"> & { children: React.ReactNode }) => <Attentions items={[{ text: children, ...m }]} />;

// The one empty state of a console list: centred, one sentence, then why or what comes next, then at most one link (className s.plain).
// `filtered`: the list has rows, this filter has none.
export function ListEmpty({ title, filtered = false, children, action }: { title: string; filtered?: boolean; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className={`${s.box} ${s.empty}`} role="status" data-state={filtered ? "filtered-empty" : "empty"}>
      <KosongIcon />
      <p className={s.boxText}>{title}</p>
      {children && <p className={s.boxMuted}>{children}</p>}
      {action}
    </div>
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
    <main className={s.screen}>
      <div className={s.panel}>
        <ScreenBrand />
        <h1 className={s.title}>Konsol belum bisa dibuka</h1>
        <div className={s.box} role="status">
          <p className={s.boxText}>
            <strong>{title}.</strong> {body}.
          </p>
          {reason === "totp_not_verified" && <><CodeHere /><Link prefetch={false} className={s.plain} href="/vendor">Kembali ke Beranda</Link></>}
          <VendorSignOut />
        </div>
      </div>
    </main>
  );
}
