"use client";
// UX-1 / UX-41 ▸ Impor Data Awal interactive view (PR-85, DATA-58, ARCH-10; T-128).
// Apple light-only HIG surface: displays DPA/residency blockers explicitly, dry-run reconciliation
// totals (tabular-nums BigInt Rupiah), zero-PII validation codes, and owner batch approval/rollback.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import type { BatchSummaryDto } from "../../../../modules/import";
import type { RenderedContext } from "../../../../modules/org/context/context";
import {
  applyImportBatchAction,
  approveImportBatchAction,
  dryRunImportAction,
  rollbackImportBatchAction,
  stageImportBatchAction,
  type ApplyBatchState,
  type ApproveBatchState,
  type StageBatchState,
  type ImportDryRunState,
  type RollbackBatchState,
} from "./actions";
import { BATCH_STATE_LABEL, ENTITY_LABEL, ISSUE_LABEL, ROLLBACK_REASON_LABEL } from "./labels";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { FormSelect } from "../../../../components/ui/form-select";

// A calendar date as "31 Okt 2026" (the reader answers YYYY-MM-DD).
const dateText = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : d);

function StageKey() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// Batalkan Batch (HYG-AUDIT-22 P2): reverses an applied import and posts reversing journals, so the first press only
// asks; the confirmed post carries a per-intent idempotency key (kept after an unknown outcome so a resend replays).
function RollbackForm({ ctx, batchId, action, pending, n, keep }: {
  ctx: RenderedContext; batchId: string; action: (f: FormData) => void; pending: boolean; n: number; keep?: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [seen, setSeen] = useState(n);
  if (n !== seen) {
    setSeen(n);
    if (!keep) setKey(crypto.randomUUID());
  }
  return (
    <form action={(f) => { setConfirm(false); action(f); }} className="flex flex-wrap items-center gap-2">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="batch_id" value={batchId} />
      <input type="hidden" name="key" value={key} />
      <FormSelect name="rollback_reason" required defaultValue="cutover_correction" wrapperClassName="w-52">
        {Object.entries(ROLLBACK_REASON_LABEL).map(([code, label]) => (
          <option key={code} value={code}>
            {label}
          </option>
        ))}
      </FormSelect>
      {confirm ? (
        <>
          <span className="text-sm">Batalkan batch ini dan terbitkan jurnal pembalik?</span>
          <Button type="submit" variant="destructive" size="sm" disabled={pending}>Ya, Batalkan Batch</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setConfirm(false)}>Tidak</Button>
        </>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setConfirm(true)}>
          Batalkan Batch
        </Button>
      )}
    </form>
  );
}

function formatRp(idrStr: string): string {
  try {
    const val = BigInt(idrStr);
    const neg = val < BigInt("0");
    const abs = (neg ? -val : val).toString();
    const grouped = abs.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return `${neg ? "-" : ""}Rp${grouped}`;
  } catch {
    return "Rp0";
  }
}

