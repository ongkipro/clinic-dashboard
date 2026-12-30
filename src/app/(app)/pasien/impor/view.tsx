"use client";
// UX-1 / UX-41 ▸ Impor Data Awal interactive view (PR-85, DATA-58, ARCH-10; T-128).
// Displays DPA/residency blockers explicitly, dry-run reconciliation
// totals (tabular-nums BigInt Rupiah), zero-PII validation codes, and owner batch approval/rollback.
import { cn } from "cn";
import { Check, Clock } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { type DataColumn, DataTable, Pager } from "../../../../components/templates/data-table";
import { FormColumns, FormFoot, FormSection } from "../../../../components/templates/form-page";
import { KpiRow } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { SECTION_H2 } from "../../../../components/ui/form-styles";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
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
  type ImportDryRunState,
  type RollbackBatchState,
  type StageBatchState,
} from "./actions";
import { OpeningFiles } from "./files";
import { BATCH_STATE_LABEL, ENTITY_LABEL, issueText, ROLLBACK_REASON_LABEL } from "./labels";

// A calendar date as "31 Okt 2026" (the reader answers YYYY-MM-DD).
const dateText = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : d);

type Issue = NonNullable<ImportDryRunState["issues"]>[number];
const ISSUES: [DataColumn<Issue>, ...DataColumn<Issue>[]] = [
  { id: "data", label: "Data", cell: (i) => ENTITY_LABEL[i.entity] ?? i.entity },
  { id: "baris", label: "Baris", numeric: true, cell: (i) => (i.column ? `Kolom ${i.column}` : i.rowNo > 0 ? i.rowNo : "Semua") },
  { id: "masalah", label: "Masalah", cell: issueText },
];

const BATCH_TONE: Record<string, StatusTone> = {
  staged: "draft", validated: "warning", approved: "warning", applying: "warning", applied: "success", apply_failed: "danger", rolled_back: "neutral", rejected: "danger",
};

const TOUCH_BTN = "[@media(pointer:coarse)]:min-h-[44px]";

// Derive the current step purely from the batches already received by the page.
function currentStepFrom(batches: readonly BatchSummaryDto[]): 1 | 2 | 3 {
  if (batches.some((b) => (b.state === "approved" && !b.payloadPurgedAt) || b.state === "applying")) return 3;
  if (batches.some((b) => b.state === "validated" && !b.payloadPurgedAt)) return 2;
  return 1;
}

