"use client";
// Resep on the exam sheet (D-06, UX-8 ▸ Resep, 19:91, PR-18; HYG-AUDIT-8). The examining doctor drafts a prescription
// of catalogue products (quantity, dose and frequency as the signa, optional KFA code, applied or swallowed), removes a line,
// and signs it with the same TOTP step-up form as the examination (StepUpSign, D-01). A signed prescription is shown
// locked with its validity and each line's dispensing state. Every form posts its rendered context and an idempotency
// key; the key survives an unknown outcome (the action keeps n) and is rotated after a known answer.
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button, buttonVariants } from "../../../components/ui/button";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { StatusBadge } from "../../../components/ui/status-badge";
import { dayAt, momentAt } from "../branch-time";
import type { RenderedContext } from "../../../modules/org/context/context";
import { addRxItemAction, createRxAction, removeRxItemAction, type RxState, rxUseAction, rxWeightAction, signRxAction } from "./actions";
import type { RxUses } from "../../../modules/pharmacy/pharmacy";
import type { SentBack } from "../../../modules/pharmacy/pickups";
import type { CatalogOption, SheetRx } from "./data";
import { StepUpSign } from "./forms";
import { allergiesInName } from "./labels";
import { ReleaseForm } from "../apotek/release-forms";
import { FormNotice } from "../../../components/ui/form-notice";
import { Key } from "../../../components/ui/form-key";
import type { RxPresets } from "../../../modules/pharmacy/presets";
import { FillDraft, PresetList, SavePreset } from "./presets";

const hintCls = "m-0 text-xs text-muted-foreground";
const muted = "m-0 text-sm text-muted-foreground";
const card = "grid min-w-0 gap-3 rounded-md border border-border p-[16px]";
const badge = "max-w-full items-start justify-self-start whitespace-normal text-left [overflow-wrap:anywhere]";
const qty = (n: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 }).format(Number(n));
const USES = [{ value: "luar", label: "Dioles" }, { value: "minum", label: "Diminum" }];
const SAID = { allergy: "alergi baru atau reaksi kulit", pregnancy: "hamil, menyusui, atau merencanakan hamil", side_effects: "keluhan atau efek samping dari obat ini" } as const;
const sentBackText = (x: SentBack, tz: string) => `Dikembalikan apoteker ${dayAt(x.at, tz)}, obat berikutnya belum diberikan. Pasien menyebut: ${(Object.keys(SAID) as (keyof typeof SAID)[]).filter((k) => x.changed[k]).map((k) => SAID[k]).join("; ")}.`;
const DISPENSING: Record<string, string> = { queued: "menunggu disiapkan", prepared: "disiapkan", handed: "diserahkan", cancelled: "dibatalkan" };

type Base = { ctx: RenderedContext; visit: string; tz: string };
function Hidden({ ctx, visit, rx }: Pick<Base, "ctx" | "visit"> & { rx?: string }) {
  return (<><ContextFields ctx={ctx} /><input type="hidden" name="visit" value={visit} />{rx && <input type="hidden" name="rx" value={rx} />}</>);
}

export function ResepPanel({ ctx, visit, tz, prescriptions, catalog, planVersions, canWrite, allergies, presets, uses }: Base & {
  prescriptions: SheetRx[]; catalog: CatalogOption[]; planVersions: string[]; canWrite: boolean; allergies: string[]; /** Paket Resep and the last prescription; null: not the examining doctor, or not readable */ presets?: RxPresets | null; /** cosmetics, and the last answer per product (0557); null: not readable, then every product is asked */ uses?: RxUses | null;
}) {
  // Products only (prescription_item_add takes an active product version); the plan's products first (19:91 "dari rencana").
  const products = catalog.filter((c) => c.kind === "product" && !c.off)
    .map((c) => ({ ...c, planned: planVersions.includes(c.versionId) }))
    .sort((a, b) => Number(b.planned) - Number(a.planned));
  const ownDraft = prescriptions.some((r) => r.mine && r.state === "draft");
  return (
    <div className="grid min-w-0 gap-3">
      {prescriptions.length === 0 && <p className={muted}>Belum ada resep untuk kunjungan ini.</p>}
      {prescriptions.map((r) => <RxCard key={r.id} base={{ ctx, visit, tz }} rx={r} products={products} allergies={allergies} editable={canWrite && r.mine && r.state === "draft"} presets={presets ?? null} uses={uses ?? {}} />)}
      {canWrite && !ownDraft && <NewRx ctx={ctx} visit={visit} />}
      {presets && <PresetList ctx={ctx} p={presets} />}
    </div>
  );
}

