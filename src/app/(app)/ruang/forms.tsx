"use client";
// Ruang Tindakan forms (UX-9; T-064). Every write form posts its rendered context (HYG-009 B2-1) and a fresh
// idempotency key (remounted after every answer: n); forms stay mounted after success so the result shows. The timer
// is computed here from the database's stage start and clock offset; reaching any length changes nothing (UX-9).
import { CircleCheck, CircleMinus } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Outcome, Stage } from "../../../modules/treatment/treatment";
import { cancelMaterialAction, extraMaterialAction, finishAction, type RoomFormState, startAction, timerAction } from "./actions";
import { CLINICAL_CONTROL, clock, OUTCOME_LABEL, OUTCOME_NOTE, STAGE_LABEL } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT_CLINICAL, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { useOpenFocus } from "../../../components/ui/open-focus";
import { formatQtyId } from "../../../modules/import/sheet";
import { FormNotice } from "../../../components/ui/form-notice";
import { Key, useKey } from "../../../components/ui/form-key";
import { NoAuthenticator, TotpField } from "../pemeriksaan/forms";
import { NEEDS_PRODUCT, type NoteDetails } from "../../../modules/treatment/note-fields";
import { NoteFields } from "./note-fields";
import { useVisitStart } from "./visit-start";

const input = FIELD_INPUT_CLINICAL;
const hint = "m-0 text-xs text-muted-foreground";
// A refused start lists what blocks it (from the database) inside the refusal.
const blockerList = (s: RoomFormState) => s.blockers && s.blockers.length > 0
  ? <ul className="m-0 grid gap-1 pl-5">{s.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
  : null;

// The running stage time (mm:ss), from the stage start shifted by the server/browser clock offset; frozen while paused.
export function StageTimer({ stageStartedAt, pausedAt, serverNow }: { stageStartedAt: string; pausedAt: string | null; serverNow: string }) {
  const [offset] = useState(() => new Date(serverNow).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    if (pausedAt) return;
    const t = setInterval(() => setNow(Date.now() + offset), 1_000);
    return () => clearInterval(t);
  }, [pausedAt, offset]);
  const end = pausedAt ? new Date(pausedAt).getTime() : now;
  const s = Math.max(0, Math.floor((end - new Date(stageStartedAt).getTime()) / 1_000));
  const text = clock(s);
  return <span role="timer" aria-label={`Waktu tahap ${text}${pausedAt ? ", dijeda" : ""}`} className="text-2xl font-bold leading-8 tabular-nums">{text}</span>;
}