export function ImportWorkspaceView({
  ctx,
  gateBlockers,
  batches,
  syntheticOnly,
}: {
  ctx: RenderedContext;
  gateBlockers: { code: string; label: string }[];
  batches: BatchSummaryDto[];
  syntheticOnly: boolean; // non-production: only data declared synthetic may be stored (MIG-2)
}) {
  const [dryState, dryAction, dryPending] = useActionState<ImportDryRunState, FormData>(dryRunImportAction, {});
  const [appState, appAction, appPending] = useActionState<ApproveBatchState, FormData>(approveImportBatchAction, {});
  const [rbState, rbAction, rbPending] = useActionState<RollbackBatchState, FormData>(rollbackImportBatchAction, {});
  const [stState, stAction, stPending] = useActionState<StageBatchState, FormData>(stageImportBatchAction, {});
  const [apState, apAction, apPending] = useActionState<ApplyBatchState, FormData>(applyImportBatchAction, {});
  // The pasted text survives the action (a form action resets uncontrolled fields); editing it after a clean dry run
  // asks for a new dry run before "Simpan untuk Persetujuan" (the server validates again anyway).
  const [payload, setPayload] = useState("");
  // Controlled, and the form cancels React's post-action reset, so the declaration survives the dry run (HYG-AUDIT-2, -62).
  const [synthetic, setSynthetic] = useState(false);
  const [checkedRun, setCheckedRun] = useState<number | undefined>(undefined);
  // HYG-AUDIT-5: one staging key per intent. It rotates after a known answer (stState.n moves) or an edit of the
  // pasted data; an unknown outcome keeps n, so a retry sends the same key and the server returns the staged batch.
  const [edits, setEdits] = useState(0);
  const cleanRun = dryState.summary && checkedRun === dryState.n;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {gateBlockers.length > 0 && (
        <section
          role="status"
          className="min-w-0 rounded-[var(--radius-group)] border border-warning/30 bg-warning-soft/55 p-5 [overflow-wrap:anywhere]"
        >
          <h2 className="m-0 text-base font-semibold text-foreground">
            Impor data pasien nyata belum dapat dijalankan
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Lengkapi prasyarat kepatuhan dan residensi data berikut sebelum mengimpor data pasien. Uji coba tetap bisa dijalankan; hasilnya tidak disimpan.
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-foreground">
            {gateBlockers.map((b) => (
              <li key={b.code}>{b.label}</li>
            ))}
          </ul>
          <Link href="/kepatuhan" className="mt-3 inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Buka Kepatuhan & Pendapat Ahli</Link>
        </section>
      )}

      <section className="rounded-[var(--radius-group)] border border-border bg-card p-5 shadow-xs">
        <h2 className="m-0 text-base font-semibold text-foreground">
          Uji Coba Impor &amp; Rekonsiliasi
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Periksa data awal tanpa menyimpan apa pun. Total sisa paket, saldo pasien, DP booking, dan piutang dihitung dalam rupiah bulat.
        </p>

        {/* React resets a form after its action (form.reset(), with React events on). That reset puts a controlled checkbox
            back to its mount default while the state stays true, so the declaration looked unticked after the dry run
            (HYG-AUDIT-62). Every field here is controlled or hidden, so the form cancels the reset. */}
        <form action={dryAction} onReset={(e) => e.preventDefault()} className="mt-4 grid max-w-3xl gap-4">
          <ContextFields ctx={ctx} />
          <StageKey key={`k${stState.n ?? 0}-${edits}`} />
          <label className="grid gap-1.5 text-sm font-medium text-foreground">
            Data awal (format JSON dari tim KlinikMu)
            <textarea
              name="payload_json"
              rows={7}
              required
              value={payload}
              onChange={(e) => {
                setPayload(e.target.value);
                setCheckedRun(-1);
                setEdits((x) => x + 1);
                setSynthetic(false); // a new payload needs a fresh synthetic declaration (final W4 review L1)
              }}
              placeholder='{"cutoverDate":"2026-10-31","sourceSystem":"legacy_clinic_system","patients":[],"packages":[],"balances":[],"receivables":[],"bookingDps":[]}'
              className={`${FIELD_TEXTAREA} font-mono text-xs`}
            />
          </label>
          {syntheticOnly && (
            <label className="flex min-h-[var(--target)] items-start gap-3 text-sm text-foreground">
              <input type="checkbox" name="synthetic" className="mt-0.5 size-5" checked={synthetic} onChange={(e) => setSynthetic(e.target.checked)} />
              <span>Berkas ini data contoh (sintetis), bukan data pasien nyata. Lingkungan ini hanya menerima data sintetis.</span>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant={cleanRun ? "secondary" : "default"} disabled={dryPending || stPending} onClick={() => setCheckedRun((dryState.n ?? 0) + 1)}>
              {dryPending ? "Memvalidasi..." : "Jalankan Uji Coba"}
            </Button>
            {cleanRun && (
              <Button type="submit" formAction={stAction} disabled={dryPending || stPending}>
                {stPending ? "Menyimpan..." : "Simpan untuk Persetujuan"}
              </Button>
            )}
          </div>
          {cleanRun && (
            <p className="m-0 text-sm text-muted-foreground">
              Uji coba bersih. Simpan batch ini untuk disetujui Owner; data baru masuk setelah batch disetujui dan diterapkan.
            </p>
          )}
        </form>

        {(stState.error || stState.ok) && (
          <p
            role={stState.error ? "alert" : "status"}
            className={`mt-4 rounded-lg border px-4 py-3 text-sm font-medium ${stState.error ? "border-destructive/25 bg-danger-soft text-destructive" : "border-success/25 bg-success-soft text-success"}`}
          >
            {stState.error || stState.ok}
          </p>
        )}

        {dryState.error && (
          <p role="alert" className="mt-4 rounded-lg border border-destructive/25 bg-danger-soft px-4 py-3 text-sm font-medium text-destructive">
            {dryState.error}
          </p>
        )}

        {dryState.issues && dryState.issues.length > 0 && (
          <div className="mt-4 overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="h-10 border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground">
                  <th className="px-3 py-2 font-semibold">Entitas</th>
                  <th className="px-3 py-2 font-semibold">Baris</th>
                  <th className="px-3 py-2 font-semibold">Kode</th>
                  <th className="px-3 py-2 font-semibold">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dryState.issues.slice(0, 50).map((iss, idx) => (
                  <tr key={`${iss.entity}-${iss.rowNo}-${iss.code}-${idx}`} className="transition-colors hover:bg-muted/35">
                    <td className="px-3 py-2 font-medium text-foreground">{ENTITY_LABEL[iss.entity] ?? iss.entity}</td>
                    <td className="px-3 py-2 tabular-nums">{iss.rowNo}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{iss.code}</td>
                    <td className="px-3 py-2 text-foreground">{ISSUE_LABEL[iss.code] ?? iss.code}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {dryState.summary && (
          <div className="mt-5 grid gap-4 rounded-[var(--radius-group)] border border-success/30 bg-success-soft/50 p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="m-0 text-sm font-semibold text-foreground">
                Hasil uji coba (tanggal peralihan {dateText(dryState.summary.cutoverDate)})
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-3 @min-[44em]:grid-cols-4">
              <div className="rounded-lg border border-border bg-card p-3.5 shadow-xs">
                <div className="text-xs text-muted-foreground">Sisa Paket</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatRp(dryState.summary.totalsIdr.packagesPaidRemaining)}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3.5 shadow-xs">
                <div className="text-xs text-muted-foreground">Saldo Pasien</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatRp(dryState.summary.totalsIdr.balances)}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3.5 shadow-xs">
                <div className="text-xs text-muted-foreground">DP Booking</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatRp(dryState.summary.totalsIdr.bookingDps)}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3.5 shadow-xs">
                <div className="text-xs text-muted-foreground">Piutang Awal</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatRp(dryState.summary.totalsIdr.receivables)}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-[var(--radius-group)] border border-border bg-card p-5 shadow-xs">
        <h2 className="m-0 text-base font-semibold text-foreground">
          Riwayat Batch Impor
        </h2>
        {(appState.error || rbState.error || apState.error) && (
          <p role="alert" className="mt-3 rounded-lg border border-destructive/25 bg-danger-soft px-4 py-3 text-sm font-medium text-destructive">
            {appState.error || rbState.error || apState.error}
          </p>
        )}
        {(appState.ok || rbState.ok || apState.ok) && (
          <p role="status" className="mt-3 rounded-lg border border-success/25 bg-success-soft px-4 py-3 text-sm font-medium text-success">
            {appState.ok || rbState.ok || apState.ok}
          </p>
        )}

        {batches.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Belum ada batch impor yang tercatat pada klinik ini.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="h-10 border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground">
                  <th className="px-3 py-2 font-semibold">Sumber</th>
                  <th className="px-3 py-2 font-semibold">Tanggal Peralihan</th>
                  <th className="px-3 py-2 font-semibold">Baris</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {batches.map((b) => (
                  <tr key={b.batchId} className="transition-colors hover:bg-muted/35">
                    <td className="px-3 py-2.5 font-medium text-foreground">{b.sourceSystem}</td>
                    <td className="px-3 py-2.5 tabular-nums">{dateText(b.cutoverDate)}</td>
                    <td className="px-3 py-2.5 tabular-nums">{b.rowCount}</td>
                    <td className="px-3 py-2.5">{BATCH_STATE_LABEL[b.state] ?? b.state}</td>
                    <td className="px-3 py-2.5">
                      {b.state === "validated" && !b.payloadPurgedAt ? (
                        <form action={appAction}>
                          <ContextFields ctx={ctx} />
                          <input type="hidden" name="batch_id" value={b.batchId} />
                          <input type="hidden" name="validation_revision" value={String(b.validationRevision)} />
                          <input type="hidden" name="manifest_sha256" value={b.validatedManifestSha256} />
                          <Button type="submit" variant="secondary" size="sm" disabled={appPending}>
                            Setujui Batch
                          </Button>
                        </form>
                      ) : b.state === "approved" && !b.payloadPurgedAt ? (
                        <form action={apAction}>
                          <ContextFields ctx={ctx} />
                          <input type="hidden" name="batch_id" value={b.batchId} />
                          <input type="hidden" name="validation_revision" value={String(b.validationRevision)} />
                          <input type="hidden" name="manifest_sha256" value={b.validatedManifestSha256} />
                          <Button type="submit" size="sm" disabled={apPending}>
                            {apPending ? "Menerapkan..." : "Terapkan Batch"}
                          </Button>
                        </form>
                      ) : b.state === "applied" ? (
                        <RollbackForm ctx={ctx} batchId={b.batchId} action={rbAction} pending={rbPending} n={rbState.n ?? 0} keep={rbState.keep} />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
