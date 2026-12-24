"use client";
import { Download } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { FormNotice } from "../../../components/ui/form-notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import { approveCopyAction, type CopyState } from "./actions";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
// The check of CLINICAL-39: the right patient and complete. Whether the patient may have it is not asked here.
export function ApproveCopy({ ctx, task, copy, name, mrn, records }: { ctx: RenderedContext; task: string; copy: string; name: string; mrn: string; records: number }) {
  const [s, act, pending] = useActionState<CopyState, FormData>(approveCopyAction, {});
  return (
    <form action={act} aria-label={`Periksa salinan ${name}`} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <input type="hidden" name="task" value={task} /><input type="hidden" name="copy" value={copy} />
      <ConfirmSubmit label="Salinan Sudah Benar" pending={pending} ask={() => `Salinan ini milik ${name} (${mrn}), berisi ${records} catatan, dan lengkap?`} />
      <FormNotice answer={s} />
    </form>
  );
}

// Buka Salinan: the file of this task again, for whoever checks it. Opening makes no newer copy and is written down (POST, never a link).
export function OpenCopy({ ctx, copy, name }: { ctx: RenderedContext; copy: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [s, setS] = useState<{ error?: string; ok?: string }>({});
  const href = `/salinan-rekam-medis/${copy}/berkas`;
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const body = new FormData(e.currentTarget);
    setBusy(true);
    setS({});
    try {
      const res = await fetch(href, { method: "POST", body });
      if (!res.ok) {
        const b = (await res.json().catch(() => ({}))) as { message?: string };
        return setS({ error: b.message ?? "Salinan belum bisa dibuka. Coba lagi." });
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `salinan-rekam-medis-${copy.slice(-8)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setS({ ok: "Salinan diunduh. Buka berkasnya untuk memeriksa." });
    } catch {
      setS({ error: "Koneksi gagal. Coba lagi." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form method="post" action={href} onSubmit={submit} aria-label={`Buka salinan ${name}`} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} />
      <Button type="submit" variant="outline" disabled={busy}><Download aria-hidden="true" />{busy ? "Membuka…" : "Buka Salinan"}</Button>
      <FormNotice answer={s} />
    </form>
  );
}
