// Kode Promo & Voucher admin page (/situs/promo; PR-77, UX-50; T-123).
// Roles: owner, admin_pusat, marketing. Explicitly enforces PR-77: promo codes are used at cashier and
// direct consented messages ONLY and are NEVER advertised on the public clinic site.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { listPromoCodes, type PromoCodeRow } from "../../../../modules/promo/promo";
import { getSiteAdminView } from "../../../../modules/public-site";
import { CreatePromoForm, QuotaPromoForm, TogglePromoButton } from "./forms";

export const metadata: Metadata = { title: "Kode Promo — Clinic Dashboard" };

const ALLOWED_ROLES = new Set(["owner", "admin_pusat", "marketing"]);
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
const day = (d: string) =>
  new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
const todayJakarta = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

// The newest version's terms as one meta line: discount · items · period · branches · per-patient limit.
function terms(p: PromoCodeRow, items: Map<string, string>, branches: Map<string, string>) {
  const v = p.versions[0];
  if (!v) return { line: "Syarat belum tercatat", given: 0, ended: false };
  const names = v.item_ids.map((id) => items.get(id) ?? "Layanan nonaktif");
  const itemText = names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2} layanan` : names.join(", ");
  const branchText = v.branch_ids.length === 0 ? "Semua cabang" : v.branch_ids.map((id) => branches.get(id) ?? "Cabang").join(", ");
  const parts = [
    v.discount_kind === "percent" ? `${v.discount_value}%` : rp(v.discount_value),
    itemText,
    `${day(v.valid_from)}–${day(v.valid_to)}`,
    branchText,
    ...(v.per_patient_limit ? [`maks ${v.per_patient_limit}/pasien`] : []),
  ];
  return { line: parts.join(" · "), given: p.versions.reduce((s, x) => s + Number(x.discount_given), 0), ended: v.valid_to.slice(0, 10) < todayJakarta() };
}

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  // Scope is per acting role (identity.ts: app.roles carries the acting role only), as on every other page.
  if (rc.kind === "blocked" || !ALLOWED_ROLES.has(rc.active.context.actingRole)) {
    return (
      <BlockedState
        reason="Anda tidak memiliki akses ke Kode Promo"
        unblock="Halaman ini hanya tersedia untuk Marketing, Admin Pusat, dan Owner"
      />
    );
  }

  const ctx = renderedContext(rc.active.context);
  const branches = rc.active.branches.map((b) => ({ id: b.id, name: b.name }));
  const { promos, services } = await withTenantContext(await appPool(), rc.active.context, async (db) => {
    const [promoList, siteView] = await Promise.all([listPromoCodes(db), getSiteAdminView(db)]);
    return {
      promos: promoList,
      services: siteView.services.map((s) => ({ id: s.itemId, name: s.name })),
    };
  });
  const itemName = new Map(services.map((s) => [s.id, s.name]));
  const branchName = new Map(branches.map((b) => [b.id, b.name]));

  return (
    <div className="grid w-full max-w-3xl min-w-0 gap-6">
      <section aria-labelledby="promo-daftar" className="grid min-w-0 gap-3">
        <h2 id="promo-daftar" className="m-0 text-base font-semibold text-foreground">Daftar Kode Promo</h2>
        {promos.length === 0 ? (
          <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">
            Belum ada kode promo yang dibuat.
          </p>
        ) : (
          <ul className="m-0 grid min-w-0 list-none gap-0 overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
            {promos.map((p) => {
              const t = terms(p, itemName, branchName);
              return (
                <li key={p.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--separator)] px-4 py-3 last:border-b-0 [border-bottom-width:0.5px]">
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold [overflow-wrap:anywhere]">{p.code}</span>
                      <StatusBadge tone={t.ended ? "neutral" : p.active ? "success" : "neutral"}>
                        {t.ended ? "Berakhir" : p.active ? "Aktif" : "Nonaktif"}
                      </StatusBadge>
                    </div>
                    <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{t.line}</p>
                    <p className="m-0 text-xs tabular-nums text-muted-foreground">
                      Terpakai {p.used} dari {p.quota} · Diskon diberikan {rp(t.given)}
                    </p>
                  </div>
                  <TogglePromoButton ctx={ctx} promoId={p.id} active={p.active} />
                  {/* Ubah Syarat / Kuota (19:128; HYG-AUDIT-48): new terms become the next version; the quota never drops below the uses. */}
                  <details className="group grid min-w-0 basis-full">
                    <summary className="inline-flex min-h-[var(--target)] cursor-pointer list-none items-center gap-1 text-sm font-semibold text-primary">
                      Ubah Syarat atau Kuota <span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span>
                    </summary>
                    <div className="grid min-w-0 gap-4 pt-2">
                      <QuotaPromoForm ctx={ctx} promoId={p.id} code={p.code} quota={p.quota} used={p.used} />
                      {p.versions[0] && services.length > 0 && (
                        <CreatePromoForm ctx={ctx} services={services} branches={branches} edit={{
                          promoId: p.id, code: p.code, validFrom: p.versions[0].valid_from, validTo: p.versions[0].valid_to, discountKind: p.versions[0].discount_kind,
                          discountValue: Number(p.versions[0].discount_value), itemIds: p.versions[0].item_ids, branchIds: p.versions[0].branch_ids,
                          perPatientLimit: p.versions[0].per_patient_limit, maxDiscount: p.versions[0].max_discount === null ? null : Number(p.versions[0].max_discount),
                        }} />
                      )}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <details className="group grid min-w-0 rounded-[var(--radius-group)] border border-border bg-card shadow-xs" open={promos.length === 0}>
        <summary className="flex min-h-[var(--target)] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-base font-semibold text-foreground">
          Buat Kode Promo
          <span aria-hidden="true" className="text-muted-foreground transition-transform group-open:rotate-90">›</span>
        </summary>
        <div className="border-t border-[var(--separator)] p-4 [border-top-width:0.5px]">
          {services.length === 0 ? (
            <p className="m-0 text-sm text-muted-foreground">Belum ada layanan aktif di katalog untuk dipasangi kode promo.</p>
          ) : (
            <CreatePromoForm ctx={ctx} services={services} branches={branches} />
          )}
        </div>
      </details>
    </div>
  );
}

export default function SitusPromoPage() {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 gap-4">
      <PageTitle title="Kode Promo" subtitle="Hanya untuk kasir dan pesan ke pasien yang sudah memberi izin; tidak tampil di situs klinik (Permenkes 1787/2010)." />
      <p className="m-0 text-sm">
        <Link href="/situs" className="inline-flex min-h-[var(--target)] items-center font-semibold text-primary">Lihat Situs Klinik</Link>
      </p>
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