function ImportSteps({ batches }: { batches: readonly BatchSummaryDto[] }) {
  const current = currentStepFrom(batches);
  const steps: readonly { num: 1 | 2 | 3; title: string; note: string }[] = [
    {
      num: 1,
      title: "Uji Coba",
      note: current > 1 ? "Data lolos uji coba dan tersimpan." : "Periksa berkas tanpa menyimpan data.",
    },
    {
      num: 2,
      title: "Setujui",
      note: current > 2 ? "Sudah disetujui Owner." : current === 2 ? "Tinjau dan setujui data pada riwayat di bawah." : "Owner menyetujui hasil uji coba.",
    },
    {
      num: 3,
      title: "Terapkan",
      note: current === 3 ? "Siap diterapkan pada riwayat di bawah." : "Masukkan data yang disetujui ke klinik.",
    },
  ];

  return (
    <section aria-label="Tahapan impor" className="@container min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:px-6">
      <ol className="m-0 grid min-w-0 list-none grid-cols-1 gap-3 p-0 @min-[36rem]:grid-cols-3">
        {steps.map((step) => {
          const isCurrent = step.num === current;
          const isDone = step.num < current;
          return (
            <li
              key={step.num}
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "flex min-w-0 items-start gap-3 rounded-lg border p-3",
                isCurrent ? "border-primary/40 bg-primary/5" : isDone ? "border-border bg-muted/35" : "border-border bg-background"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                  isDone ? "bg-success-soft text-success" : isCurrent ? "bg-primary text-primary-foreground" : "border border-border bg-muted text-muted-foreground"
                )}
              >
                {isDone ? <Check className="size-4" /> : step.num}
              </span>
              <div className="grid min-w-0 gap-0.5">
                <span className={cn("text-sm leading-snug", isCurrent ? "font-semibold text-foreground" : "font-medium text-foreground")}>
                  {`${step.num}. ${step.title}`}
                </span>
                <span className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{step.note}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// Batalkan Impor (HYG-AUDIT-22 P2): reverses an applied import and posts reversing journals, so the first press only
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
    <form action={(f) => { setConfirm(false); action(f); }} onReset={(e) => e.preventDefault()} className="flex flex-wrap items-center gap-2">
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
          <span className="text-sm">Batalkan impor ini dan terbitkan jurnal pembalik?</span>
          <Button type="submit" variant="destructive" size="sm" className={TOUCH_BTN} disabled={pending}>Ya, Batalkan</Button>
          <Button type="button" variant="outline" size="sm" className={TOUCH_BTN} onClick={() => setConfirm(false)}>Tidak</Button>
        </>
      ) : (
        <Button type="button" variant="outline" size="sm" className={TOUCH_BTN} disabled={pending} onClick={() => setConfirm(true)}>
          Batalkan Impor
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

const COUNTED = ["patients", "packages", "balances", "receivables", "booking_dps", "treatments", "appointments"] as const;
function countText(counts: Partial<Record<(typeof COUNTED)[number], number>>, packageRows: number): string {
  return joinList(COUNTED.filter((k) => counts[k]).map((k) => `${counts[k]} ${ENTITY_LABEL[k].toLowerCase().replace("dp", "DP")}${k === "packages" && packageRows > counts[k]! ? ` (dari ${packageRows} baris)` : ""}`));
}

function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} dan ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, dan ${items[items.length - 1]}`;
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
  const [files, setFiles] = useState(0); // how many files are chosen: any one will do, since a patient may have come with an earlier import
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

  const missing: string[] = [];
  if (!cutover) missing.push("tanggal peralihan");
  if (files === 0) missing.push("satu berkas");
  if (syntheticOnly && !synthetic) missing.push("centang pernyataan data contoh");

  const footNote = cleanRun
    ? "Uji coba bersih. Simpan untuk persetujuan Owner agar data siap diterapkan."
    : missing.length > 0
      ? `Lengkapi ${joinList(missing)} terlebih dahulu.`
      : "Siap dijalankan. Uji coba tidak menyimpan data apa pun.";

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
        <Button type="submit" variant="outline" size="sm" className={TOUCH_BTN} disabled={appPending}>Setujui Impor</Button>
      </form>
    ) : b.state === "approved" && !b.payloadPurgedAt ? (
      <form action={apAction}>
        <ContextFields ctx={ctx} />
        <input type="hidden" name="batch_id" value={b.batchId} />
        <input type="hidden" name="validation_revision" value={String(b.validationRevision)} />
        <input type="hidden" name="manifest_sha256" value={b.validatedManifestSha256} />
        <Button type="submit" size="sm" className={TOUCH_BTN} disabled={apPending}>{apPending ? "Menerapkan…" : "Terapkan Impor"}</Button>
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
      <Key key={`k${stState.n ?? 0}-${edits}`} />
      <FormSection
        stacked
        title="Uji Coba Impor"
        description="Unduh templat, isi di spreadsheet, lalu pilih berkasnya di sini. Uji coba tidak menyimpan data apa pun."
        foot={(
          <FormFoot note={footNote}>
            {/* named, so that only the pressed one of the two reads as sending */}
            <SubmitButton
              name="langkah"
              value="uji"
              variant={cleanRun ? "outline" : "default"}
              className={TOUCH_BTN}
              pendingLabel="Memeriksa…"
              onClick={() => setCheckedRun((dryState.n ?? 0) + 1)}
            >
              Jalankan Uji Coba
            </SubmitButton>
            {cleanRun && <SubmitButton formAction={stAction} className={TOUCH_BTN}>Simpan untuk Persetujuan</SubmitButton>}
          </FormFoot>
        )}
      >
        <Field label="Tanggal peralihan" help="Hari terakhir pencatatan di sistem lama.">
          {(c) => <FormDatePicker {...c} name="cutover" value={cutover} onChange={(e) => { setCutover(e.target.value); edited(); }} />}
        </Field>
        <OpeningFiles branches={branches} onText={edited} onCount={(d) => setFiles((x) => x + d)} />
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

  const readinessSide = gateBlockers.length > 0 ? (
    <FormSection
      stacked
      title="Syarat sebelum impor data nyata"
      description="Lengkapi syarat berikut sebelum menerapkan data pasien nyata. Uji coba tetap bisa Anda jalankan tanpa menyimpan data."
      foot={(
        <FormFoot>
          <Button asChild variant="outline" className={TOUCH_BTN}>
            <Link href="/kepatuhan?status=semua" className="no-underline">Buka Kepatuhan & Pendapat Ahli</Link>
          </Button>
        </FormFoot>
      )}
    >
      <ul className="m-0 grid list-none gap-3 p-0 text-sm">
        {gateBlockers.map((b) => (
          <li key={b.code} className="flex min-w-0 items-start gap-2 [overflow-wrap:anywhere]">
            <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            <span className="min-w-0">{b.label}</span>
          </li>
        ))}
      </ul>
    </FormSection>
  ) : (
    <FormSection
      stacked
      title="Syarat sebelum impor data nyata"
      description="Syarat kepatuhan klinik Anda sudah terpenuhi. Pastikan tahapan berikut sebelum data masuk ke akun klinik."
      foot={(
        <FormFoot>
          <Button asChild variant="outline" className={TOUCH_BTN}>
            <Link href="/kepatuhan?status=semua" className="no-underline">Lihat Kepatuhan & Pendapat Ahli</Link>
          </Button>
        </FormFoot>
      )}
    >
      <ul className="m-0 grid list-none gap-3 p-0 text-sm text-foreground">
        <li className="flex min-w-0 items-start gap-2.5">
          <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="min-w-0 [overflow-wrap:anywhere]">Kepatuhan dan lokasi penyimpanan data pasien sudah terpenuhi.</span>
        </li>
        <li className="flex min-w-0 items-start gap-2.5">
          <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="min-w-0 [overflow-wrap:anywhere]">Uji coba harus bersih tanpa masalah sebelum data dapat disimpan untuk persetujuan.</span>
        </li>
        <li className="flex min-w-0 items-start gap-2.5">
          <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="min-w-0 [overflow-wrap:anywhere]">Data baru masuk ke klinik setelah Anda menyetujui dan menerapkannya pada riwayat di bawah.</span>
        </li>
        {syntheticOnly && (
          <li className="flex min-w-0 items-start gap-2.5">
            <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            <span className="min-w-0 [overflow-wrap:anywhere]">Lingkungan ini hanya menerima data contoh yang dinyatakan pada formulir.</span>
          </li>
        )}
      </ul>
    </FormSection>
  );

  return (
    <>
      <ImportSteps batches={batches} />
      <FormColumns side={readinessSide}>{trial}</FormColumns>
      {totals && (
        <section aria-labelledby="hasil-uji" className="grid min-w-0 gap-3">
          <h2 id="hasil-uji" className={SECTION_H2}>Hasil uji coba</h2>
          <KpiRow items={[
            { label: "Sisa Paket", value: formatRp(totals.packagesPaidRemaining), basis },
            { label: "Saldo Pasien", value: formatRp(totals.balances), basis },
            { label: "DP Booking", value: formatRp(totals.bookingDps), basis },
            { label: "Piutang Awal", value: formatRp(totals.receivables), basis },
          ]} />
          <p className="m-0 text-sm text-muted-foreground">{`Siap masuk: ${countText(dryState.summary!.counts, dryState.packageRows ?? 0)}.`}</p>
        </section>
      )}
      <FormSection stacked title="Riwayat Impor">
        <FormNotice answer={appState} />
        <FormNotice answer={rbState} />
        <FormNotice answer={apState} />
        {batches.length === 0
          ? <p className="m-0 text-sm text-muted-foreground">Belum ada riwayat impor pada klinik ini.</p>
          : <DataTable caption="Riwayat impor" columns={history} rows={batches} rowKey={(b) => b.batchId} />}
      </FormSection>
    </>
  );
}