type Person = { staff_id: string; name: string };
type Choice = { id: string; name: string };
/** The written delegations of this treatment that are not valid now, and the supervising doctors on leave (room-notes.tsx lettersOf). */
export type Letters = { open: { staff_id: string; state: "expired" | "missing" }[]; away: string[]; hold: boolean };
// The start of one treatment that is ready: materials and who does it. Identity and room are asked once for the visit (visit-start.tsx) and posted with each start.
export function StartForm({ ctx, visit, item, performers, supervisors, assistants, requests, me, assigned, early, category, letters }: {
  category?: string | null; early?: boolean; letters?: Letters | null; ctx: RenderedContext; visit: string; item: { id: string; name: string }; performers: (Person & { mode: string; credential_ok: boolean })[];
  supervisors: Person[]; assistants: Person[]; requests: Choice[]; me: string; assigned?: { staff_id: string | null } | null;
}) {
  const [s, act] = useActionState<RoomFormState, FormData>(startAction, {});
  const { identity, room } = useVisitStart();
  const [performer, setPerformer] = useState([assigned?.staff_id, me].find((x) => performers.some((p) => p.staff_id === x)) ?? "");
  // The other choices in state too: a refusal draws a new form (key n), and an assistant dropped by it would not be noticed.
  const [supervisor, setSupervisor] = useState("");
  const [assistant, setAssistant] = useState("");
  const [why, setWhy] = useState("");
  const id = useId();
  // The performer is left out of the other two lists, so a choice that names the same person goes.
  const pickPerformer = (who: string) => {
    setPerformer(who);
    if (supervisor === who) setSupervisor("");
    if (assistant === who) setAssistant("");
  };
  const chosen = performers.find((p) => p.staff_id === performer);
  const letter = letters?.open.find((x) => x.staff_id === performer);
  const away = letters && chosen?.mode === "supervised" ? letters.away : [];
  const ready = identity && !!chosen;
  return (
    <form action={act} key={`s${s.n ?? 0}`} aria-label={`Mulai ${item.name}`} className="@container grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="item" value={item.id} />
      <input type="hidden" name="identity" value={identity ? "on" : ""} /><input type="hidden" name="room" value={room} />
      <p className="m-0 flex min-w-0 items-center gap-3 text-sm">
        {requests.length > 0
          ? <CircleCheck aria-hidden className="size-5 shrink-0 text-[var(--success)]" />
          : <CircleMinus aria-hidden className="size-5 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 [overflow-wrap:anywhere]">{requests.length > 0 ? "Bahan sudah dikeluarkan apoteker" : NEEDS_PRODUCT.includes(category ?? "") ? "Belum ada produk yang dikeluarkan untuk tindakan ini. Minta lewat Bahan Tambahan setelah mulai" : "Tidak perlu bahan dari apotek (bila perlu, minta lewat Bahan Tambahan setelah mulai)"}</span>
      </p>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-3 @min-[40rem]:grid-cols-2">
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-p`} className={FIELD_LABEL}>Pelaksana</label>
          <FormCombobox id={`${id}-p`} name="performer" value={performer} onChange={(e) => pickPerformer(e.target.value)} required clinical searchPlaceholder="Cari pelaksana…">
            <option value="" disabled>Pilih pelaksana</option>
            {performers.map((p) => <option key={p.staff_id} value={p.staff_id}>{`${p.name}${p.mode === "supervised" ? " (perlu supervisi dokter)" : ""}${p.credential_ok ? "" : " (izin belum berlaku)"}`}</option>)}
          </FormCombobox>
          {performers.length === 0 && <p className={hint}>Belum ada staf yang berwenang untuk tindakan ini di cabang ini. Minta Penanggung Jawab Klinik memeriksa Staf & Delegasi pada layanan ini.</p>}
          {letter && letters && (
            <p role="status" className="m-0 text-sm text-warning [overflow-wrap:anywhere]">
              {`Surat pelimpahan ${chosen?.name ?? "staf ini"} ${letter.state === "expired" ? "sudah tidak berlaku" : "belum dicatat"}. ${letters.hold ? "Tindakan menunggu sampai dokter mencatat suratnya, atau dikerjakan dokter sendiri." : "Tindakan tetap bisa dimulai. Minta dokter mencatat suratnya."}`}
              {ctx.r === "doctor" && <>{" "}<Link href="/pelimpahan" className="font-medium text-primary">Buka Pelimpahan Tindakan</Link></>}
            </p>
          )}
        </div>
        {chosen?.mode === "supervised" && (
          <div className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-sv`} className={FIELD_LABEL}>Dokter supervisi</label>
            <FormCombobox id={`${id}-sv`} name="supervisor" required value={supervisor} onChange={(e) => setSupervisor(e.target.value)} clinical searchPlaceholder="Cari dokter supervisi…">
              <option value="" disabled>Pilih dokter</option>
              {supervisors.filter((x) => x.staff_id !== performer).map((x) => <option key={x.staff_id} value={x.staff_id}>{x.name}</option>)}
            </FormCombobox>
            {away.length > 0 && <p className={hint}>{`Tidak masuk hari ini: ${away.join(", ")}.`}</p>}
          </div>
        )}
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-a`} className={FIELD_LABEL}>Asisten (opsional)</label>
          <FormCombobox id={`${id}-a`} name="assistant" value={assistant} onChange={(e) => setAssistant(e.target.value)} clinical searchPlaceholder="Cari asisten…">
            <option value="">Tanpa asisten</option>
            {assistants.filter((x) => x.staff_id !== performer).map((x) => <option key={x.staff_id} value={x.staff_id}>{x.name}</option>)}
          </FormCombobox>
        </div>
      </div>
      {requests.length > 0 && <input type="hidden" name="request" value={requests[0].id} />}
      {early && (
        <div className="grid min-w-0 content-start gap-1">
          <input type="hidden" name="early" value="1" />
          <label htmlFor={`${id}-y`} className={FIELD_LABEL}>Alasan lebih awal dari jarak yang disarankan</label>
          <textarea id={`${id}-y`} name="early_reason" required minLength={3} maxLength={500} rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Contoh: Area berbeda, sudah diperiksa dokter" className={FIELD_TEXTAREA} />
          <div className="flex min-w-0 flex-wrap gap-2">{["Touch-up saat kontrol", "Area berbeda"].map((x) => <Button key={x} type="button" variant="outline" className={CLINICAL_CONTROL} onClick={() => setWhy(x)}>{x}</Button>)}</div>
        </div>
      )}
      <FormNotice answer={s}>{blockerList(s)}</FormNotice>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
        {!ready && <p className={`${hint} flex-[1_1_16rem]`}>{!identity ? "Cocokkan identitas pasien di atas, lalu Mulai." : "Pilih pelaksana, lalu Mulai."}</p>}
        <SubmitButton size="lg" aria-disabled={!ready} aria-label={`Mulai ${item.name}`} className={`${CLINICAL_CONTROL} md:w-auto md:min-w-48`} pendingLabel="Memulai…">Mulai</SubmitButton>
      </div>
    </form>
  );
}

// The next stage, or Lanjutkan while it is paused, is the strong button: the next step. Only at the last stage that is Selesai Tindakan (FinishForm `last`), which may be
// pressed at every stage. The next stage travels as the submit button's value. While the form of Selesai Tindakan is open its own button is the strong one: this one looks
// like Jeda then (STEP; the card is `group/care`, the open form `data-finish`).
const STEP = "group-has-[[data-finish]]/care:not-aria-busy:border-border group-has-[[data-finish]]/care:not-aria-busy:bg-background group-has-[[data-finish]]/care:not-aria-busy:text-foreground group-has-[[data-finish]]/care:not-aria-busy:shadow-xs group-has-[[data-finish]]/care:hover:bg-accent group-has-[[data-finish]]/care:active:bg-pressed";
export function TimerControls({ ctx, execution, stage, paused, stages }: { ctx: RenderedContext; execution: string; stage: Stage; paused: boolean; stages: readonly Stage[] }) {
  const [s, act] = useActionState<RoomFormState, FormData>(timerAction, {});
  const nextStage = stages[stages.indexOf(stage) + 1];
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Tahap dan jeda" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="execution" value={execution} />
      <FormNotice answer={s}>{blockerList(s)}</FormNotice>
      <div className="flex min-w-0 flex-wrap gap-2">
        {!paused && nextStage && (
          <SubmitButton name="next" value={`stage:${nextStage}`} className={`${CLINICAL_CONTROL} ${STEP}`}>{`Lanjut ke ${STAGE_LABEL[nextStage]}`}</SubmitButton>
        )}
        {paused
          ? <SubmitButton name="next" value="resume" className={`${CLINICAL_CONTROL} ${STEP}`}>Lanjutkan</SubmitButton>
          : <SubmitButton name="next" value="pause" variant="outline" className={CLINICAL_CONTROL}>Jeda</SubmitButton>}
      </div>
    </form>
  );
}

type Line = { request: string; item: string; name: string; unit: string; issued: number; open: number; batches: string; parts?: { id: string; no: string; free: number }[] };
// Selesai Tindakan (UX-9): a sheet of four large outcomes, a reason for a stop, then material deviations only.
// The note goes with it (GAPS N04): `signer`, the person who gave the care, may sign it at once with the authenticator code.
export function FinishForm({ ctx, execution, lines, signer, points, factor = true, category, last = true, waits = false }: { /** a material of this treatment is not issued yet: the database refuses every outcome until then */ waits?: boolean; /** nothing comes before the end any more: it is the next step */ last?: boolean; category?: string | null; factor?: boolean; points?: number; ctx: RenderedContext; execution: string; lines: Line[]; signer: boolean }) {
  const [s, act, pending] = useActionState<RoomFormState, FormData>(finishAction, {});
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState<RoomFormState | null>(null); // the refusal on screen when Batal was pressed: that one no longer holds the form open
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and a refusal now keeps it mounted;
  // React keeps defaultChecked in step with the state, so that reset restores the choice instead of the mount-time one.
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [deviate, setDeviate] = useState(false);
  // In state too: a quantity emptied by that reset would be sent as "used as issued" on the next press.
  const [reason, setReason] = useState("");
  const [used, setUsed] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [details, setDetails] = useState<NoteDetails>({});
  const { form: formRef, opener: openerRef } = useOpenFocus(open);
  const id = useId();
  const key = useKey(s.n ?? 0); // here and not in the form: Batal after an unclear answer keeps the key of what may have been stored
  if (s.ok) return <FormNotice answer={s} />;
  if (!open && (!s.error || s === closed) && !pending) return <div className="grid min-w-0 border-t border-border pt-4 md:justify-end"><Button ref={openerRef} type="button" size="lg" variant={last ? "default" : "outline"} onClick={() => setOpen(true)} className={`${CLINICAL_CONTROL} md:w-auto md:min-w-48`}>Selesai Tindakan</Button></div>;
  return (
    <form ref={formRef} action={act} key={`f${s.n ?? 0}`} aria-label="Selesai tindakan" data-finish="" className="@container grid min-w-0 gap-4 border-t border-border pt-4">
      <ContextFields ctx={ctx} /><Key value={key} /><input type="hidden" name="execution" value={execution} />{points && <input type="hidden" name="points" value={points} />}
      {/* What came of it at the left, what was used and written at the right, where the card has room for both. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-4 @min-[52rem]:grid-cols-2">
      <div className="grid min-w-0 gap-3">
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold text-foreground">Hasil tindakan</legend>
        {(Object.keys(OUTCOME_LABEL) as Outcome[]).map((o) => (
          <label key={o} className={`grid min-h-[64px] min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 rounded-lg border px-4 py-2.5 transition-colors ${outcome === o ? "border-primary bg-tint-select" : "border-border bg-background hover:bg-accent"}`}>
            <input type="radio" name="outcome" value={o} defaultChecked={outcome === o} onChange={() => setOutcome(o)} className="row-span-2 size-5 accent-primary" />
            <span className="text-sm font-semibold text-foreground">{OUTCOME_LABEL[o]}</span>
            <span className={hint}>{OUTCOME_NOTE[o]}</span>
          </label>
        ))}
      </fieldset>
      {outcome && outcome !== "completed" && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Alasan penghentian</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tulis alasan penghentian tindakan" className={input} />
        </div>
      )}
      </div>
      <div className="grid min-w-0 gap-4">
      {lines.length > 0 && (
        <div className="grid min-w-0 gap-2">
          <p className="m-0 text-sm font-medium">Bahan</p>
          <p className={hint}>Bahan dianggap terpakai sesuai yang dikeluarkan. Isi hanya bila berbeda.</p>
          {!deviate && <ul aria-label="Bahan yang dikeluarkan" className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm [overflow-wrap:anywhere]">{lines.map((l) => <li key={`${l.request}:${l.item}`}>{`${l.name}, ${formatQtyId(l.issued)} ${l.unit}`}{l.batches && <span className="text-muted-foreground">{` · ${l.batches}`}</span>}</li>)}</ul>}
          {!deviate && <Button type="button" variant="ghost" onClick={() => setDeviate(true)} className={`${CLINICAL_CONTROL} justify-self-start`}>Ada penyimpangan bahan</Button>}
          {deviate && lines.map((l) => (l.parts?.length ?? 0) > 1 ? (
            // Issued from more than one batch: how much of each, so a recall finds this patient under the right one. Filled in with what is still open.
            <fieldset key={`${l.request}:${l.item}`} className="m-0 grid min-w-0 gap-2 border-0 p-0">
              <legend className="mb-1 [overflow-wrap:anywhere]">{`${l.name} (dikeluarkan ${formatQtyId(l.issued)} ${l.unit}), terpakai per batch`}</legend>
              {l.parts!.map((b) => {
                const k = `${l.request}:${l.item}:${b.id}`;
                return (
                  <div key={b.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_8rem] items-center gap-2 pl-4">
                    <label htmlFor={`${id}-${k}`} className="[overflow-wrap:anywhere]">{`Batch ${b.no}, sisa ${formatQtyId(b.free)} ${l.unit}`}</label>
                    <FormInput id={`${id}-${k}`} lock="none" inputMode="decimal" name={`m:${k}`} value={used[k] ?? formatQtyId(b.free)} onChange={(e) => setUsed({ ...used, [k]: e.target.value })} className={input} />
                  </div>
                );
              })}
              <p className={hint}>Tulis 0 untuk batch yang tidak dipakai.</p>
            </fieldset>
          ) : (
            <div key={`${l.request}:${l.item}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)_8rem] items-center gap-2">
              <label htmlFor={`${id}-${l.request}-${l.item}`} className="[overflow-wrap:anywhere]">{`${l.name} (dikeluarkan ${formatQtyId(l.issued)} ${l.unit}, sisa ${formatQtyId(l.open)})`}{l.batches && <span className={`${hint} block`}>{l.batches}</span>}</label>
              <FormInput id={`${id}-${l.request}-${l.item}`} lock="none" inputMode="decimal" name={`m:${l.request}:${l.item}`} value={used[`${l.request}:${l.item}`] ?? ""} onChange={(e) => setUsed({ ...used, [`${l.request}:${l.item}`]: e.target.value })} placeholder={formatQtyId(l.open)} className={input} />
            </div>
          ))}
        </div>
      )}
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-n`} className={FIELD_LABEL}>Catatan tindakan</label>
        <textarea id={`${id}-n`} name="note" rows={4} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby={`${id}-nh`} placeholder="Contoh: Pipi kanan dan kiri, dua lapis, kemerahan ringan" className={FIELD_TEXTAREA} />
        <p id={`${id}-nh`} className={hint}>{signer ? "Area, cara pengerjaan, dan reaksi pasien. Boleh ditulis sesudahnya." : "Area, cara pengerjaan, dan reaksi pasien. Pelaksana tindakan yang menandatanganinya."}</p>
      </div>
      <NoteFields category={category} value={details} onChange={setDetails} signing={false} missing={NEEDS_PRODUCT.includes(category ?? "") && lines.length === 0 && (outcome === "completed" || outcome === "patient_stop")} />
      {signer && !factor && <NoAuthenticator later />}
      {signer && factor && <TotpField id={id} hint="Isi kode untuk langsung menandatangani catatan. Bila kosong, catatan disimpan dan ditandatangani nanti." />}
      </div>
      </div>
      <FormNotice answer={s}>{blockerList(s)}</FormNotice>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
        {waits && <p id={`${id}-w`} className={`${hint} flex-[1_1_16rem]`}>Menunggu bahan dari apoteker. Isian ini boleh ditulis dulu.</p>}
        <Button type="button" variant="ghost" onClick={() => { setOpen(false); setClosed(s); }} className={CLINICAL_CONTROL}>Batal</Button>
        <SubmitButton size="lg" aria-disabled={waits} aria-describedby={waits ? `${id}-w` : undefined} className={`${CLINICAL_CONTROL} md:w-auto md:min-w-48`}>Simpan Hasil</SubmitButton>
      </div>
    </form>
  );
}

// The fields of Bahan Tambahan: a refusal keeps them, a sent request clears them (key `saved`).
function ExtraMaterialFields({ depots, stock, room }: { depots: Choice[]; stock: { id: string; name: string; unit: string }[]; room: RoomGoods }) {
  const [v, setV] = useState({ stock: "", depot: depots[0]?.id ?? "", qty: "" });
  const id = useId();
  const here = room[v.depot]?.[v.stock] ?? 0; // GF-2: ordinary goods that already lie in this room need no pharmacist
  return (
    <div className="@container grid min-w-0 gap-2"><div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 @min-[40em]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem]">
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-s`} className={FIELD_LABEL}>Bahan</label>
        <FormCombobox id={`${id}-s`} name="stock" required value={v.stock} onChange={(e) => setV({ ...v, stock: e.target.value })} clinical searchPlaceholder="Cari bahan tindakan…">
          <option value="" disabled>Pilih bahan</option>
          {stock.map((x) => <option key={x.id} value={x.id}>{`${x.name} (${x.unit})`}</option>)}
        </FormCombobox>
      </div>
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-d`} className={FIELD_LABEL}>Depot ruang</label>
        <FormSelect id={`${id}-d`} name="depot" required value={v.depot} onValueChange={(depot) => setV({ ...v, depot })} clinical>
          {depots.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </FormSelect>
      </div>
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-q`} className={FIELD_LABEL}>Jumlah</label>
        <FormInput id={`${id}-q`} lock="none" inputMode="decimal" name="qty" required value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} placeholder="Contoh: 0,5" className={input} />
      </div>
    </div>
      {here > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SubmitButton name="how" value="room" className={`${CLINICAL_CONTROL} md:w-auto`} pendingLabel="Mencatat…">Catat Dipakai dari Ruang</SubmitButton>
          <p className={hint}>{`Di ruang ada ${formatQtyId(here)} ${stock.find((x) => x.id === v.stock)?.unit ?? ""}. Langsung tercatat dipakai, tanpa menunggu apoteker.`}</p>
        </div>
      )}
    </div>
  );
}

