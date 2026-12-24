// Vendor console shell (UI-17, 19 §3) in the Volum Admin frame: a sidebar on the tinted frame (256 px, or a 48 px icon rail), and
// from 700 px the page in an inset white panel with a 56 px sticky header. Below 700 px the menu is a drawer from the left.
// No inline style (SEC-21 CSP); menus are native <details>. The page itself renders no <button> on a read-only route
// (tests/vendor/tree.spec.ts); the sidebar button exists only inside the layout's RailFrame.
import { Activity, Building2, ChevronLeft, ChevronRight, ChevronsUpDown, ClipboardCheck, FileText, Flag, Inbox, Landmark, LifeBuoy, Lock, PanelLeft, Plug, Receipt, ScrollText, Shield, ShieldCheck, TriangleAlert, Users, X } from "lucide-react";
import Link from "next/link";
import { KosongIcon } from "../../../components/art/icons";
import { DetailsMenu } from "./details-menu";
import { initialsOf } from "./initials";
import { RailToggle } from "./rail";
import type { ConsoleUser, VendorRole } from "./server";
import { ScreenBrand } from "./screen-brand";
import { VendorSignOut } from "./sign-out";
import { BannerEnd } from "../sesi/session-actions";
import s from "./console.module.css";

// House date-time format of the console: "1 Des 2026, 01.40 WIB" (vendor staff read WIB).
const AT = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const whenWib = (iso: string | Date) => `${AT.format(typeof iso === "string" ? new Date(iso) : iso)} WIB`;
// One branch time-zone label (UI-6).
export const ZONE_LABEL: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };

export const VENDOR_ROLE_LABEL: Record<VendorRole, string> = {
  platform_owner: "Pemilik Platform",
  onboarding: "Onboarding",
  support: "Dukungan",
  vendor_finance: "Keuangan Vendor",
  vendor_auditor: "Auditor Vendor",
};

export const VENDOR_ROLES = ["platform_owner", "onboarding", "support", "vendor_finance", "vendor_auditor"] as const satisfies readonly VendorRole[];

export type VendorNavEntry = { href: string; label: string; icon: typeof Building2; roles: readonly VendorRole[]; menu?: false };
// The menu has two labelled groups; every page from Kesehatan Platform down is about the platform itself.
const PLATFORM = ["/vendor/kesehatan", "/vendor/tim", "/vendor/audit", "/vendor/profil", "/vendor/flag", "/vendor/templat"];
export const VENDOR_NAV: readonly VendorNavEntry[] = [
  { href: "/vendor/tenant", label: "Tenant", icon: Building2, roles: VENDOR_ROLES },
  { href: "/vendor/tenant/[id]", label: "Detail Tenant", icon: Building2, roles: VENDOR_ROLES, menu: false },
  // HYG-AUDIT-94: the site's Ajukan Demo applications, for the two roles /kebijakan-privasi names (drizzle/0185).
  { href: "/vendor/pengajuan-demo", label: "Pengajuan Demo", icon: Inbox, roles: ["platform_owner", "onboarding"] },
  { href: "/vendor/onboarding", label: "Onboarding", icon: ClipboardCheck, roles: ["onboarding", "platform_owner"] },
  { href: "/vendor/integrasi", label: "Integrasi", icon: Plug, roles: ["support"] },
  { href: "/vendor/tagihan", label: "Tagihan Server", icon: Receipt, roles: ["vendor_finance", "platform_owner", "vendor_auditor"] },
  { href: "/vendor/sesi", label: "Sesi Dukungan", icon: LifeBuoy, roles: ["support", "onboarding"] },
  { href: "/vendor/kesehatan", label: "Kesehatan Platform", icon: Activity, roles: ["platform_owner", "support"] },
  { href: "/vendor/tim", label: "Tim Vendor", icon: Users, roles: ["platform_owner"] },
  { href: "/vendor/audit", label: "Audit Vendor", icon: ScrollText, roles: ["platform_owner", "vendor_auditor"] },
  { href: "/vendor/profil", label: "Profil Vendor", icon: Landmark, roles: ["platform_owner"] },
  { href: "/vendor/flag", label: "Feature Flag Platform", icon: Flag, roles: ["platform_owner"] },
  { href: "/vendor/templat", label: "Templat Global", icon: FileText, roles: ["platform_owner"] },
];
const ACCOUNT = { href: "/vendor/keamanan", label: "Keamanan Akun", icon: ShieldCheck };

