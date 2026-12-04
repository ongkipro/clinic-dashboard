"use client";
// UX-30 ▸ Permintaan interactive forms (PR-50; T-121). All forms embed ContextFields (HYG-009 B2-1),
// enforce >= 44px touch targets and DESIGN.md tokens, and require explicit officer confirmation of
// received_at (never silently defaulted).
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { FormDateTimePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import type { RenderedContext } from "../../../../modules/org/context/context";
import {
  allowedLinkKinds,
  CHANNEL_LABEL,
  CHANNELS,
  CORRECTION_SCOPE_LABEL,
  CORRECTION_SCOPES,
  IDENTITY_METHOD_LABEL,
  IDENTITY_METHODS,
  identityMethodFits,
  LINK_KIND_LABEL,
  OUTCOME_BASIS_LABEL,
  OUTCOMES,
  REQUESTER_LABEL,
  REQUESTERS,
  RESTRICTION_PURPOSE_LABEL,
  RESTRICTION_PURPOSES,
  RIGHT_LABEL,
  RIGHTS,
  type DsrDetail,
  type DsrLinkOptions,
  type Outcome,
  type OutcomeBasisCode,
  type Right,
} from "../../../../modules/privacy/requests";
import {
  assignDsrAction,
  bindSubjectAction,
  closeDsrAction,
  confirmCopyHandoffAction,
  linkEvidenceAction,
  logDsrAction,
  verifyIdentityAction,
  type DsrActionState,
} from "./actions";
import { OUTCOME } from "./model";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";

// The shared field (control border, shared target and text size), never a private style (D-28).
const fieldCls = FIELD_INPUT;
const cardCls = "grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const labelCls = "grid gap-1 text-sm font-medium text-[var(--label)]";
const dateOnly = (d: Date) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(d);

function Notice({ state }: { state: DsrActionState }) {
  if (!state.error && !state.ok) return null;
  return (
    <p
      role={state.error ? "alert" : "status"}
      className={`m-0 rounded-[var(--radius-field)] px-3 py-2 text-sm ${
        state.error ? "bg-danger-soft text-destructive" : "bg-success-soft text-success"
      }`}
    >
      {state.error ?? state.ok}
      {state.createdId && (
        <>
          {" "}
          <Link href={`/privasi/permintaan/${state.createdId}`} className="underline">
            Buka detail permintaan
          </Link>
        </>
      )}
    </p>
  );
}

const BASES_BY_OUTCOME: Record<Outcome, readonly OutcomeBasisCode[]> = {
  fulfilled: ["fulfilled_delivered", "fulfilled_corrected", "fulfilled_consent_withdrawn", "fulfilled_restricted"],
  partially_fulfilled: ["partial_medical_record_retention_pmk24_2022", "partial_demographic_edit_pending", "partial_subset_applied"],
  refused: [
    "refused_medical_record_retention_pmk24_2022",
    "refused_statutory_tax_accounting_retention",
    "refused_demographic_edit_unavailable",
    "refused_unverifiable_or_unauthorized",
    "refused_no_matching_data",
  ],
  withdrawn: ["withdrawn_by_requester"],
};

// The idempotency key is minted per mount of Key and remounted when the answer moves n (every known answer, success or refusal);
// an unknown outcome keeps n, so the retry re-sends the same key and dsr_log replays instead of logging twice (HYG-AUDIT-22).
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export function LogDsrForm({ ctx }: { ctx: RenderedContext }) {
  const [state, action, pending] = useActionState(logDsrAction, {});
  const [right, setRight] = useState<Right>("access");
  // React resets the form after every answer; the fields come back from the answer's values (a refusal or an unknown outcome), so a
  // retry with the kept key sends the same request and replays (HYG-AUDIT-22 review L3). A success carries no values: the form clears.
  const v = state.values ?? {};

  return (
    <form action={action} className={cardCls}>
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <h2 className="m-0 text-base font-semibold text-foreground">Catat permintaan data pasien</h2>
      <Notice state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>
          <span>Hak yang diminta</span>
          <FormSelect name="right" value={right} onChange={(e) => setRight(e.target.value as Right)}>
            {RIGHTS.map((r) => (
              <option key={r} value={r}>{RIGHT_LABEL[r]}</option>
            ))}
          </FormSelect>
        </label>
        <label className={labelCls}>
          <span>Pemohon</span>
          <FormSelect name="requester_kind" defaultValue={v.requester_kind ?? "patient"}>
            {REQUESTERS.map((r) => (
              <option key={r} value={r}>{REQUESTER_LABEL[r]}</option>
            ))}
          </FormSelect>
        </label>
        <label className={labelCls}>
          <span>Saluran diterima</span>
          <FormSelect name="channel" defaultValue={v.channel ?? "in_person"}>
            {CHANNELS.map((c) => (
              <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>
            ))}
          </FormSelect>
        </label>
        <label className={labelCls}>
          <span>Waktu pertama diterima (WIB)</span>
          <FormDateTimePicker name="received_at" defaultValue={v.received_at} required />
        </label>
      </div>
      {right === "correction" && (
        <label className={labelCls}>
          <span>Ruang lingkup perbaikan</span>
          <FormSelect name="correction_scope" defaultValue={v.correction_scope ?? "clinical"}>
            {CORRECTION_SCOPES.map((s) => (
              <option key={s} value={s}>{CORRECTION_SCOPE_LABEL[s]}</option>
            ))}
          </FormSelect>
        </label>
      )}
      {right === "restriction" && (
        <fieldset className="m-0 grid gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          <legend className="px-1 text-sm font-medium">Tujuan pemrosesan yang dibatasi</legend>
          {RESTRICTION_PURPOSES.map((p) => (
            <label key={p} className="inline-flex min-h-[var(--target)] items-center gap-2">
              <input type="checkbox" name="requested_purposes" value={p} defaultChecked={(v.requested_purposes ?? "").split(",").includes(p)} className="h-5 w-5" />
              <span>{RESTRICTION_PURPOSE_LABEL[p]}</span>
            </label>
          ))}
        </fieldset>
      )}
      <label className={labelCls}>
        <span>ID Pasien (opsional — dapat diikat sebelum verifikasi identitas)</span>
        <input name="patient_id" type="text" defaultValue={v.patient_id ?? ""} placeholder="Kosongkan bila belum diketahui" className={fieldCls} />
      </label>
      <label className="inline-flex min-h-[var(--target)] items-start gap-2 py-1.5 text-sm">
        <input type="checkbox" name="confirm_received_at" required defaultChecked={v.confirm_received_at === "on"} className="mt-0.5 h-5 w-5 shrink-0 accent-primary" />
        <span>Saya mengonfirmasi waktu pertama permintaan diterima (tenggat 3×24 jam dihitung dari waktu ini).</span>
      </label>
      <div>
        <Button type="submit" disabled={pending}>{pending ? "Menyimpan..." : "Catat Permintaan"}</Button>
      </div>
    </form>
  );
}

export function BindSubjectForm({ ctx, detail }: { ctx: RenderedContext; detail: DsrDetail }) {
  const [state, action, pending] = useActionState(bindSubjectAction, {});
  if (detail.state === "closed" || detail.patientId || detail.identityVerifiedAt) return null;
  return (
    <form action={action} className={cardCls}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={detail.id} />
      <h3 className="m-0 text-base font-semibold">Ikat Subjek Pasien</h3>
      <p className="m-0 text-xs text-[var(--label-2)]">Hanya dapat dilakukan satu kali sebelum verifikasi identitas.</p>
      <Notice state={state} />
      <label className={labelCls}>
        <span>ID Pasien</span>
        <input name="patient_id" type="text" required placeholder="UUID pasien" className={fieldCls} />
      </label>
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Mengikat..." : "Ikat Pasien"}</Button>
      </div>
    </form>
  );
}

export function VerifyIdentityForm({ ctx, detail }: { ctx: RenderedContext; detail: DsrDetail }) {
  const [state, action, pending] = useActionState(verifyIdentityAction, {});
  if (detail.state === "closed" || detail.identityVerifiedAt) return null;
  const methods = IDENTITY_METHODS.filter((m) => identityMethodFits(detail.requester, m));
  return (
    <form action={action} className={cardCls}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={detail.id} />
      <h3 className="m-0 text-base font-semibold">Verifikasi Identitas Pemohon</h3>
      <Notice state={state} />
      <label className={labelCls}>
        <span>Metode verifikasi</span>
        <FormSelect name="method" defaultValue={methods[0]}>
          {methods.map((m) => (
            <option key={m} value={m}>{IDENTITY_METHOD_LABEL[m]}</option>
          ))}
        </FormSelect>
      </label>
      <div>
        <Button type="submit" disabled={pending}>{pending ? "Memverifikasi..." : "Verifikasi Identitas"}</Button>
      </div>
    </form>
  );
}

export function AssignDsrForm({ ctx, detail }: { ctx: RenderedContext; detail: DsrDetail }) {
  const [state, action, pending] = useActionState(assignDsrAction, {});
  if (detail.state === "closed" || !detail.identityVerifiedAt) return null;
  return (
    <form action={action} className={cardCls}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={detail.id} />
      <h3 className="m-0 text-base font-semibold">Tugaskan Petugas Privasi</h3>
      <Notice state={state} />
      <label className={labelCls}>
        <span>Petugas aktif</span>
        <FormCombobox name="staff_id" defaultValue={detail.assignedTo ?? ""} searchPlaceholder="Cari petugas…">
          <option value="">Belum ditugaskan</option>
          {detail.officers.map((o) => (
            <option key={o.staffId} value={o.staffId}>{`${o.displayName} (${o.role === "owner" ? "Owner" : "Admin Pusat"})`}</option>
          ))}
        </FormCombobox>
      </label>
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Menyimpan..." : "Simpan Penugasan"}</Button>
      </div>
    </form>
  );
}

export function ConfirmCopyHandoffForm({ ctx, detail, options }: { ctx: RenderedContext; detail: DsrDetail; options: DsrLinkOptions }) {
  const [state, action, pending] = useActionState(confirmCopyHandoffAction, {});
  if (detail.state === "closed" || detail.right !== "access" || !detail.identityVerifiedAt || !detail.patientId) return null;

  return (
    <form action={action} className={cardCls}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={detail.id} />
      <h3 className="m-0 text-base font-semibold">Konfirmasi Serah Terima Salinan RME</h3>
      <p className="m-0 text-xs text-[var(--label-2)]">
        Salinan RME yang baru diminta tidak dapat ditautkan sebelum artefak PDF (SHA-256) dan serah terimanya dikonfirmasi.
      </p>
      <Notice state={state} />
      <label className={labelCls}>
        <span>Permintaan salinan RME belum terkonfirmasi</span>
        {options.unconfirmedRecordCopies.length > 0 ? (
          <FormCombobox name="copy_request_id" defaultValue={options.unconfirmedRecordCopies[0].id} searchPlaceholder="Cari salinan rekam medis…">
            {options.unconfirmedRecordCopies.map((c) => (
              <option key={c.id} value={c.id}>{`Salinan ${c.id.slice(0, 8)} (${c.recordCount} berkas)`}</option>
            ))}
          </FormCombobox>
        ) : (
          <input name="copy_request_id" type="text" required placeholder="UUID permintaan salinan RME" className={fieldCls} />
        )}
      </label>
      <label className={labelCls}>
        <span>SHA-256 artefak salinan PDF (64 karakter hex)</span>
        <FormInput name="artifact_sha256" lock="sha256" maxLength={64} required pattern="[0-9a-fA-F]{64}" placeholder="64 karakter hex SHA-256 berkas PDF salinan" />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={labelCls}>
          <span>Saluran serah terima salinan</span>
          <FormSelect name="handoff_channel" defaultValue="in_person">
            {CHANNELS.map((c) => (
              <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>
            ))}
          </FormSelect>
        </label>
        <label className={labelCls}>
          <span>Waktu serah terima salinan (WIB)</span>
          <FormDateTimePicker name="handed_off_at" step={1} required />
        </label>
        <label className={labelCls}>
          <span>Referensi tanda terima salinan</span>
          <input name="handoff_ref" type="text" required minLength={3} maxLength={200} placeholder="Contoh: SR-2026-01" className={fieldCls} />
        </label>
      </div>
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Mengonfirmasi..." : "Konfirmasi Serah Terima Salinan"}</Button>
      </div>
    </form>
  );
}

export function LinkEvidenceForm({ ctx, detail, options }: { ctx: RenderedContext; detail: DsrDetail; options: DsrLinkOptions }) {
  const [state, action, pending] = useActionState(linkEvidenceAction, {});
  const allowed = allowedLinkKinds(detail);
  const [kind, setKind] = useState(allowed[0] ?? "record_copy");

  if (detail.state === "closed" || !detail.identityVerifiedAt || allowed.length === 0 || !detail.patientId) return null;

  const items =
    kind === "record_copy"
      ? options.recordCopies.map((x) => ({ id: x.id, label: `Salinan ${x.id.slice(0, 8)} · Ref ${x.handoffRef} (${x.recordCount} berkas)` }))
      : kind === "record_version"
        ? options.recordVersions.map((x) => ({ id: x.id, label: `Revisi RME v${x.version} (${x.id.slice(0, 8)})` }))
        : kind === "record_correction"
          ? options.recordCorrections.map((x) => ({ id: x.id, label: `Koreksi disetujui ${x.id.slice(0, 8)}` }))
          : kind === "record_addendum"
            ? options.recordAddenda.map((x) => ({ id: x.id, label: `Adendum ${x.seq} · ${dateOnly(x.createdAt)} (${x.id.slice(0, 8)})` }))
            : options.consentWithdrawals.map((x) => ({ id: x.id, label: `Penarikan ${x.purpose} (${x.id.slice(0, 8)})` }));

  return (
    <form action={action} className={cardCls}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={detail.id} />
      <h3 className="m-0 text-base font-semibold">Tautkan Bukti Pemenuhan</h3>
      <Notice state={state} />
      <label className={labelCls}>
        <span>Jenis bukti</span>
        <FormSelect name="link_kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          {allowed.map((k) => (
            <option key={k} value={k}>{LINK_KIND_LABEL[k]}</option>
          ))}
        </FormSelect>
      </label>
      <label className={labelCls}>
        <span>Catatan bukti (klaster pasien saat ini)</span>
        {items.length > 0 ? (
          <FormCombobox name="link_id" defaultValue={items[0].id} searchPlaceholder="Cari bukti…">
            {items.map((it) => (
              <option key={it.id} value={it.id}>{it.label}</option>
            ))}
          </FormCombobox>
        ) : (
          <input name="link_id" type="text" required placeholder="Belum ada kandidat — masukkan UUID bukti sah" className={fieldCls} />
        )}
      </label>
      {kind === "record_copy" && (
        <label className={labelCls}>
          <span>Referensi serah terima salinan (wajib)</span>
          <input name="handoff_ref" type="text" required minLength={3} maxLength={200} placeholder="Contoh: Tanda terima #SR-2026-01" className={fieldCls} />
        </label>
      )}
      {(kind === "record_version" || kind === "record_correction" || kind === "record_addendum") && (
        <label className="inline-flex min-h-[var(--target)] items-start gap-2 py-1.5 text-sm">
          <input type="checkbox" name="addresses_request" required className="mt-0.5 h-5 w-5 shrink-0 accent-primary" />
          <span>Saya mengonfirmasi revisi atau adendum klinis ini menjawab permintaan perbaikan pasien.</span>
        </label>
      )}
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Menautkan..." : "Tautkan Bukti"}</Button>
      </div>
    </form>
  );
}