function NewRx({ ctx, visit }: Pick<Base, "ctx" | "visit">) {
  const [s, act] = useActionState<RxState, FormData>(createRxAction, {});
  const id = useId();
  return (
    <form action={act} key={`n${s.n ?? 0}`} aria-label="Buat resep" className="grid min-w-0 gap-2">
      <Hidden ctx={ctx} visit={visit} /><Key />
      <label htmlFor={`${id}-a`} className="inline-flex min-h-[var(--target)] cursor-pointer items-center gap-2">
        <input id={`${id}-a`} type="checkbox" name="acute" value="1" defaultChecked={s.values?.acute === "1"} className="size-4 shrink-0 accent-primary" />
        Resep akut (masa berlaku lebih pendek)
      </label>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-start max-md:w-full" pendingLabel="Membuat…">Buat Resep</SubmitButton>
    </form>
  );
}

function RxCard({ base, rx, products, allergies, editable, presets, uses }: {
  base: Base; rx: SheetRx; products: (CatalogOption & { planned: boolean })[]; allergies: string[]; editable: boolean; presets: RxPresets | null; uses: RxUses;
}) {
  const signed = rx.state === "signed";
  const open = rx.items.filter((i) => i.use_open).map((i) => i.item.name); // 0557: nothing is signed before these are answered
  const label = signed
    ? `Ditandatangani · ${momentAt(rx.signed_at!, base.tz)}${rx.valid_until ? ` · berlaku sampai ${dayAt(rx.valid_until, base.tz)}` : ""}`
    : rx.mine ? "Draf resep" : `Draf resep · ${rx.prescriber}`;
  return (
    <section aria-label={signed ? `Resep ditandatangani ${momentAt(rx.signed_at!, base.tz)}` : "Draf resep"} className={card}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <StatusBadge tone={signed ? "locked" : "draft"} className={badge}>{label}</StatusBadge>
        {rx.is_acute && <StatusBadge tone="warning">Akut</StatusBadge>}
      </div>
      <p className={hintCls}>{`Dokter penulis resep: ${rx.prescriber}`}</p>
      {rx.items.length === 0 ? <p className={muted}>Belum ada obat.</p> : (
        <ul className="m-0 grid min-w-0 list-none gap-1 p-0" aria-label="Obat dalam resep">
          {rx.items.map((i) => { const hit = allergiesInName(allergies, i.item.name); return (
            <li key={i.id} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-1 first:border-t-0">
              <span className="grid min-w-0 grow basis-[14rem] gap-0.5">
                <span className="font-medium [overflow-wrap:anywhere]">{`${i.item.name} · ${qty(i.quantity)} ${i.item.unit}`}</span>
                <span className="text-sm [overflow-wrap:anywhere]">{i.signa}</span>
                {(i.kfa_code || i.external_use || editable || i.supply_days || i.repeats > 0) && <span className={hintCls}>{[i.kfa_code ? `KFA ${i.kfa_code}` : "", i.external_use ? "Obat luar" : editable && !i.use_open ? "Diminum" : "", i.supply_days ? `Cukup ${i.supply_days} hari` : "", i.repeats > 0 ? `Boleh ditebus ulang ${i.repeats} kali` : ""].filter(Boolean).join(" · ")}</span>}
                {hit.length > 0 && <StatusBadge tone="danger" className={badge}>{`Pasien alergi ${hit.join(", ")}.${editable ? " Periksa lagi sebelum menandatangani." : ""}`}</StatusBadge>}
              </span>
              {signed && i.dispensing && <StatusBadge tone="neutral">{`Apotek: ${DISPENSING[i.dispensing.state] ?? i.dispensing.state}`}</StatusBadge>}
              {signed && i.dispensing && rx.stopped[i.dispensing.id] && <span className={hintCls}>{`Alasan apoteker: ${rx.stopped[i.dispensing.id]}`}</span>}
              {signed && rx.sentBack[i.id] && <span className={hintCls}>{sentBackText(rx.sentBack[i.id], base.tz)}</span>}
              {/* P03 (rulebook 26): the patient needs it now; the cashier bills it after. */}
              {signed && i.dispensing && rx.released.includes(i.dispensing.id) && i.dispensing.state !== "handed" && i.dispensing.state !== "cancelled" && <StatusBadge tone="neutral">Boleh diserahkan sebelum dibayar</StatusBadge>}
              {signed && base.ctx.r === "doctor" && !rx.released.includes(i.dispensing?.id ?? "") && (i.dispensing?.state === "queued" || i.dispensing?.state === "prepared") && <ReleaseForm ctx={base.ctx} dispensing={i.dispensing.id} name={i.item.name} cases={[]} />}
              {editable && i.use_open && <UseForm base={base} rx={rx.id} item={i.id} name={i.item.name} last={Object.hasOwn(uses, i.version ?? "") ? uses[i.version!].last : null} />}
              {editable && <RemoveRxItem base={base} rx={rx.id} item={i.id} name={i.item.name} />}
            </li>
          ); })}
        </ul>
      )}
      {signed && rx.weight_kg !== null && <p className={hintCls}>{`Berat badan ${qty(rx.weight_kg)} kg`}</p>}
      {signed && <p className={hintCls}>Resep yang sudah ditandatangani terkunci; apoteker menyiapkannya di Siapkan.</p>}
      {/* P18: no pharmacist here, or the patient rather buys it elsewhere */}
      {signed && rx.mine && base.ctx.r === "doctor" && rx.items[0]?.dispensing && <Link href={`/pemeriksaan/${base.visit}/resep/${rx.items[0].dispensing.id}`} prefetch={false} className={`${buttonVariants({ variant: "outline" })} justify-self-start no-underline`}>Cetak Resep</Link>}
      {editable && rx.items.length > 0 && <WeightForm base={base} rx={rx} />}
      {editable && presets && <FillDraft ctx={base.ctx} rx={rx.id} tz={base.tz} p={presets} />}
      {editable && <AddRxItem base={base} rx={rx.id} products={products} uses={uses} />}
      {presets && rx.mine && rx.items.length > 0 && <SavePreset ctx={base.ctx} rx={rx.id} />}
      {editable && rx.items.length > 0 && rx.valid_days && <p className={muted}>{`Setelah ditandatangani, resep berlaku ${rx.valid_days} hari.`}</p>}
      {editable && open.length > 0 && <p role="status" className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{`Sebelum menandatangani, jawab dioles atau diminum untuk ${open.join(", ")}.`}</p>}
      {editable && rx.items.length > 0 && open.length === 0 && (
        <StepUpSign action={signRxAction} label="Tanda tangani resep"
          hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir. Setelah ditandatangani, resep terkunci dan dikirim ke apotek.">
          <Hidden {...base} rx={rx.id} />
        </StepUpSign>
      )}
    </section>
  );
}

