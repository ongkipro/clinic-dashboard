"use client";
// UX-1 / UX-41 ▸ Impor Data Awal interactive view (PR-85, DATA-58, ARCH-10; T-128).
// Displays DPA/residency blockers explicitly, dry-run reconciliation
// totals (tabular-nums BigInt Rupiah), zero-PII validation codes, and owner batch approval/rollback.
import { Clock } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { type DataColumn, DataTable, Pager } from "../../../../components/templates/data-table";
import { FormColumns, FormFoot, FormSection } from "../../../../components/templates/form-page";
import { KpiRow } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { SubmitButton } from "../../../../components/ui/submit-button";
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
import { OpeningFiles } from "./files";
import { BATCH_STATE_LABEL, ENTITY_LABEL, ISSUE_LABEL, ROLLBACK_REASON_LABEL } from "./labels";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { SECTION_H2 } from "../../../../components/ui/form-styles";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";

// A calendar date as "31 Okt 2026" (the reader answers YYYY-MM-DD).
const dateText = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : d);

type Issue = NonNullable<ImportDryRunState["issues"]>[number];
const ISSUES: [DataColumn<Issue>, ...DataColumn<Issue>[]] = [
  { id: "data", label: "Data", cell: (i) => ENTITY_LABEL[i.entity] ?? i.entity },
  { id: "baris", label: "Baris", numeric: true, cell: (i) => (i.rowNo > 0 ? i.rowNo : "Semua") },
  { id: "masalah", label: "Masalah", cell: (i) => ISSUE_LABEL[i.code] ?? i.code },
];