export function CloseDsrForm({ ctx, detail }: { ctx: RenderedContext; detail: DsrDetail }) {
  const [state, action, pending] = useActionState(closeDsrAction, {});
  const availableOutcomes: Outcome[] = detail.identityVerifiedAt
    ? [...OUTCOMES].filter((o) => {
        if (detail.right === "erasure" && o === "fulfilled") return false;
        if (detail.right === "correction" && detail.correctionScope === "demographic" && o === "fulfilled") return false;
        return true;
      })
    : ["withdrawn"];
  const [outcome, setOutcome] = useState<Outcome>(availableOutcomes[0]);

  if (detail.state === "closed") return null;
  const bases = BASES_BY_OUTCOME[outcome];

  return (
    <form action={action} className={cardCls}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={detail.id} />
      <h3 className="m-0 text-base font-semibold">Tutup Permintaan</h3>
      <Notice state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>
          <span>Hasil</span>
          <FormSelect name="outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as Outcome)}>
            {availableOutcomes.map((o) => (
              <option key={o} value={o}>{OUTCOME[o]}</option>
            ))}
          </FormSelect>
        </label>
        <label className={labelCls}>
          <span>Dasar hukum / alasan terstruktur</span>
          <FormCombobox name="outcome_basis_code" defaultValue={bases[0]} key={outcome} searchPlaceholder="Cari dasar hukum…">
            {bases.map((b) => (
              <option key={b} value={b}>{OUTCOME_BASIS_LABEL[b]}</option>
            ))}
          </FormCombobox>
        </label>
      </div>

      {outcome === "withdrawn" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>
            <span>Saluran pembatalan</span>
            <FormSelect name="withdrawal_source" defaultValue="in_person">
              {CHANNELS.map((c) => (
                <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>
              ))}
            </FormSelect>
          </label>
          <label className={labelCls}>
            <span>Atestasi petugas atas pembatalan (min. 5 huruf)</span>
            <input name="withdrawal_attestation" type="text" required minLength={5} maxLength={200} placeholder="Contoh: Pemohon membatalkan langsung di meja FO" className={fieldCls} />
          </label>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={labelCls}>
            <span>Saluran serah terima</span>
            <FormSelect name="delivery_channel" defaultValue="in_person">
              {CHANNELS.map((c) => (
                <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>
              ))}
            </FormSelect>
          </label>
          <label className={labelCls}>
            <span>Waktu konfirmasi serah terima (WIB)</span>
            <FormDateTimePicker name="delivery_confirmed_at" step={1} required />
          </label>
          <label className={labelCls}>
            <span>Referensi / bukti serah terima</span>
            <input name="delivery_ref" type="text" required minLength={3} maxLength={200} placeholder="No. tanda terima / atestasi serah terima" className={fieldCls} />
          </label>
        </div>
      )}

      <label className={labelCls}>
        <span>Catatan operasional singkat (opsional, tanpa data klinis, maks. 300 huruf)</span>
        <input name="outcome_note" type="text" maxLength={300} placeholder="Tambahkan catatan operasional singkat (opsional)" className={fieldCls} />
      </label>
      <div>
        <Button type="submit" variant={detail.identityVerifiedAt ? "default" : "secondary"} disabled={pending}>{pending ? "Menutup..." : "Tutup Permintaan"}</Button>
      </div>
    </form>
  );
}
