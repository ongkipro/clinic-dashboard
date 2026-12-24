"use client";
// UX-32 Ekspor Data interactive forms (PR-52; T-122).
// Both request and download embed ContextFields and require fresh HYG-026 TOTP step-up.
// Download posts via POST /ekspor/[id]/unduh (never GET/prefetch, never credential in URL).
import { Download } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot, FormSection } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { type FormAnswer, FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { requestExportAction, type ExportActionState } from "./actions";
import { downloadHref, NEW_EXPORT } from "./model";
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
    <form action={action} className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <FormSection
        title={NEW_EXPORT.title}
        description={NEW_EXPORT.description}
        foot={
          <div className="grid min-w-0 gap-3">
            <FormNotice answer={state} />
            <FormFoot note="Setiap permintaan dan unduhan ekspor tercatat di Log Audit.">
              <SubmitButton pendingLabel="Meminta ekspor…">Mulai Ekspor</SubmitButton>
            </FormFoot>
          </div>
        }
      >
        <Field label="Kode autentikator 6 digit" help="Dari aplikasi autentikator di ponsel Anda.">
          {(c) => <FormInput {...c} name="totp_code" lock="digits" maxLength={6} autoComplete="one-time-code" pattern="[0-9]{6}" className={codeCls} />}
        </Field>
      </FormSection>
    </form>
  );
}

export function DownloadExportForm({ ctx, exportId }: { ctx: RenderedContext; exportId: string }) {
  const [answer, setAnswer] = useState<FormAnswer>({});
  const [downloading, setDownloading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setAnswer({});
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
        setAnswer({ error: msg });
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
      setAnswer({ error: "Koneksi gagal saat mengunduh ekspor. Coba lagi." });
    } finally {
      setDownloading(false);
    }
  }

  return (
    <form method="post" action={downloadHref(exportId)} onSubmit={onSubmit} className="grid min-w-0 gap-3 pt-1">
      <ContextFields ctx={ctx} />
      <FormNotice answer={answer} />
      <Field label="Kode autentikator untuk unduh" help="Boleh kosong bila Anda baru saja memasukkan kode.">
        {(c) => (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <FormInput {...c} name="totp_code" lock="digits" maxLength={6} autoComplete="one-time-code" pattern="[0-9]{6}" className={codeCls} />
            <Button type="submit" variant="outline" disabled={downloading}>
              <Download aria-hidden="true" />
              {downloading ? "Mengunduh…" : "Unduh ZIP"}
            </Button>
          </div>
        )}
      </Field>
    </form>
  );
}
