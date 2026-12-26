// UX-23 ▸ Nomor IHS Tenaga Kesehatan — the NIK lookup form and its status (T-102 increment 4, TD-31; HYG-free presentational slice).
// Mounted by forms.tsx (LookupForm → lookupAction → requestPractitionerLookup, which seals the NIK) and page.tsx (status per staff member).
// The form runs a caller-supplied function: a URL would make it a GET form with the NIK in the address (HYG-AUDIT-105). The NIK
// field is a password-style input with autocomplete off, never prefilled, and nothing
// here ever renders a NIK back — the status shows only the outcome words. Manual IHS entry (PractitionerForm) stays beside it.
import type { RenderedContext } from "../../../modules/org/context/context";
import { ContextFields } from "../../../components/context-fields";
import { buttonVariants } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";

export type LookupState = "pending" | "matched" | "not_found" | "ambiguous" | "failed" | "expired";
export type LookupStatus = { state: LookupState; requestedAt: string; ihs?: string | null } | null;

export const LOOKUP_COPY: Record<LookupState, { text: string; tone: "neutral" | "success" | "warning" | "danger" }> = {
  pending: { text: "Pencarian dikirim. Hasilnya muncul di sini dalam beberapa menit.", tone: "neutral" },
  matched: { text: "Nomor IHS ditemukan dan disimpan.", tone: "success" },
  not_found: { text: "NIK tidak ditemukan di SATUSEHAT. Periksa NIK atau isi nomor IHS dari portal.", tone: "warning" },
  ambiguous: { text: "Lebih dari satu data cocok. Isi nomor IHS dari portal SATUSEHAT.", tone: "warning" },
  failed: { text: "Pencarian belum berhasil. Coba lagi nanti atau isi nomor IHS dari portal.", tone: "danger" },
  expired: { text: "Pencarian kedaluwarsa sebelum diproses. Kirim ulang bila perlu.", tone: "neutral" },
};
const TONE = { neutral: "text-muted-foreground", success: "text-[var(--success)]", warning: "text-[var(--warning)]", danger: "text-[var(--danger)]" } as const;

// A request saved while nothing sends to SATUSEHAT (lib/sending.ts) is still waiting: no "in a few minutes" promise.
const WAITING = { text: "Permintaan pencarian belum diproses: kirim data ke SATUSEHAT belum aktif. Isi nomor IHS dari portal.", tone: "neutral" } as const;

export function NikLookupStatus({ status, sending = true }: { status: LookupStatus; sending?: boolean }) {
  if (!status) return null;
  const c = status.state === "pending" && !sending ? WAITING : LOOKUP_COPY[status.state];
  return <p role="status" data-lookup={status.state} className={`m-0 text-sm ${TONE[c.tone]}`}>{c.text}</p>;
}

// A plain server-compatible form (no client state): the action seals the NIK on arrival; a fresh key per render keeps the command idempotent.
export function NikLookupForm({ action, ctx, cabang, staff, name, idempotencyKey, pending }: {
  action: (f: FormData) => void; ctx: RenderedContext; cabang: string; staff: string; name: string; idempotencyKey: string; pending?: boolean;
}) {
  return (
    <form action={action} aria-label={`Cari nomor IHS ${name} lewat NIK`} autoComplete="off" className="grid min-w-0 gap-2 min-[700px]:grid-cols-[minmax(0,1fr)_auto] min-[700px]:items-end">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="cabang" value={cabang} />
      <input type="hidden" name="key" value={idempotencyKey} />
      <input type="hidden" name="staff" value={staff} />
      <label className="grid gap-2 text-sm font-medium text-foreground">NIK tenaga kesehatan
        <FormInput name="nik" type="password" lock="digitCode" autoComplete="off" required minLength={16} maxLength={19} pattern="[0-9\s\-]{16,19}"
          placeholder="Masukkan 16 digit NIK" spellCheck={false} aria-describedby={`nik-${staff}-hint`} />
      </label>
      <button type="submit" disabled={pending} className={buttonVariants({ variant: "outline", size: "default" })}>Cari Nomor IHS</button>
      <p id={`nik-${staff}-hint`} className="m-0 text-xs text-muted-foreground min-[700px]:col-span-2">
        NIK hanya dipakai sekali untuk mencari nomor IHS, lalu dihapus. Tidak ditampilkan lagi.
      </p>
    </form>
  );
}