/** What of the ordinary goods is free in each room depot: depot, item, quantity (GF-2). */
export type RoomGoods = Record<string, Record<string, number>>;
// Bahan Tambahan (UX-9 quick action): a new material request for this item; the pharmacist issues it.
export function ExtraMaterialForm({ ctx, visit, item, depots, stock, room = {} }: { ctx: RenderedContext; visit: string; item: string; depots: Choice[]; stock: { id: string; name: string; unit: string }[]; room?: RoomGoods }) {
  const [s, act, pending] = useActionState<RoomFormState, FormData>(extraMaterialAction, {});
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState<RoomFormState | null>(null); // as in FinishForm: Tutup also closes a refused form
  const [sent, setSent] = useState(0); // a sent request closes the form, so what waits for the pharmacist is what is left
  if (s.ok && (s.saved ?? 0) !== sent) { setSent(s.saved ?? 0); setOpen(false); }
  const { form: formRef, opener: openerRef } = useOpenFocus(open);
  if (!open && (!s.error || s === closed) && !pending) return (<>{s.ok && <FormNotice answer={s} />}<Button ref={openerRef} type="button" variant="outline" onClick={() => setOpen(true)} className={CLINICAL_CONTROL}>Bahan Tambahan</Button></>);
  return (
    <form ref={formRef} action={act} aria-label="Bahan tambahan" className="grid min-w-0 basis-full gap-2">
      <ContextFields ctx={ctx} /><Key key={`x${s.n ?? 0}`} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="item" value={item} />
      <ExtraMaterialFields key={`f${s.saved ?? 0}`} depots={depots} stock={stock} room={room} />
      <FormNotice answer={s}>{blockerList(s)}</FormNotice>
      <div className="flex min-w-0 flex-wrap gap-2">
        <SubmitButton variant="outline" aria-disabled={depots.length === 0} className={CLINICAL_CONTROL} pendingLabel="Mengirim…">Kirim ke Apoteker</SubmitButton>
        <Button type="button" variant="ghost" onClick={() => { setOpen(false); setClosed(s); }} className={CLINICAL_CONTROL}>Tutup</Button>
      </div>
      {depots.length === 0 && <p className={hint}>Belum ada depot ruang di cabang ini. Apoteker membuatnya di Stok › Depot.</p>}
    </form>
  );
}

