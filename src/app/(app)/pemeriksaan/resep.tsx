"use client";
// Resep on the exam sheet (D-06, UX-8 ▸ Resep, 19:91, PR-18; HYG-AUDIT-8). The examining doctor drafts a prescription
// of catalogue products (quantity, dose and frequency as the signa, optional KFA code, external use), removes a line,
// and signs it with the same TOTP step-up form as the examination (StepUpSign, D-01). A signed prescription is shown
// locked with its validity and each line's dispensing state. Every form posts its rendered context and an idempotency
// key; the key survives an unknown outcome (the action keeps n) and is rotated after a known answer.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";
import { FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { RenderedContext } from "../../../modules/org/context/context";
import { addRxItemAction, createRxAction, removeRxItemAction, type RxState, signRxAction } from "./actions";
import type { CatalogOption, SheetRx } from "./data";
import { StepUpSign } from "./forms";

const hintCls = "m-0 text-xs text-muted-foreground";
const muted = "m-0 text-sm text-muted-foreground";
const card = "grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const badge = "max-w-full items-start justify-self-start whitespace-normal text-left [overflow-wrap:anywhere]";
const date = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const dateTime = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
const qty = (n: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 }).format(Number(n));
const DISPENSING: Record<string, string> = { queued: "menunggu disiapkan", prepared: "disiapkan", handed: "diserahkan", cancelled: "dibatalkan" };

type Base = { ctx: RenderedContext; visit: string };
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Hidden({ ctx, visit, rx }: Base & { rx?: string }) {
  return (<><ContextFields ctx={ctx} /><input type="hidden" name="visit" value={visit} />{rx && <input type="hidden" name="rx" value={rx} />}</>);
}
function Notice({ s }: { s: RxState }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
    </>
  );
}

export function ResepPanel({ ctx, visit, prescriptions, catalog, planVersions, canWrite }: Base & {
  prescriptions: SheetRx[]; catalog: CatalogOption[]; planVersions: string[]; canWrite: boolean;
}) {
  // Products only (prescription_item_add takes an active product version); the plan's products first (19:91 "dari rencana").
  const products = catalog.filter((c) => c.kind === "product")
    .map((c) => ({ ...c, planned: planVersions.includes(c.versionId) }))
    .sort((a, b) => Number(b.planned) - Number(a.planned));
  const ownDraft = prescriptions.some((r) => r.mine && r.state === "draft");
  return (
    <div className="grid min-w-0 gap-3">
      {prescriptions.length === 0 && <p className={muted}>Belum ada resep untuk kunjungan ini.</p>}
      {prescriptions.map((r) => <RxCard key={r.id} base={{ ctx, visit }} rx={r} products={products} editable={canWrite && r.mine && r.state === "draft"} />)}
      {canWrite && !ownDraft && <NewRx ctx={ctx} visit={visit} />}
    </div>
  );
}

function NewRx({ ctx, visit }: Base) {
  const [s, act, pending] = useActionState<RxState, FormData>(createRxAction, {});
  const id = useId();
  return (
    <form action={act} key={`n${s.n ?? 0}`} aria-label="Buat resep" className="grid min-w-0 gap-2">
      <Hidden ctx={ctx} visit={visit} /><Key />
      <label htmlFor={`${id}-a`} className="inline-flex min-h-[var(--target)] cursor-pointer items-center gap-2">
        <input id={`${id}-a`} type="checkbox" name="acute" value="1" className="size-4 shrink-0 accent-primary" />
        Resep akut (masa berlaku lebih pendek)
      </label>
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start max-md:w-full">{pending ? "Membuat…" : "Buat Resep"}</Button>
    </form>
  );
}

