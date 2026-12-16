"use client";
// UX-32 Ekspor Data interactive forms (PR-52; T-122).
// Both request and download embed ContextFields and require fresh HYG-026 TOTP step-up.
// Download posts via POST /ekspor/[id]/unduh (never GET/prefetch, never credential in URL).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { requestExportAction, type ExportActionState } from "./actions";
import { downloadHref } from "./model";
import { FormInput } from "../../../components/ui/form-input";

// F2-06 (c): the shared FIELD_INPUT style (FormInput default); only the width is narrowed for a 6-digit code.
const codeCls = "max-w-48 tabular-nums";

// The idempotency key is minted per mount of Key, remounted when the answer moves n (every known answer); an unknown outcome
// keeps n, so a retry re-sends the same key and export_request replays instead of queueing a second export (HYG-AUDIT-22).
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export function StartExportForm({ ctx }: { ctx: RenderedContext }) {
  const [state, action] = useActionState<ExportActionState, FormData>(requestExportAction, {});

  return (
    <form action={action} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      {(state.error || state.ok) && (
        <p
          role={state.error ? "alert" : "status"}
          className={`m-0 rounded-[var(--radius-field)] px-3 py-2 text-sm ${
            state.error ? "bg-danger-soft text-destructive" : "bg-success-soft text-success"
          }`}
        >
          {state.error ?? state.ok}
        </p>
      )}
      <label className="grid gap-1 text-sm font-medium text-foreground">
        <span>Kode autentikator 6 digit</span>
        <FormInput
          name="totp_code"
          lock="digits"
          maxLength={6}
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          className={codeCls}
        />
        <span className="text-xs font-normal text-muted-foreground">Dari aplikasi autentikator di ponsel Anda.</span>
      </label>
      <div>
        <SubmitButton pendingLabel="Meminta ekspor…" className="w-full min-[700px]:w-auto">Mulai Ekspor</SubmitButton>
      </div>
    </form>
  );
}

export function DownloadExportForm({ ctx, exportId }: { ctx: RenderedContext; exportId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setDownloading(true);
    try {
      const fd = new FormData(e.currentTarget);
      const res = await fetch(downloadHref(exportId), { method: "POST", body: fd });
      if (!res.ok) {
        let msg = "Ekspor tidak dapat diunduh.";
        try {
          const body = (await res.json()) as { message?: string };
          if (typeof body.message === "string" && body.message.trim()) msg = body.message;
        } catch {
          // non-JSON fallback
        }
        setError(msg);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("content-disposition") ?? "";
      const m = /filename="([^"]+)"/.exec(cd);
      const fileName = m?.[1] ?? `ekspor-${exportId.slice(0, 8)}.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Koneksi gagal saat mengunduh ekspor. Coba lagi.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <form method="post" action={downloadHref(exportId)} onSubmit={onSubmit} className="grid gap-2 pt-1">
      {error && (
        <p role="alert" className="m-0 rounded-[var(--radius-field)] bg-danger-soft px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <ContextFields ctx={ctx} />
        <label className="grid gap-1 text-sm font-medium text-foreground">
          <span>Kode autentikator untuk unduh (boleh kosong bila baru saja diverifikasi)</span>
          <FormInput
            name="totp_code"
            lock="digits"
            maxLength={6}
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            className={codeCls}
          />
        </label>
        <Button type="submit" variant="secondary" disabled={downloading}>
          {downloading ? "Mengunduh..." : "Unduh ZIP"}
        </Button>
      </div>
    </form>
  );
}
