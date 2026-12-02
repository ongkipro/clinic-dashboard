"use client";
// Detail Tenant › Siklus Hidup (HYG-AUDIT-2 G-04; 19 §3 "Ajukan Suspend / Aktifkan Kembali / Mulai Exit (pengaju: vendor finance atau
// support; penyetuju: platform owner, orang berbeda), alasan wajib"; PR-56/57). Requests and decisions go to the vendor_requests
// maker-checker rows through the console's JSON routes; the database checks roles, the tenant state and requester ≠ approver. An
// approved request is applied only by tenant_lifecycle_apply_request on clinic_executor, and no job calls it yet: the screen says
// so ("menunggu penerapan") instead of implying the status changed. An unapplied approval lapses after 30 days.
import { useState } from "react";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { ConfirmButton } from "../../_lib/confirm-button";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

export type LifecycleRow = {
  id: string; kind: "suspension" | "reactivation" | "exit"; reason: string; state: "pending" | "approved" | "rejected" | "cancelled";
  requestedBy: string | null; requestedAt: string; decidedBy: string | null; decisionReason: string | null; consumed: boolean; mine: boolean;
};

const KIND: Record<LifecycleRow["kind"], { action: string; noun: string }> = {
  suspension: { action: "Ajukan Suspend", noun: "Suspend" },
  reactivation: { action: "Aktifkan Kembali", noun: "Aktifkan kembali" },
  exit: { action: "Mulai Exit", noun: "Exit" },
};
const STATE: Record<LifecycleRow["state"], { label: string; tone: StatusTone }> = {
  pending: { label: "Menunggu persetujuan", tone: "warning" },
  // Nothing applies an approved request yet (no executor job): the clinic's status has not changed.
  approved: { label: "Disetujui — menunggu penerapan", tone: "warning" },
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

  if (kinds.length === 0 && rows.length === 0) return null;
  return (
    <section className={s.section} aria-labelledby="siklus">
      <h2 id="siklus" className={s.sectionTitle}>Siklus Hidup</h2>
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
          className={s.fieldset}
          onSubmit={(e) => {
            e.preventDefault();
            run("lifecycle-request", { tenantId, kind, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() });
          }}
        >
          <p className={s.boxText}><strong>{KIND[kind].action}</strong>. Pemilik Platform lain perlu menyetujui. Status klinik baru berubah setelah pengajuan yang disetujui diterapkan.</p>
          <div className={s.field}>
            <label className={s.label} htmlFor="lc-reason">Alasan</label>
            <input className={s.input} id="lc-reason" name="reason" minLength={10} maxLength={500} placeholder="Contoh: Tagihan server belum dibayar 60 hari" required />
          </div>
          <div className={s.actions}>
            <button type="button" className={s.plain} onClick={() => setKind(null)}>Batal</button>
            <button type="submit" className={s.primary} aria-disabled={busy}>Kirim Pengajuan</button>
          </div>
        </form>
      )}
      {rows.length > 0 && (
        <ul className={s.cardsAlways} aria-label="Pengajuan siklus hidup">
          {rows.map((r) => (
            <li key={r.id} className={s.card} data-request={r.id}>
              <div className={s.header}>
                <p className={s.cardTitle}>{KIND[r.kind].noun}</p>
                <StatusBadge tone={r.consumed ? "neutral" : STATE[r.state].tone}>{r.consumed ? "Diterapkan" : STATE[r.state].label}</StatusBadge>
              </div>
              <dl className={s.pairs}>
                <div><dt>Alasan</dt><dd>{r.reason}</dd></div>
                <div><dt>Diajukan</dt><dd>{r.requestedBy ?? "—"} · {r.at}</dd></div>
                {r.decidedBy && <div><dt>Diputuskan</dt><dd>{r.decidedBy}{r.decisionReason ? ` · ${r.decisionReason}` : ""}</dd></div>}
              </dl>
              {r.state === "approved" && !r.consumed && (
                <p className={s.warnNotice}>Status klinik belum berubah; penerapan otomatis belum tersedia. Persetujuan berlaku 30 hari.</p>
              )}
              {r.state === "pending" && owner && !r.mine && (
                <div className={s.fieldset}>
                  <div className={s.field}>
                    <label className={s.label} htmlFor={`d-${r.id}`}>Alasan keputusan (wajib untuk Tolak)</label>
                    <input className={s.input} id={`d-${r.id}`} maxLength={500} value={reasons[r.id] ?? ""} onChange={(e) => setReasons({ ...reasons, [r.id]: e.target.value })} placeholder="Tulis alasan" />
                  </div>
                  <div className={s.actions}>
                    <ConfirmButton
                      label="Setujui"
                      tone="primary"
                      question={`Setujui ${KIND[r.kind].noun.toLowerCase()} untuk klinik ini? Status klinik belum berubah sampai pengajuan diterapkan; penerapan otomatis belum tersedia.`}
                      busy={busy}
                      onConfirm={() => run("lifecycle-decide", { requestId: r.id, approve: true, reason: reasons[r.id] ?? "" })}
                    />
                    <button
                      type="button"
                      className={s.dangerQuiet}
                      aria-disabled={busy}
                      onClick={() => ((reasons[r.id] ?? "").trim().length < 3 ? setError("Tulis alasan penolakan.") : run("lifecycle-decide", { requestId: r.id, approve: false, reason: reasons[r.id] }))}
                    >
                      Tolak
                    </button>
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