function RxCard({ base, rx, products, editable }: {
  base: Base; rx: SheetRx; products: (CatalogOption & { planned: boolean })[]; editable: boolean;
}) {
  const signed = rx.state === "signed";
  const label = signed
    ? `Ditandatangani · ${dateTime(rx.signed_at!)}${rx.valid_until ? ` · berlaku sampai ${date(rx.valid_until)}` : ""}`
    : rx.mine ? "Draf resep" : `Draf resep · ${rx.prescriber}`;
  return (
    <section aria-label={signed ? `Resep ditandatangani ${dateTime(rx.signed_at!)}` : "Draf resep"} className={card}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <StatusBadge tone={signed ? "locked" : "neutral"} className={badge}>{label}</StatusBadge>
        {rx.is_acute && <StatusBadge tone="warning">Akut</StatusBadge>}
      </div>
      <p className={hintCls}>{`Dokter penulis resep: ${rx.prescriber}`}</p>
      {rx.items.length === 0 ? <p className={muted}>Belum ada obat.</p> : (
        <ul className="m-0 grid min-w-0 list-none gap-1 p-0" aria-label="Obat dalam resep">
          {rx.items.map((i) => (
            <li key={i.id} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--separator)] py-1 first:border-t-0">
              <span className="grid min-w-0 grow basis-[14rem] gap-0.5">
                <span className="font-semibold [overflow-wrap:anywhere]">{`${i.item.name} · ${qty(i.quantity)} ${i.item.unit}`}</span>
                <span className="text-sm [overflow-wrap:anywhere]">{i.signa}</span>
                {(i.kfa_code || i.external_use) && <span className={hintCls}>{[i.kfa_code ? `KFA ${i.kfa_code}` : "", i.external_use ? "Obat luar" : ""].filter(Boolean).join(" · ")}</span>}
              </span>
              {signed && i.dispensing && <StatusBadge tone="neutral">{`Apotek: ${DISPENSING[i.dispensing.state] ?? i.dispensing.state}`}</StatusBadge>}
              {editable && <RemoveRxItem base={base} rx={rx.id} item={i.id} name={i.item.name} />}
            </li>
          ))}
        </ul>
      )}
      {signed && <p className={hintCls}>Resep yang sudah ditandatangani terkunci; apoteker menyiapkannya di Siapkan.</p>}
      {editable && <AddRxItem base={base} rx={rx.id} products={products} />}
      {editable && rx.items.length > 0 && (
        <StepUpSign action={signRxAction} label="Tanda tangani resep"
          hint="Dari aplikasi autentikator di ponsel Anda; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir. Setelah ditandatangani, resep terkunci dan dikirim ke apotek.">
          <Hidden {...base} rx={rx.id} />
        </StepUpSign>
      )}
    </section>
  );
}

function AddRxItem({ base, rx, products }: { base: Base; rx: string; products: (CatalogOption & { planned: boolean })[] }) {
  const [s, act, pending] = useActionState<RxState, FormData>(addRxItemAction, {});
  const id = useId();
  const v = s.values ?? {}; // kept after an unknown outcome, so the retry sends the same request
  return (
    <form action={act} key={`a${s.n ?? 0}`} aria-label="Tambah obat ke resep" className="grid min-w-0 gap-3 border-t border-[var(--separator)] pt-3">
      <Hidden {...base} rx={rx} /><Key />
      <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-v`}>Obat</label>
        <FormCombobox id={`${id}-v`} name="version" required defaultValue={v.version ?? ""} searchPlaceholder="Cari produk…">
          <option value="" disabled>Pilih produk dari katalog</option>
          {products.map((c) => <option key={c.versionId} value={c.versionId}>{c.planned ? `${c.name} (dari rencana)` : c.name}</option>)}
        </FormCombobox></div>
      <div className="grid min-w-0 grid-cols-2 items-start gap-2">
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-q`}>Jumlah</label>
          <FormInput id={`${id}-q`} lock="none" inputMode="decimal" name="qty" required maxLength={13} defaultValue={v.qty ?? "1"} placeholder="Contoh: 10 atau 2,5" /></div>
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-k`}>Kode KFA (opsional)</label>
          <input id={`${id}-k`} name="kfa" defaultValue={v.kfa ?? ""} maxLength={40} pattern="[0-9A-Za-z.\-]{3,40}" placeholder="Contoh: 93001234" className={FIELD_INPUT} /></div>
      </div>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`}>Dosis</label>
          <input id={`${id}-d`} name="dose" defaultValue={v.dose ?? ""} required maxLength={90} placeholder="Contoh: 1 pump" className={FIELD_INPUT} /></div>
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-f`}>Frekuensi</label>
          <input id={`${id}-f`} name="freq" defaultValue={v.freq ?? ""} required maxLength={100} placeholder="Contoh: 2 × sehari, malam hari" className={FIELD_INPUT} /></div>
      </div>
      <label htmlFor={`${id}-e`} className="inline-flex min-h-[var(--target)] cursor-pointer items-center gap-2">
        <input id={`${id}-e`} type="checkbox" name="external" value="1" defaultChecked={v.external === "1"} className="size-4 shrink-0 accent-primary" />
        Obat luar (etiket biru)
      </label>
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start max-md:w-full">Tambah ke Resep</Button>
    </form>
  );
}

function RemoveRxItem({ base, rx, item, name }: { base: Base; rx: string; item: string; name: string }) {
  const [s, act, pending] = useActionState<RxState, FormData>(removeRxItemAction, {});
  return (
    <form action={act} key={`x${s.n ?? 0}`}>
      <Hidden {...base} rx={rx} /><Key /><input type="hidden" name="item" value={item} />
      <Button type="submit" variant="plain" aria-disabled={pending} aria-label={`Hapus ${name} dari resep`}>Hapus</Button>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
    </form>
  );
}
