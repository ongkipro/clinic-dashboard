// Konsol Vendor › Integrasi (UX-42, 19 §3; T-129 + HYG-024). Support only; closed error vocabulary, zero phone digits or patient IDs.
// A table at ≥ 700 px and the same rows as cards below it (NAV-7), so the status is not absent on a phone.
// HYG-AUDIT-12 (G-35, UX-42): WABA quality and messaging limit per tenant and one line per number with its branch (0152).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { readIntegrations, type CodeCount, type IntegrationTenantRow, type WabaQuality } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, tenantParam } from "../_lib/shell";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Integrasi" };

const HREF = "/vendor/integrasi";
const TITLE = "Integrasi";
const LEAD = "WhatsApp, SATUSEHAT, dan pembayaran tiap klinik. Hanya angka dan kode, tanpa isi pesan atau data pasien.";

const formatCodes = (codes: readonly CodeCount[]) =>
  codes.length === 0 ? "Tidak ada" : codes.map((c) => `${c.code} (${c.count})`).join(", ");
const NO_NAME = "Belum ada nama badan usaha";
const nf = new Intl.NumberFormat("id-ID");

// Meta quality rating in Bahasa Indonesia (UI-3: colour + symbol + word); an unknown code reads as "Belum dinilai".
const QUALITY: Record<WabaQuality, { label: string; tone: StatusTone }> = {
  green: { label: "Hijau", tone: "success" }, yellow: { label: "Kuning", tone: "warning" }, red: { label: "Merah", tone: "danger" },
  unknown: { label: "Belum dinilai", tone: "neutral" },
};
const NUMBER_STATE: Record<string, string> = {
  number_pending_registration: "Menunggu registrasi", number_registered: "Terdaftar", display_name_pending: "Nama tampilan ditinjau",
  active: "Aktif", quality_restricted: "Dibatasi karena kualitas",
};
const quality = (q: WabaQuality | null) => {
  const x = q ? (QUALITY[q] ?? QUALITY.unknown) : null;
  return x ? <StatusBadge tone={x.tone}>{x.label}</StatusBadge> : <span>Belum ada nomor</span>;
};
const limit = (n: number | null) => (n === null ? "Batas: —" : `Batas: ${nf.format(n)} penerima/24 jam`);
function WabaBranches({ w }: { w: IntegrationTenantRow["whatsapp"] }) {
  if (w.branches.length === 0) return null;
  return (
    <ul className={s.help} aria-label="Nomor WhatsApp per cabang">
      {w.branches.map((b, i) => (
        <li key={`${b.branchId ?? "brand"}-${i}`}>
          {b.branchId ? `${b.code ?? "—"} ${b.name ?? ""}`.trim() : "Semua cabang"} · {NUMBER_STATE[b.state] ?? b.state} · {quality(b.quality)}
        </li>
      ))}
    </ul>
  );
}

// One cell per connection: a badge only for what needs a look, then what is known. A connection without any trace says so once.
const Codes = ({ codes }: { codes: { code: string; count: number }[] }) => (codes.length === 0 ? null : <p className={s.help}>Kode: {formatCodes(codes)}</p>);
const Look = () => <p><StatusBadge tone="warning">Perlu dicek</StatusBadge></p>;
const whatsappTrouble = (w: IntegrationTenantRow["whatsapp"]) => w.failed24h > 0 || w.quality === "red" || w.quality === "yellow";
const troubled = (r: IntegrationTenantRow) => whatsappTrouble(r.whatsapp) || r.satusehat.failed24h > 0 || r.payments.rejected24h > 0;

function Whatsapp({ w }: { w: IntegrationTenantRow["whatsapp"] }) {
  if (w.accountsCount === 0) return <span className={s.boxMuted}>Belum tersambung</span>;
  return (
    <>
      {whatsappTrouble(w) && <Look />}
      <p>{w.activeAccounts} dari {w.accountsCount} akun aktif{w.failed24h > 0 && `, ${nf.format(w.failed24h)} pesan gagal`}</p>
      <p className={s.help}>Kualitas: {quality(w.quality)} · {limit(w.limit)}</p>
      <WabaBranches w={w} />
      <Codes codes={w.codes} />
    </>
  );
}
function Satusehat({ x }: { x: IntegrationTenantRow["satusehat"] }) {
  if (x.queued === 0 && x.failed24h === 0) return <span className={s.boxMuted}>Tidak ada antrean</span>;
  return (
    <>
      {x.failed24h > 0 && <Look />}
      <p>{nf.format(x.queued)} menunggu dikirim{x.failed24h > 0 && `, ${nf.format(x.failed24h)} gagal`}</p>
      <Codes codes={x.codes} />
    </>
  );
}
function Payments({ p }: { p: IntegrationTenantRow["payments"] }) {
  if (p.rejected24h === 0 && p.codes.length === 0) return <span className={s.boxMuted}>Tidak ada yang ditolak</span>;
  return (
    <>
      {p.rejected24h > 0 && <Look />}
      <p>{nf.format(p.rejected24h)} kabar pembayaran ditolak</p>
      <Codes codes={p.codes} />
    </>
  );
}

