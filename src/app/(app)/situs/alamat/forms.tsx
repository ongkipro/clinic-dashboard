"use client";
// Forms of Alamat Situs. Every form that changes a domain holds its own idempotency key and draws a new one after a known answer.
import { cn } from "cn";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_HINT, FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { SlugAnswer } from "../../../../modules/public-site/domains/db";
import { cleanDomain, SHAPES } from "../../../../modules/public-site/domains/rules";
import { ConfirmSubmit } from "../../kasir/confirm";
import { addDomainAction, type AddressState, checkDomainAction, checkSlugAction, removeDomainAction, setMainAction, setSlugAction } from "./actions";

const keepTyped = (e: React.FormEvent<HTMLFormElement>) => e.preventDefault();
const SAID: Record<SlugAnswer, string> = {
  free: "Nama ini bisa dipakai.", taken: "Sudah dipakai klinik lain.", reserved: "Nama ini tidak bisa dipakai.", invalid: "Pakai 3 sampai 63 huruf kecil, angka, atau tanda hubung.",
};

export function SlugForm({ ctx, slug, base }: { ctx: RenderedContext; slug: string; base: string }) {
  const [state, action] = useActionState<AddressState, FormData>(setSlugAction, {});
  const [typed, setTyped] = useState(slug);
  const [said, setSaid] = useState<{ of: string; answer: SlugAnswer | null }>();
  const name = typed.trim().toLowerCase();
  useEffect(() => {
    if (!name || name === slug) return;
    let live = true;
    const t = setTimeout(() => { void checkSlugAction(name).then((answer) => { if (live) setSaid({ of: name, answer }); }, () => {}); }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [name, slug]);
  const answer = name !== slug && said?.of === name ? said.answer : null;
  const Icon = answer === "free" ? CircleCheck : CircleAlert;
  return (
    <form action={action} onReset={keepTyped} aria-label="Nama alamat situs" className="grid min-w-0">
      <ContextFields ctx={ctx} />
      <FormSection title="Pilih nama alamat" description="Bisa diganti sampai situs pertama kali terbit. Setelah itu tetap, supaya tautan dan kode QR yang sudah dicetak selalu berlaku."
        foot={<div className="grid min-w-0 gap-3"><FormNotice answer={state} /><FormFoot><SubmitButton>Simpan Nama</SubmitButton></FormFoot></div>}>
        <Field label="Nama alamat" help={`Tampil sebagai ${name || "nama-klinik"}.${base}`}>
          {(c) => (
            <div className="grid min-w-0 gap-2">
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <input {...c} name="slug" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="nama-klinik" maxLength={63} required autoCapitalize="none" autoCorrect="off" spellCheck={false} className={cn(FIELD_INPUT, "w-auto flex-[1_1_9rem]")} />
                <span className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">.{base}</span>
              </span>
              <span role="status" className={`flex min-h-5 items-center gap-1.5 text-sm ${answer === "free" ? "text-success" : "text-destructive"}`}>
                {answer && <><Icon aria-hidden="true" className="size-4 shrink-0" />{SAID[answer]}</>}
              </span>
            </div>
          )}
        </Field>
      </FormSection>
    </form>
  );
}

export function AddDomainForm({ ctx, second }: { ctx: RenderedContext; second: boolean }) {
  const [state, action] = useActionState<AddressState, FormData>(addDomainAction, {});
  const [typed, setTyped] = useState("");
  const [shape, setShape] = useState("www");
  const shown = cleanDomain(typed) ?? "klinikanda.co.id";
  return (
    <form action={action} onReset={keepTyped} aria-label="Pakai domain sendiri" className="grid min-w-0">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <FormSection title={second ? "Tambah domain kedua" : "Pakai domain sendiri"}
        description={second ? "Untuk pindah domain tanpa jeda: yang lama tetap melayani sampai yang baru siap." : "Domain yang sudah klinik beli bisa menjadi alamat situs dan booking. Kami tunjukkan langkahnya satu per satu."}
        foot={<div className="grid min-w-0 gap-3"><FormNotice answer={state} /><FormFoot><SubmitButton pendingLabel="Menambahkan…">Lanjut ke Data DNS</SubmitButton></FormFoot></div>}>
        <Field label="Nama domain" help="Tulis domainnya saja, tanpa https://">
          {(c) => <input {...c} name="domain" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="klinikanda.co.id" maxLength={200} required inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={FIELD_INPUT} />}
        </Field>
        <FormRow label="Alamat yang dipakai">
          <div role="radiogroup" aria-label="Alamat yang dipakai" className="grid min-w-0 gap-3">
            {SHAPES.map((x) => (
              <label key={x.key} className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-start gap-2.5 text-sm">
                <input type="radio" name="shape" value={x.key} checked={shape === x.key} onChange={() => setShape(x.key)} className="mt-0.5 size-4 shrink-0 accent-[var(--tint)]" />
                <span className="grid min-w-0 gap-0.5"><span className="font-medium [overflow-wrap:anywhere]">{x.label(shown)}</span><span className={FIELD_HINT}>{x.help}</span></span>
              </label>
            ))}
          </div>
        </FormRow>
        <FormRow label="Setelah siap">
          <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2.5 text-sm">
            <input type="checkbox" name="main" defaultChecked className="size-4 shrink-0 accent-[var(--tint)]" />
            <span className="min-w-0">Langsung jadikan alamat utama</span>
          </label>
        </FormRow>
      </FormSection>
    </form>
  );
}

function Act({ ctx, id, run, label, ask, variant = "outline" }: { ctx: RenderedContext; id: string; run: (s: AddressState, f: FormData) => Promise<AddressState>; label: string; ask?: string; variant?: "default" | "outline" | "destructive" }) {
  const [state, action, pending] = useActionState<AddressState, FormData>(run, {});
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={action} className="grid min-w-0 gap-2 has-[[data-slot^=form-]]:basis-full">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <input type="hidden" name="id" value={id} />
      {ask ? <ConfirmSubmit label={label} ask={ask} pending={pending} variant={variant} /> : <Button type="submit" variant={variant} aria-disabled={pending} className="justify-self-start">{pending ? "Meminta…" : label}</Button>}
      <FormNotice answer={state} />
    </form>
  );
}
export const CheckNow = (p: { ctx: RenderedContext; id: string }) => <Act {...p} run={checkDomainAction} variant="default" label="Periksa Sekarang" />;
export const MakeMain = ({ name, ready, ...p }: { ctx: RenderedContext; id: string; name: string; ready: boolean }) => (
  <Act {...p} run={setMainAction} label="Jadikan Alamat Utama" ask={`Jadikan ${name} alamat utama${ready ? "" : " begitu siap"}? Tautan dan kode QR lama tetap berlaku dan mengantar ke alamat ini.`} />
);
export const BackToSub = ({ sub, ...p }: { ctx: RenderedContext; sub: string }) => (
  <Act {...p} id="sub" run={setMainAction} label="Kembali ke Alamat KlinikMu" ask={`Pakai ${sub} lagi sebagai alamat utama? Domain klinik tetap terpasang dan mengantar ke sana.`} />
);
export const RemoveDomain = ({ domain, sub, ...p }: { ctx: RenderedContext; id: string; domain: string; sub: string }) => (
  <Act {...p} run={removeDomainAction} variant="destructive" label="Lepas Domain"
    ask={`Lepas ${domain}? Situs memakai ${sub}. Tautan dan cetakan yang memuat ${domain} tidak bisa dibuka lagi.`} />
);

/** The code as a file for the printer: drawn from the same path, nothing is fetched. */
export function SaveQr({ size, path, name }: { size: number; path: string; name: string }) {
  const save = () => {
    const url = URL.createObjectURL(new Blob([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`], { type: "image/svg+xml" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `qr-${name}.svg` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <Button type="button" variant="outline" size="sm" onClick={save}>Unduh Kode QR</Button>;
}