// P17: for a child and for medicine to swallow; never in the way of a cream or of signing.
function WeightForm({ base, rx }: { base: Base; rx: SheetRx }) {
  const [s, act] = useActionState<RxState, FormData>(rxWeightAction, {});
  const asked = rx.weight_kg === null && ((rx.age !== null && rx.age < 18) || rx.items.some((i) => !i.external_use && !i.use_open));
  return (
    <form action={act} key={`w${s.n ?? 0}`} aria-label="Berat badan pasien" className="grid min-w-0 gap-2 border-t border-border pt-3">
      <Hidden {...base} rx={rx.id} /><Key />
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <Field label="Berat badan (kg)" optional={!asked} className="max-w-64 flex-[1_1_12rem]">{(c) => <FormInput {...c} name="weight" lock="none" inputMode="decimal" maxLength={5} defaultValue={s.values?.weight ?? (rx.weight_kg !== null ? qty(rx.weight_kg) : rx.measured_kg !== null ? qty(rx.measured_kg) : "")} placeholder="Contoh: 52,5" />}</Field>
        <SubmitButton variant="outline">Simpan Berat</SubmitButton>
      </div>
      {asked && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{rx.age !== null && rx.age < 18 ? "Pasien di bawah 18 tahun. Isi berat badannya supaya apoteker dapat memeriksa dosisnya." : "Ada obat yang diminum. Isi berat badannya supaya apoteker dapat memeriksa dosisnya."}</p>}
      <FormNotice answer={s} />
    </form>
  );
}

// The last answer is only said, never filled in (0557).
const lastUse = (last: boolean | null | undefined) => (last === true ? "Terakhir untuk obat ini: dioles." : last === false ? "Terakhir untuk obat ini: diminum." : "");
// A line from Paket Resep or Resep Lalu: the doctor answers it again.
function UseForm({ base, rx, item, name, last }: { base: Base; rx: string; item: string; name: string; last: boolean | null }) {
  const [s, act] = useActionState<RxState, FormData>(rxUseAction, {});
  return (
    <form action={act} key={`u${s.n ?? 0}`} aria-label={`${name}: dioles atau diminum`} className="grid min-w-0 basis-full gap-1">
      <Hidden {...base} rx={rx} /><Key /><input type="hidden" name="item" value={item} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-warning">Dioles atau diminum?</span>
        <SubmitButton variant="outline" name="use" value="luar">Dioles</SubmitButton>
        <SubmitButton variant="outline" name="use" value="minum">Diminum</SubmitButton>
        {lastUse(last) && <span className={hintCls}>{lastUse(last)}</span>}
      </div>
      <FormNotice answer={s} />
    </form>
  );
}