const holds = (held: readonly VendorRole[], wanted: readonly VendorRole[]) => wanted.some((r) => held.includes(r));
export const navFor = (roles: readonly VendorRole[]): VendorNavEntry[] => VENDOR_NAV.filter((p) => p.menu !== false && holds(roles, p.roles));
export function mayOpen(roles: readonly VendorRole[], href: string): boolean {
  const p = VENDOR_NAV.find((x) => x.href === href);
  return p !== undefined && holds(roles, p.roles);
}

// A tenant's own views (19 §3 Tenant ▸ Ringkasan · Cabang · Onboarding · Integrasi · Tagihan · Sesi Dukungan · Audit). Ringkasan and
// Cabang are the detail page itself; every other view opens filtered to the tenant. A view is listed only for a role its menu entry
// admits (absent, never disabled; NAV-1). `here` marks the current one.
const TENANT_VIEWS = [
  { label: "Ringkasan", section: "/vendor/tenant", href: (id: string) => `/vendor/tenant/${id}` },
  { label: "Onboarding", section: "/vendor/onboarding", href: (id: string) => `/vendor/onboarding/${id}` },
  { label: "Integrasi", section: "/vendor/integrasi", href: (id: string) => `/vendor/integrasi?tenant=${id}` },
  { label: "Tagihan", section: "/vendor/tagihan", href: (id: string) => `/vendor/tagihan/${id}` },
  { label: "Sesi Dukungan", section: "/vendor/sesi", href: (id: string) => `/vendor/sesi?tenant=${id}` },
  { label: "Audit", section: "/vendor/audit", href: (id: string) => `/vendor/audit?tenant=${id}` },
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
const crumbLabel = (current: string): string | null =>
  [...VENDOR_NAV.filter((p) => p.menu !== false), ACCOUNT].find((p) => current === p.href || current.startsWith(`${p.href}/`))?.label ?? null;

const underPage = (current: string, href: string) => current === href || current.startsWith(`${href}/`);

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

// `leaf`: a detail page names its record. The header then shows one way back ("‹ Tenant"); the whole path stays readable for
// assistive technology, as the H1 below already says where the reader is.
export function ConsoleShell({ user, current, leaf, children }: { user: ConsoleUser; current: string; leaf?: string; children: React.ReactNode }) {
  const pages = navFor(user.roles);
  const groups = [
    { label: "Klinik", items: pages.filter((p) => !PLATFORM.includes(p.href)) },
    { label: "Platform", items: pages.filter((p) => PLATFORM.includes(p.href)) },
    { label: "Akun", items: [ACCOUNT] },
  ].filter((g) => g.items.length > 0);
  const section = crumbLabel(current);

  const brand = (
    <div className={s.brandRow}>
      <span className={s.brandTile} aria-hidden="true">
        <Shield />
      </span>
      <div className={s.brandText}>
        <p className={s.product}>Konsol Vendor</p>
        <p className={s.productSub}>Admin Platform</p>
      </div>
    </div>
  );
  const navList = groups.map((g) => (
    <div key={g.label} className={s.navGroup}>
      <p className={s.navGroupLabel} aria-hidden="true">{g.label}</p>
      <ul className={s.nav} aria-label={g.label}>
        {g.items.map((p) => (
          <li key={p.href}>
            <Link className={s.navLink} href={p.href} aria-current={underPage(current, p.href) ? "page" : undefined} title={p.label} prefetch={false}>
              <p.icon aria-hidden="true" />
              <span className={s.navLabel}>{p.label}</span>
            </Link>
          </li>
        ))}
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
        <nav className={s.navScroll} aria-label="Konsol Vendor">
          {navList}
        </nav>
        <UserMenu user={user} place="foot" />
      </aside>
      <div className={s.mainArea}>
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
            KlinikMu
          </span>
          <nav className={s.crumb} aria-label="Lokasi">
            <span className="sr-only">Konsol Vendor</span>
            {leaf && section && (
              <Link prefetch={false} className={s.crumbLink} href={current}>
                <ChevronLeft aria-hidden="true" />
                {section}
              </Link>
            )}
            <span className="sr-only" aria-current="page">{leaf ?? section ?? "Konsol"}</span>
          </nav>
          <UserMenu user={user} place="bar" />
        </header>
        <main id="isi" tabIndex={-1} className={s.content}>
          {(user.sessions ?? []).map((x) => (
            // UI-17 / 17 :270: the clinic, the end time and Akhiri, in --warning.
            <div key={x.id} className={`${s.warnNotice} ${s.noticeRow}`} role="status" data-support-session={x.id}>
              <p className={s.boxText}>
                Sesi dukungan: {x.tenantName ?? "Belum ada nama badan usaha"}{x.endsAt ? `, berakhir ${whenWib(x.endsAt)}` : ""}
              </p>
              <BannerEnd sessionId={x.id} />
            </div>
          ))}
          {children}
        </main>
      </div>
    </div>
  );
}

// Permission state (10 State Copy Patterns: "Anda tidak memiliki akses ke {objek}."), with a lock, the roles the page is for (from the
// navigation table, so it never drifts) and a way back to Tenant, which every vendor role opens. `art`: a scene from the page itself,
// never on a money or audit page (DESIGN.md Illustration).
const EITHER = new Intl.ListFormat("id", { type: "disjunction" });
export function PermissionState({ title, href, art }: { title: string; href?: string; art?: React.ReactNode }) {
  const roles = VENDOR_NAV.find((p) => p.href === href)?.roles ?? [];
  return (
    <div className={s.page}>
      <h1 className={s.title}>{title}</h1>
      <div className={`${s.box} ${s.refusal}`} role="status">
        {art}
        <p className={s.boxText}>
          <Lock aria-hidden="true" className={s.inlineIcon} />
          Anda tidak memiliki akses ke {title}.
        </p>
        {roles.length > 0 && <p className={s.boxMuted}>Halaman ini untuk peran {EITHER.format(roles.map((r) => VENDOR_ROLE_LABEL[r]))}.</p>}
        <Link prefetch={false} className={s.plain} href="/vendor/tenant">
          Buka Tenant
        </Link>
      </div>
    </div>
  );
}

// "Perlu ditangani", as the strip of the clinic app's summary pages: one matter in one line, a link to its place when it has one (`goes`
// says where, for a screen reader). An address on this page ("#...") is a plain anchor.
export function Attention({ children, href, goes }: { children: React.ReactNode; href?: string; goes?: string }) {
  const body = (
    <>
      <span>
        {children}
        {goes && <span className="sr-only"> {goes}</span>}
      </span>
      <ChevronRight aria-hidden="true" />
    </>
  );
  return (
    <div className={s.attention} role="status">
      <p className={s.attentionTitle}>
        <TriangleAlert aria-hidden="true" />
        <span>Perlu ditangani</span>
      </p>
      {!href ? <span>{children}</span> : href.startsWith("#") ? <a className={s.attentionLink} href={href}>{body}</a> : <Link prefetch={false} className={s.attentionLink} href={href}>{body}</Link>}
    </div>
  );
}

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

export function RefusedScreen({ reason }: { reason: string }) {
  const copy: Record<string, [string, string]> = {
    ip_not_allowed: ["Alamat jaringan ini tidak diizinkan", "Buka Konsol Vendor dari jaringan kantor vendor, atau minta Pemilik Platform menambahkan alamatnya"],
    totp_not_verified: ["Verifikasi dua langkah sudah kedaluwarsa", "Masuk kembali untuk memverifikasi ulang"],
    vendor_staff_inactive: ["Akses vendor Anda tidak aktif", "Pemilik Platform dapat mengaktifkannya kembali"],
  };
  const [title, body] = copy[reason] ?? ["Akun ini tidak memiliki akses ke Konsol Vendor", "Pemilik Platform dapat menambahkan Anda ke Tim Vendor"];
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <ScreenBrand />
        <h1 className={s.title}>Akses ditolak</h1>
        <div className={s.box} role="status">
          <p className={s.boxText}>
            <strong>{title}.</strong> {body}.
          </p>
          <VendorSignOut />
        </div>
      </div>
    </main>
  );
}
