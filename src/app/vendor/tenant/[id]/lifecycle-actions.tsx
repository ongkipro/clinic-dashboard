"use client";
// Detail Tenant › Siklus Hidup (HYG-AUDIT-2 G-04; 19 §3 "Ajukan Suspend / Aktifkan Kembali / Mulai Exit (pengaju: vendor finance atau
// support; penyetuju: platform owner, orang berbeda), alasan wajib"; PR-56/57). Requests and decisions go to the vendor_requests
// maker-checker rows through the console's JSON routes; the database checks roles, the tenant state and requester ≠ approver. An
// approved request is applied by the worker's lifecycle executor (HYG-AUDIT-4, clinic_executor, within one maintenance cycle); the
// screen shows "Diterapkan" with its time once applied, "sedang diterapkan" until then, and why one cannot be applied (0152 `blocked`:
// the clinic's status moved on, the approver left, or the 30-day approval lapsed).
import { useState } from "react";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { ConfirmButton } from "../../_lib/confirm-button";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

export type LifecycleRow = {
  id: string; kind: "suspension" | "reactivation" | "exit" | "closure"; reason: string; state: "pending" | "approved" | "rejected" | "cancelled";
  requestedBy: string | null; requestedAt: string; decidedBy: string | null; decisionReason: string | null; consumed: boolean; mine: boolean;
  appliedAt: string | null; blocked: string | null; handover: string | null;
};

const KIND: Record<LifecycleRow["kind"], { action: string; noun: string; ask: string }> = {
  suspension: { action: "Ajukan Penangguhan", noun: "Penangguhan", ask: "penangguhan klinik ini" },
  reactivation: { action: "Aktifkan Kembali", noun: "Aktifkan kembali", ask: "klinik ini aktif kembali" },
  exit: { action: "Ajukan Klinik Keluar", noun: "Klinik keluar", ask: "klinik ini mulai proses keluar" },
  closure: { action: "Ajukan Penutupan", noun: "Penutupan klinik", ask: "penutupan klinik ini" }, // asked in closure.tsx
};
// Why an approved request cannot be applied (vendor_lifecycle_block, 0152); anything else reads as the generic line.
const BLOCKED: Record<string, string> = {
  superseded: "Status klinik sudah berubah setelah pengajuan ini dibuat, jadi pengajuan ini tidak berlaku lagi.",
  not_a_step: "Status klinik sudah berubah sehingga pengajuan ini tidak berlaku lagi.",
  approval_expired: "Persetujuan sudah lewat 30 hari.",
  approver_inactive: "Pemilik Platform yang menyetujui sudah tidak aktif.",
};
const blockedText = (b: string) => BLOCKED[b] ?? "Pengajuan ini ditolak saat diterapkan.";

const STATE: Record<LifecycleRow["state"], { label: string; tone: StatusTone }> = {
  pending: { label: "Menunggu persetujuan", tone: "warning" },
  // The worker applies an approved request within minutes; until then the clinic's status has not changed.
  approved: { label: "Disetujui, sedang diterapkan", tone: "warning" },
  rejected: { label: "Ditolak", tone: "danger" },
  cancelled: { label: "Dibatalkan", tone: "neutral" },
};

// Which requests the tenant's state allows, and which roles may make each (vendor_request_roles).
function offered(state: string, roles: string[]): LifecycleRow["kind"][] {
  const maker = roles.includes("vendor_finance") || roles.includes("support");
  const out: LifecycleRow["kind"][] = [];
  if (state === "live" && maker) out.push("suspension");
  if (state === "suspended" && roles.includes("platform_owner")) out.push("reactivation");
  if ((state === "live" || state === "suspended") && maker) out.push("exit");
  return out;
}