function AddRxItem({ base, rx, products, uses }: { base: Base; rx: string; uses: RxUses; products: (CatalogOption & { planned: boolean })[] }) {
  const [s, act, pending] = useActionState<RxState, FormData>(addRxItemAction, {});
  const id = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const v = s.values ?? {}; // kept after an unknown outcome, so the retry sends the same request
  const version = picked ?? v.version ?? "";
  const use = Object.hasOwn(uses, version) ? uses[version] : null;
  return (
    <form action={act} key={`a${s.n ?? 0}`} aria-label="Tambah obat ke resep" className="grid min-w-0 gap-3 border-t border-border pt-3">
      <Hidden {...base} rx={rx} /><Key />
      <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-v`} className={FIELD_LABEL}>Obat</label>
        <FormCombobox id={`${id}-v`} name="version" required defaultValue={v.version ?? ""} onValueChange={setPicked} searchPlaceholder="Cari produk…">
          <option value="" disabled>Pilih produk dari katalog</option>
          {products.map((c) => <option key={c.versionId} value={c.versionId}>{c.planned ? `${c.name} (dari rencana)` : c.name}</option>)}
        </FormCombobox></div>
      <div className="grid min-w-0 items-start gap-2 sm:grid-cols-3">
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-q`} className={FIELD_LABEL}>Jumlah</label>
          <FormInput id={`${id}-q`} lock="none" inputMode="decimal" name="qty" required maxLength={13} defaultValue={v.qty ?? "1"} placeholder="Contoh: 10 atau 2,5" /></div>
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`} className={FIELD_LABEL}>Dosis</label>
          <input id={`${id}-d`} name="dose" defaultValue={v.dose ?? ""} required maxLength={90} placeholder="Contoh: 1 pump" className={FIELD_INPUT} /></div>
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-f`} className={FIELD_LABEL}>Frekuensi</label>
          <input id={`${id}-f`} name="freq" defaultValue={v.freq ?? ""} required maxLength={100} placeholder="Contoh: 2 × sehari, malam hari" className={FIELD_INPUT} /></div>
      </div>
      {/* P17: days per hand-over and the doctor's own number of repeats; empty is no repeat */}
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-s`} className={FIELD_LABEL}>Cukup untuk berapa hari (opsional)</label>
          <FormInput id={`${id}-s`} lock="digits" name="days" maxLength={3} defaultValue={v.days ?? ""} placeholder="Contoh: 30" /></div>
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-r`} className={FIELD_LABEL}>Boleh ditebus ulang berapa kali (opsional)</label>
          <FormInput id={`${id}-r`} lock="digits" name="repeats" maxLength={1} defaultValue={v.repeats ?? ""} placeholder="Kosong: tidak boleh diulang" aria-describedby={`${id}-rh`} />
          <p id={`${id}-rh`} className={hintCls}>Setiap ulangan dibayar dan diserahkan sendiri.</p></div>
      </div>
      {use?.cosmetic ? <p className="m-0 text-sm [overflow-wrap:anywhere]">Kosmetik, jadi selalu obat luar. Etiketnya memuat OBAT LUAR, TIDAK UNTUK DIMINUM.</p> : (
        <div className="grid min-w-0 max-w-md content-start gap-1"><span id={`${id}-e`} className={FIELD_LABEL}>Dioles atau diminum?</span>
          <FormSegmented key={version} name="use" required allowEmpty defaultValue={version === (v.version ?? "") ? v.use ?? "" : ""} options={USES} aria-labelledby={`${id}-e`} aria-describedby={`${id}-eh`} />
          <p id={`${id}-eh`} className={hintCls}>{["Pilih Dioles untuk semua yang dipakai di luar tubuh. Etiketnya memuat OBAT LUAR.", lastUse(use?.last)].filter(Boolean).join(" ")}</p></div>
      )}
      <FormNotice answer={s} />
      <Button type="submit" variant="outline" aria-disabled={pending} className="justify-self-start max-md:w-full">Tambah ke Resep</Button>
    </form>
  );
}

function RemoveRxItem({ base, rx, item, name }: { base: Base; rx: string; item: string; name: string }) {
  const [s, act, pending] = useActionState<RxState, FormData>(removeRxItemAction, {});
  return (
    <form action={act} key={`x${s.n ?? 0}`}>
      <Hidden {...base} rx={rx} /><Key /><input type="hidden" name="item" value={item} />
      <Button type="submit" variant="ghost" aria-disabled={pending} aria-label={`Hapus ${name} dari resep`}>Hapus</Button>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
    </form>
  );
}