// Permintaan bahan menunggu apoteker (HYG-AUDIT-22): an open request blocks Simpan Hasil until the pharmacist issues it
// on Siapkan, or it is cancelled here. Cancelling asks first (UI-5); nothing has moved, so nothing is reversed.
export function OpenRequestForm({ ctx, request, label }: { ctx: RenderedContext; request: string; label: string }) {
  const [s, act] = useActionState<RoomFormState, FormData>(cancelMaterialAction, {});
  const [confirm, setConfirm] = useState(false);
  const { form: formRef, opener: openerRef } = useOpenFocus(confirm);
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <form ref={formRef} action={act} key={`c${s.n ?? 0}`} aria-label={`Batalkan permintaan ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} />
      <FormNotice answer={s}>{blockerList(s)}</FormNotice>
      {confirm ? (
        <>
          <p className="m-0 [overflow-wrap:anywhere]">{`Batalkan permintaan ${label}? Apoteker tidak akan mengeluarkannya.`}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => setConfirm(false)} className={CLINICAL_CONTROL}>Tidak</Button>
            <SubmitButton variant="destructive" className={CLINICAL_CONTROL} pendingLabel="Membatalkan…">Batalkan Permintaan</SubmitButton>
          </div>
        </>
      ) : (
        <Button ref={openerRef} type="button" variant="outline" onClick={() => setConfirm(true)} className={`${CLINICAL_CONTROL} justify-self-start`}>Batalkan Permintaan Bahan</Button>
      )}
    </form>
  );
}