export default async function IntegrasiPage({ searchParams }: { searchParams: Promise<{ tenant?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);

  const tp = tenantParam((await searchParams).tenant);
  if (tp.kind === "invalid") notFound();
  const tenantId = tp.kind === "tenant" ? tp.id : null;

  let res;
  try {
    res = await readIntegrations(await vendorPool(), gate.caller, tenantId);
  } catch (e) {
    console.error("vendor/integrasi: read failed", (e as { code?: string }).code ?? "unknown");
    res = { ok: false as const, code: "ERR_INTERNAL", reason: "read_error" };
  }
  const head = (
    <PageHead href={HREF} title={TITLE} lead={LEAD} />
  );
  if (!res.ok) {
    if (res.code === "ERR_NOT_FOUND") notFound();
    if (res.reason === "role_not_held") return shell(<PermissionState title={TITLE} href={HREF} />);
    return shell(
      <div className={s.page}>
        {head}
        <div className={s.box} role="alert" data-state="error">
          <p className={s.boxText}>Status integrasi belum dapat dimuat.</p>
          <Link prefetch={false} href={tenantId ? `${HREF}?tenant=${tenantId}` : HREF} className={s.plain}>
            Coba Lagi
          </Link>
        </div>
      </div>,
    );
  }

  const rows = [...res.data.rows].sort((a, b) => Number(troubled(b)) - Number(troubled(a))); // what needs a look first, then by name
  const clinic = (r: (typeof rows)[number]) => (
    <Link prefetch={false} className={s.cardLink} href={`${HREF}?tenant=${r.tenantId}`}>
      {r.legalName ?? NO_NAME}
    </Link>
  );
  return shell(
    <div className={s.page}>
      {head}
      {tenantId ? (
        <div className={s.actions}>
          <p className={s.boxMuted}>Hanya satu klinik yang ditampilkan.</p>
          <Link prefetch={false} href={HREF} className={s.plain}>
            Tampilkan Semua Klinik
          </Link>
          <Link prefetch={false} href={`/vendor/tenant/${tenantId}`} className={s.plain}>
            Buka Detail Klinik
          </Link>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <div className={s.box} role="status" data-state="empty">
          <p className={s.boxText}>Belum ada klinik.</p>
        </div>
      ) : (
        <section className={s.section} aria-labelledby="daftar">
          <h2 id="daftar" className={s.sectionTitle}>Sambungan tiap klinik</h2>
          <div className={s.tableWrap} role="region" aria-label="Sambungan tiap klinik" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Sambungan tiap klinik</caption>
              <thead>
                <tr>
                  <th scope="col">Klinik</th>
                  <th scope="col">WhatsApp</th>
                  <th scope="col">SATUSEHAT</th>
                  <th scope="col">Pembayaran</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.tenantId} data-tenant={r.tenantId}>
                    <th scope="row">{clinic(r)}</th>
                    <td><Whatsapp w={r.whatsapp} /></td>
                    <td><Satusehat x={r.satusehat} /></td>
                    <td><Payments p={r.payments} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Sambungan tiap klinik">
            {rows.map((r) => (
              <li key={r.tenantId} className={s.card} data-tenant={r.tenantId}>
                <p className={s.cardTitle}>{clinic(r)}</p>
                <dl className={s.pairs}>
                  <div><dt>WhatsApp</dt><dd><Whatsapp w={r.whatsapp} /></dd></div>
                  <div><dt>SATUSEHAT</dt><dd><Satusehat x={r.satusehat} /></dd></div>
                  <div><dt>Pembayaran</dt><dd><Payments p={r.payments} /></dd></div>
                </dl>
              </li>
            ))}
          </ul>
          <p className={s.help}>Angka gagal dan ditolak dihitung dari 24 jam terakhir.</p>
        </section>
      )}
    </div>,
  );
}