const BATCH_TONE: Record<string, StatusTone> = {
  staged: "draft", validated: "warning", approved: "warning", applying: "warning", applied: "success", apply_failed: "danger", rolled_back: "neutral", rejected: "danger",
};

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
  branches,
  syntheticOnly,
}: {
  ctx: RenderedContext;
  gateBlockers: { code: string; label: string }[];
  batches: BatchSummaryDto[];
  branches: { code: string; name: string }[];
  syntheticOnly: boolean; // non-production: only data declared synthetic may be stored (MIG-2)
}) {
  const [dryState, dryAction] = useActionState<ImportDryRunState, FormData>(dryRunImportAction, {});
  const [appState, appAction, appPending] = useActionState<ApproveBatchState, FormData>(approveImportBatchAction, {});
  const [rbState, rbAction, rbPending] = useActionState<RollbackBatchState, FormData>(rollbackImportBatchAction, {});
  const [stState, stAction] = useActionState<StageBatchState, FormData>(stageImportBatchAction, {});
  const [apState, apAction, apPending] = useActionState<ApplyBatchState, FormData>(applyImportBatchAction, {});
  // The chosen files survive the action (the form stops React's reset); another file after a clean dry run
  // asks for a new dry run before "Simpan untuk Persetujuan" (the server validates again anyway).
  const [cutover, setCutover] = useState("");
  // Controlled, and the form cancels React's post-action reset, so the declaration survives the dry run (HYG-AUDIT-2, -62).
  const [synthetic, setSynthetic] = useState(false);
  const [checkedRun, setCheckedRun] = useState<number | undefined>(undefined);
  // HYG-AUDIT-5: one staging key per intent. It rotates after a known answer (stState.n moves) or a change of the
  // chosen files; an unknown outcome keeps n, so a retry sends the same key and the server returns the staged batch.
  const [edits, setEdits] = useState(0);
  const cleanRun = dryState.summary && checkedRun === dryState.n;
  const edited = () => {
    setCheckedRun(-1);
    setEdits((x) => x + 1);
    setSynthetic(false); // another file needs a fresh synthetic declaration (final W4 review L1)
  };

  const history: [DataColumn<BatchSummaryDto>, ...DataColumn<BatchSummaryDto>[]] = [
    { id: "sumber", label: "Sumber", cell: (b) => (b.sourceSystem === "legacy_clinic_system" ? "Sistem lama" : b.sourceSystem) },
    { id: "tanggal", label: "Tanggal peralihan", cell: (b) => dateText(b.cutoverDate) },
    { id: "baris", label: "Baris", numeric: true, cell: (b) => b.rowCount },
    { id: "status", label: "Status", cell: (b) => <StatusBadge tone={BATCH_TONE[b.state] ?? "neutral"}>{BATCH_STATE_LABEL[b.state] ?? b.state}</StatusBadge> },
    { id: "aksi", label: "Aksi", cell: (b) => b.state === "validated" && !b.payloadPurgedAt ? (
      <form action={appAction}>
        <ContextFields ctx={ctx} />
        <input type="hidden" name="batch_id" value={b.batchId} />
        <input type="hidden" name="validation_revision" value={String(b.validationRevision)} />
        <input type="hidden" name="manifest_sha256" value={b.validatedManifestSha256} />
        <Button type="submit" variant="outline" size="sm" disabled={appPending}>Setujui Batch</Button>
      </form>
    ) : b.state === "approved" && !b.payloadPurgedAt ? (
      <form action={apAction}>
        <ContextFields ctx={ctx} />
        <input type="hidden" name="batch_id" value={b.batchId} />
        <input type="hidden" name="validation_revision" value={String(b.validationRevision)} />
        <input type="hidden" name="manifest_sha256" value={b.validatedManifestSha256} />
        <Button type="submit" size="sm" disabled={apPending}>{apPending ? "Menerapkan…" : "Terapkan Batch"}</Button>
      </form>
    ) : b.state === "applied" ? (
      <RollbackForm ctx={ctx} batchId={b.batchId} action={rbAction} pending={rbPending} n={rbState.n ?? 0} keep={rbState.keep} />
    ) : <span className="text-muted-foreground">Tidak ada</span> },
  ];

  const totals = dryState.summary?.totalsIdr;
  const basis = dryState.summary ? `per ${dateText(dryState.summary.cutoverDate)}` : "";
  // React resets a form after its action (form.reset(), with React events on). That reset puts a controlled checkbox
  // back to its mount default while the state stays true, so the declaration looked unticked after the dry run
  // (HYG-AUDIT-62). Every field here is controlled or hidden, so the form cancels the reset.
  const trial = (
    <form action={dryAction} onReset={(e) => e.preventDefault()} className="min-w-0">
      <ContextFields ctx={ctx} />
      <StageKey key={`k${stState.n ?? 0}-${edits}`} />
      <FormSection stacked title="Uji Coba Impor" description="Unduh templat, isi di spreadsheet, simpan sebagai CSV UTF-8, lalu pilih berkasnya di sini. Uji coba tidak menyimpan apa pun."
        foot={(
          <FormFoot note={cleanRun ? "Uji coba bersih. Simpan batch ini untuk disetujui Owner; data baru masuk setelah batch disetujui dan diterapkan." : undefined}>
            {/* named, so that only the pressed one of the two reads as sending */}
            <SubmitButton name="langkah" value="uji" variant={cleanRun ? "outline" : "default"} pendingLabel="Memeriksa…" onClick={() => setCheckedRun((dryState.n ?? 0) + 1)}>
              Jalankan Uji Coba
            </SubmitButton>
            {cleanRun && <SubmitButton formAction={stAction}>Simpan untuk Persetujuan</SubmitButton>}
          </FormFoot>
        )}>
        <Field label="Tanggal peralihan" help="Hari terakhir pencatatan di sistem lama.">
          {(c) => <FormDatePicker {...c} name="cutover" value={cutover} onChange={(e) => { setCutover(e.target.value); edited(); }} />}
        </Field>
        <OpeningFiles branches={branches} onText={edited} />
        {syntheticOnly && (
          <label className="flex min-h-[var(--target)] cursor-pointer items-start gap-3 text-sm text-foreground">
            <input type="checkbox" name="synthetic" className="mt-0.5 size-4 shrink-0 accent-primary" checked={synthetic} onChange={(e) => setSynthetic(e.target.checked)} />
            <span>Berkas ini data contoh (sintetis), bukan data pasien nyata. Lingkungan ini hanya menerima data sintetis.</span>
          </label>
        )}
        <FormNotice answer={stState} />
        <FormNotice answer={dryState} />
        {dryState.issues && dryState.issues.length > 0 && <DataTable caption="Masalah pada data" columns={ISSUES} rows={dryState.issues.slice(0, 50)} from="32em" />}
        <Pager shown={50} total={dryState.issues?.length ?? 0} noun="masalah pertama" />
      </FormSection>
    </form>
  );

  return (
    <>
      {gateBlockers.length > 0 ? (
        <FormColumns side={(
          <FormSection stacked title="Impor data pasien nyata belum dapat dijalankan" description="Lengkapi syarat ini dulu. Uji coba tetap bisa dijalankan; hasilnya tidak disimpan."
            foot={<FormFoot><Button asChild variant="outline"><Link href="/kepatuhan" className="no-underline">Buka Kepatuhan & Pendapat Ahli</Link></Button></FormFoot>}>
            <ul className="m-0 grid list-none gap-3 p-0 text-sm">
              {gateBlockers.map((b) => (
                <li key={b.code} className="flex min-w-0 items-start gap-2 [overflow-wrap:anywhere]"><Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" /><span className="min-w-0">{b.label}</span></li>
              ))}
            </ul>
          </FormSection>
        )}>{trial}</FormColumns>
      ) : trial}
      {totals && (
        <section aria-labelledby="hasil-uji" className="grid min-w-0 gap-3">
          <h2 id="hasil-uji" className={SECTION_H2}>Hasil uji coba</h2>
          <KpiRow items={[
            { label: "Sisa Paket", value: formatRp(totals.packagesPaidRemaining), basis }, { label: "Saldo Pasien", value: formatRp(totals.balances), basis },
            { label: "DP Booking", value: formatRp(totals.bookingDps), basis }, { label: "Piutang Awal", value: formatRp(totals.receivables), basis },
          ]} />
        </section>
      )}
      <FormSection stacked title="Riwayat Batch Impor">
        <FormNotice answer={appState} />
        <FormNotice answer={rbState} />
        <FormNotice answer={apState} />
        {batches.length === 0
          ? <p className="m-0 text-sm text-muted-foreground">Belum ada batch impor yang tercatat pada klinik ini.</p>
          : <DataTable caption="Riwayat batch impor" columns={history} rows={batches} rowKey={(b) => b.batchId} />}
      </FormSection>
    </>
  );
}
