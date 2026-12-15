// Vendor console shell (UI-17, 19 §3; Hybrid shadcn/ui Admin Console).
// Server-only shell with zero inline styles (SEC-21 CSP) and zero <button> tags on
// read-only routes (tests/vendor/tree.spec.ts). Desktop (>= 700 px): sticky 256 px
// sidebar + 64 px sticky breadcrumb header. Mobile (< 700 px): slim 56 px top bar with
// native <details>/<summary> drawer menu.
import { Activity, Building2, ClipboardCheck, FileText, Flag, Inbox, Landmark, LifeBuoy, Lock, Menu, Plug, Receipt, ScrollText, Shield, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { ConsoleUser, VendorRole } from "./server";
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

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "VD";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

// Breadcrumb section of a page: the menu label of its route, also for a page the role may not open (the permission state keeps a
// truthful crumb).
const crumbLabel = (current: string): string | null =>
  [...VENDOR_NAV.filter((p) => p.menu !== false), ACCOUNT].find((p) => current === p.href || current.startsWith(`${p.href}/`))?.label ?? null;

// `leaf`: a detail page names its record; the section then becomes a link crumb (Konsol Vendor / Tenant / PT …).
export function ConsoleShell({ user, current, leaf, children }: { user: ConsoleUser; current: string; leaf?: string; children: React.ReactNode }) {
  const items = [...navFor(user.roles), ACCOUNT];
  const roleSummary = user.roles.map((r) => VENDOR_ROLE_LABEL[r]).join(" · ");
  const section = crumbLabel(current);

  const navList = (
    <ul className={s.nav}>
      {items.map((p) => {
        const active = current === p.href || current.startsWith(`${p.href}/`);
        return (
          <li key={p.href}>
            <Link
              className={s.navLink}
              href={p.href}
              aria-current={active ? "page" : undefined}
              title={p.label}
              prefetch={false}
            >
              <p.icon aria-hidden="true" strokeWidth={active ? 2.2 : 1.75} />
              <span className={s.navLabel}>{p.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );

  const userFooter = (
    <div className={s.who}>
      <div className={s.whoRow}>
        <span className={s.avatar} aria-hidden="true">
          {initialsOf(user.name)}
        </span>
        <div className={s.whoMeta}>
          <p className={s.whoName} title={user.name}>{user.name}</p>
          <p className={s.whoRoles} title={roleSummary}>{roleSummary}</p>
        </div>
      </div>
      <VendorSignOut />
    </div>
  );

  return (
    <div className={s.shell}>
      <a className={s.skip} href="#isi">
        Lewati ke isi
      </a>
      <aside className={s.sidebar} data-slot="sidebar-container">
        <div className={s.brandRow}>
          <div className={s.brandLeft}>
            <Shield aria-hidden="true" className={s.brandIcon} strokeWidth={2} />
            <div className={s.brandText}>
              <p className={s.product}>Konsol Vendor</p>
              <p className={s.productSub}>Admin Platform</p>
            </div>
          </div>
        </div>
        <nav className={s.navScroll} aria-label="Konsol Vendor">
          {navList}
        </nav>
        {userFooter}
      </aside>
      <div className={s.mainArea}>
        <header data-slot="shell-header" className={s.topbar}>
          <div className={s.topLeft}>
            <details className={s.mobileNav}>
              <summary className={s.menuBtn} aria-label="Buka menu navigasi">
                <Menu aria-hidden="true" />
              </summary>
              <div className={s.mobileMenuPanel}>
                <div className={s.mobileBrand}>
                  <Shield aria-hidden="true" className={s.brandIcon} strokeWidth={2} />
                  <span className={s.product}>Konsol Vendor</span>
                </div>
                {navList}
                {userFooter}
              </div>
            </details>
            <nav className={s.crumb} aria-label="Lokasi" data-depth={leaf && section ? 3 : 2}>
              <span className={s.crumbRoot}>Konsol Vendor</span>
              <span className={s.crumbSep} aria-hidden="true">/</span>
              {leaf && section && (
                <>
                  <Link prefetch={false} className={s.crumbLink} href={current}>
                    {section}
                  </Link>
                  <span className={s.crumbSep} aria-hidden="true">/</span>
                </>
              )}
              <span className={s.crumbCurrent} aria-current="page" title={leaf}>
                {leaf ?? section ?? "Konsol"}
              </span>
            </nav>
          </div>
          <span className={s.topRole}>{roleSummary}</span>
        </header>
        <main id="isi" tabIndex={-1} className={s.content}>
          {(user.sessions ?? []).map((x) => (
            // UI-17 / 17 :270: "Sesi dukungan — <tenant> — berakhir 14:30" with Akhiri, in --warning (warnNotice).
            <div key={x.id} className={s.warnNotice} role="status" data-support-session={x.id}>
              <p className={s.boxText}>
                Sesi dukungan — {x.tenantName ?? "Belum ada nama badan usaha"} — berakhir {x.endsAt ? whenWib(x.endsAt) : "—"}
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
// navigation table, so it never drifts) and a way back to Tenant, which every vendor role opens.
export function PermissionState({ title, href }: { title: string; href?: string }) {
  const roles = VENDOR_NAV.find((p) => p.href === href)?.roles ?? [];
  return (
    <div className={s.page}>
      <h1 className={s.title}>{title}</h1>
      <div className={s.box} role="status">
        <p className={s.boxText}>
          <Lock aria-hidden="true" className={s.inlineIcon} />
          Anda tidak memiliki akses ke {title}.
        </p>
        {roles.length > 0 && <p className={s.boxMuted}>Halaman ini untuk peran {roles.map((r) => VENDOR_ROLE_LABEL[r]).join(", ")}.</p>}
        <Link prefetch={false} className={s.plain} href="/vendor/tenant">
          Buka Tenant
        </Link>
      </div>
    </div>
  );
}

export function NotAvailable({ title, lead, why, children }: { title: string; lead: string; why: string; children?: React.ReactNode }) {
  return (
    <div className={s.page}>
      <h1 className={s.title}>{title}</h1>
      <p className={s.lead}>{lead}</p>
      <div className={s.box} role="status" data-state="not_available">
        <p className={s.boxText}>
          <StatusBadge tone="neutral">Belum tersedia</StatusBadge>
        </p>
        <p className={s.boxMuted}>{why}</p>
        {children}
      </div>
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
        <p className={s.eyebrow}>Konsol Vendor</p>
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