export function LifecycleSection({ tenantId, state, roles, rows }: {
  tenantId: string; state: string; roles: string[]; rows: (LifecycleRow & { at: string })[];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [kind, setKind] = useState<LifecycleRow["kind"] | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const owner = roles.includes("platform_owner");
  const kinds = offered(state, roles).filter((k) => !rows.some((r) => r.kind === k && r.state === "pending"));

  async function run(action: string, body: unknown) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post(action, body);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    window.location.reload();
  }

  if (kinds.length === 0 && rows.length === 0) {
    if (!owner || (state !== "live" && state !== "suspended")) return null;
    // The one who decides sees who may ask, instead of nothing (vendor_request_roles).
    return (
      <section className={s.section} aria-labelledby="siklus">
        <h2 id="siklus" className={s.sectionTitle}>Status klinik</h2>
        <div className={s.box}><p className={s.boxMuted}>Penangguhan dan proses keluar diajukan tim Keuangan atau Dukungan, lalu disetujui di sini oleh Pemilik Platform.</p></div>
      </section>
    );
  }
  return (
    <section className={s.section} aria-labelledby="siklus">
      <h2 id="siklus" className={s.sectionTitle}>Status klinik</h2>
      {error && <p className={s.alert} role="alert">{error}</p>}
      {kinds.length > 0 && (
        <div className={s.actions}>
          {kinds.map((k) => (
            <button key={k} type="button" className={k === "reactivation" ? s.primary : s.dangerQuiet} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {KIND[k].action}
            </button>
          ))}
        </div>
      )}
      {kind && (
        <form
          method="post"
          className={s.fieldset}
          onSubmit={(e) => {
            e.preventDefault();
            run("lifecycle-request", { tenantId, kind, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() });
          }}
        >
          <p className={s.boxText}><strong>{KIND[kind].action}</strong>. Pemilik Platform lain perlu menyetujui. Status klinik baru berubah setelah pengajuan yang disetujui diterapkan.</p>
          <div className={s.field}>
            <label className={s.label} htmlFor="lc-reason">Alasan</label>
            <input className={s.input} id="lc-reason" name="reason" minLength={10} maxLength={500} placeholder="Contoh: Tagihan belum dibayar" required />
          </div>
          <div className={s.actions}>
            <button type="button" className={s.plain} onClick={() => setKind(null)}>Batal</button>
            <button type="submit" className={s.primary} aria-disabled={busy}>Kirim Pengajuan</button>
          </div>
        </form>
      )}
      {rows.length > 0 && (
        <ul className={s.cardsAlways} aria-label="Pengajuan perubahan status">
          {rows.map((r) => (
            <li key={r.id} className={s.card} data-request={r.id}>
              <div className={s.header}>
                <p className={s.cardTitle}>{KIND[r.kind].noun}</p>
                {r.consumed ? (
                  <StatusBadge tone="success">Diterapkan</StatusBadge>
                ) : r.state === "approved" && r.blocked ? (
                  <StatusBadge tone="danger">Tidak dapat diterapkan</StatusBadge>
                ) : (
                  <StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>
                )}
              </div>
              <dl className={s.pairs}>
                <div><dt>Alasan</dt><dd>{r.reason}</dd></div>
                {r.handover && <div><dt>Penyerahan data</dt><dd>{r.handover}</dd></div>}
                <div><dt>Diajukan</dt><dd>{r.requestedBy ?? "Tidak tercatat"} · {r.at}</dd></div>
                {r.decidedBy && <div><dt>Diputuskan</dt><dd>{r.decidedBy}{r.decisionReason ? ` · ${r.decisionReason}` : ""}</dd></div>}
                {r.appliedAt && <div><dt>Diterapkan</dt><dd>{r.appliedAt}</dd></div>}
              </dl>
              {r.state === "approved" && !r.consumed && (
                <p className={s.warnNotice}>
                  {r.blocked
                    ? `Status klinik tidak berubah. ${blockedText(r.blocked)} Ajukan lagi bila masih perlu.`
                    : r.kind === "closure" ? "Klinik ditutup otomatis dalam beberapa menit, lalu semua aksesnya berakhir." : "Status klinik berubah otomatis dalam beberapa menit, lalu Owner klinik menerima pemberitahuan."}
                </p>
              )}
              {r.state === "pending" && owner && !r.mine && (
                <div className={s.fieldset}>
                  <div className={s.field}>
                    <label className={s.label} htmlFor={`d-${r.id}`}>Alasan keputusan (wajib bila menolak)</label>
                    <input className={s.input} id={`d-${r.id}`} maxLength={500} value={reasons[r.id] ?? ""} onChange={(e) => setReasons({ ...reasons, [r.id]: e.target.value })} placeholder="Tulis alasan" />
                  </div>
                  <div className={s.actions}>
                    <ConfirmButton
                      label="Setujui"
                      tone="primary"
                      question={`Setujui ${KIND[r.kind].ask}? ${r.kind === "closure" ? "Akses klinik berakhir dalam beberapa menit dan tidak bisa dibuka lagi." : "Status klinik berubah otomatis dalam beberapa menit dan Owner klinik diberi tahu."}`}
                      busy={busy}
                      onConfirm={() => run("lifecycle-decide", { requestId: r.id, approve: true, reason: reasons[r.id] ?? "" })}
                    />
                    {/* HYG-AUDIT-50: a rejection is final, so it asks first (after the reason check), as Setujui does. */}
                    <ConfirmButton
                      label="Tolak"
                      question={`Tolak ${KIND[r.kind].ask}? Pengajuan ditutup dan perlu diajukan ulang bila masih diperlukan.`}
                      busy={busy}
                      check={() => ((reasons[r.id] ?? "").trim().length < 3 ? (setError("Tulis alasan penolakan."), false) : true)}
                      onConfirm={() => run("lifecycle-decide", { requestId: r.id, approve: false, reason: reasons[r.id] ?? "" })}
                    />
                  </div>
                </div>
              )}
              {r.state === "pending" && r.mine && (
                <ConfirmButton label="Batalkan Pengajuan" question="Batalkan pengajuan ini?" busy={busy} onConfirm={() => run("lifecycle-cancel", { requestId: r.id })} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
