// Konsol Vendor › Integrasi (UX-42, 19 §3; T-129 + HYG-024). Support only; closed error vocabulary, zero phone digits or patient IDs.
// A table at ≥ 700 px and the same rows as cards below it (NAV-7), so the status is not absent on a phone.
// HYG-AUDIT-12 (G-35, UX-42): WABA quality and messaging limit per tenant and one line per number with its branch (0152).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { readIntegrations, type CodeCount, type IntegrationTenantRow, type WabaQuality } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, mayOpen, PermissionState, RefusedScreen, tenantParam } from "../_lib/shell";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Integrasi" };

const HREF = "/vendor/integrasi";
const TITLE = "Integrasi";
const LEAD = "Status WhatsApp Business (kualitas, batas, per cabang), SATUSEHAT (kode kategori tertutup), dan webhook pembayaran per klinik.";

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
    <div className={s.head}>
      <h1 className={s.title}>{TITLE}</h1>
      <p className={s.lead}>{LEAD}</p>
    </div>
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

  const rows = res.data.rows;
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
          <p className={s.boxMuted}>Filter klinik aktif</p>
          <Link prefetch={false} href={HREF} className={s.plain}>
            Semua klinik
          </Link>
          <Link prefetch={false} href={`/vendor/tenant/${tenantId}`} className={s.plain}>
            Buka Detail Klinik
          </Link>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <div className={s.box} role="status" data-state="empty">
          <p className={s.boxText}>Belum ada klinik terdaftar untuk pemantauan integrasi.</p>
        </div>
      ) : (
        <section className={s.section} aria-labelledby="daftar">
          <h2 id="daftar" className={s.sectionTitle}>Status integrasi per klinik</h2>
          <div className={s.tableWrap} role="region" aria-label="Status integrasi per klinik" tabIndex={0}>
            <table className={s.table}>
              <caption className="sr-only">Status integrasi per klinik</caption>
              <thead>
                <tr>
                  <th scope="col">Klinik</th>
                  <th scope="col">WhatsApp Business</th>
                  <th scope="col">SATUSEHAT</th>
                  <th scope="col">Webhook Pembayaran</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.tenantId} data-tenant={r.tenantId}>
                    <th scope="row">{clinic(r)}</th>
                    <td>
                      {r.whatsapp.activeAccounts}/{r.whatsapp.accountsCount} aktif · gagal 24 jam: {r.whatsapp.failed24h}
                      <p className={s.help}>Kualitas: {quality(r.whatsapp.quality)} · {limit(r.whatsapp.limit)}</p>
                      <WabaBranches w={r.whatsapp} />
                      <p className={s.help}>Kode: {formatCodes(r.whatsapp.codes)}</p>
                    </td>
                    <td>
                      Antrean: {r.satusehat.queued} · gagal 24 jam: {r.satusehat.failed24h}
                      <p className={s.help}>Kode: {formatCodes(r.satusehat.codes)}</p>
                    </td>
                    <td>
                      Ditolak 24 jam: {r.payments.rejected24h}
                      <p className={s.help}>Kode: {formatCodes(r.payments.codes)}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={s.cards} aria-label="Status integrasi per klinik">
            {rows.map((r) => (
              <li key={r.tenantId} className={s.card} data-tenant={r.tenantId}>
                <p className={s.cardTitle}>{clinic(r)}</p>
                <dl className={s.pairs}>
                  <div><dt>WhatsApp Business</dt><dd>{r.whatsapp.activeAccounts}/{r.whatsapp.accountsCount} aktif · gagal 24 jam: {r.whatsapp.failed24h}</dd></div>
                  <div><dt>Kualitas WhatsApp</dt><dd>{quality(r.whatsapp.quality)} · {limit(r.whatsapp.limit)}</dd></div>
                  {r.whatsapp.branches.length > 0 && <div><dt>Nomor per cabang</dt><dd><WabaBranches w={r.whatsapp} /></dd></div>}
                  <div><dt>Kode WhatsApp</dt><dd>{formatCodes(r.whatsapp.codes)}</dd></div>
                  <div><dt>SATUSEHAT</dt><dd>Antrean: {r.satusehat.queued} · gagal 24 jam: {r.satusehat.failed24h}</dd></div>
                  <div><dt>Kode SATUSEHAT</dt><dd>{formatCodes(r.satusehat.codes)}</dd></div>
                  <div><dt>Webhook pembayaran</dt><dd>Ditolak 24 jam: {r.payments.rejected24h}</dd></div>
                  <div><dt>Kode pembayaran</dt><dd>{formatCodes(r.payments.codes)}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>,
  );
}
