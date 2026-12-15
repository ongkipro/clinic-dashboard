"use client";
// Ruang Tindakan forms (UX-9; T-064). Every write form posts its rendered context (HYG-009 B2-1) and a fresh
// idempotency key (remounted after every answer: n); forms stay mounted after success so the result shows. The timer
// is computed here from the database's stage start and clock offset; reaching any length changes nothing (UX-9).
import { CircleCheck, CircleMinus, TriangleAlert } from "lucide-react";
import { useActionState, useEffect, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Outcome, Stage } from "../../../modules/treatment/treatment";
import { cancelMaterialAction, extraMaterialAction, finishAction, type RoomFormState, startAction, timerAction } from "./actions";
import { CLINICAL_CONTROL, OUTCOME_LABEL, OUTCOME_NOTE, STAGE_LABEL } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT_CLINICAL } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { formatQtyId } from "../../../modules/import/sheet";

const input = FIELD_INPUT_CLINICAL;
const hint = "m-0 text-xs text-muted-foreground";
const row = "flex min-h-[52px] min-w-0 items-center gap-3";

function Notice({ s }: { s: RoomFormState }) {
  return (
    <>
      <RefusalAlert state={s} className="grid min-w-0 gap-1 text-[var(--danger)]">
        <p className="m-0">{s.error}</p>
        {s.blockers && s.blockers.length > 0 && <ul className="m-0 grid gap-1 pl-5">{s.blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
      </RefusalAlert>
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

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
  const text = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  return <span role="timer" aria-label={`Waktu tahap ${text}${pausedAt ? ", dijeda" : ""}`} className="text-2xl font-bold leading-8 tabular-nums">{text}</span>;
}

type Person = { staff_id: string; name: string };
type Choice = { id: string; name: string };
// "Sebelum mulai" (UX-9): identity, consent and blockers (from the database), materials, performer. Mulai is the one
// prominent action, enabled only when the list is complete.
export function StartForm({ ctx, visit, item, performers, supervisors, assistants, rooms, requests, blockers, me }: {
  ctx: RenderedContext; visit: string; item: { id: string; name: string }; performers: (Person & { mode: string; credential_ok: boolean })[];
  supervisors: Person[]; assistants: Person[]; rooms: Choice[]; requests: Choice[]; blockers: string[]; me: string;
}) {
  const [s, act, pending] = useActionState<RoomFormState, FormData>(startAction, {});
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and a refusal now keeps it mounted;
  // React keeps defaultChecked in step with the state, so that reset restores the choice instead of the mount-time one.
  const [identity, setIdentity] = useState(false);
  const [performer, setPerformer] = useState(performers.some((p) => p.staff_id === me) ? me : "");
  const id = useId();
  const chosen = performers.find((p) => p.staff_id === performer);
  const ready = identity && !!chosen && blockers.length === 0;
  return (
    <form action={act} key={`s${s.n ?? 0}`} aria-label={`Sebelum mulai ${item.name}`} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="item" value={item.id} />
      <ul aria-label="Sebelum mulai" className="m-0 grid min-w-0 list-none gap-0 p-0">
        <li className={row}>
          {/* The label wraps the checkbox and fills the 52 px row, so the whole row is the hit area (DEC-168). */}
          <label className={`${row} flex-1 [overflow-wrap:anywhere]`}>
            <input type="checkbox" name="identity" defaultChecked={identity} onChange={(e) => setIdentity(e.target.checked)} className="size-5 shrink-0 accent-primary" />
            <span className="min-w-0">Identitas pasien sudah dicocokkan (nama dan tanggal lahir)</span>
          </label>
        </li>
        {/* Status rows: icon + word in the status colour (UI-3); the checkbox above is the only control. */}
        <li className={row}>
          {blockers.length === 0
            ? <CircleCheck aria-hidden className="size-5 shrink-0 text-[var(--success)]" />
            : <TriangleAlert aria-hidden className="size-5 shrink-0 text-[var(--danger)]" />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{blockers.length === 0 ? "Siap: persetujuan tindakan, pemeriksaan, dan pembayaran" : "Belum siap — lihat kendala di atas"}</span>
        </li>
        <li className={row}>
          {requests.length > 0
            ? <CircleCheck aria-hidden className="size-5 shrink-0 text-[var(--success)]" />
            : <CircleMinus aria-hidden className="size-5 shrink-0 text-[var(--label-2)]" />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{requests.length > 0 ? "Bahan sudah dikeluarkan apoteker" : "Tidak perlu bahan dari apotek (bila perlu, minta lewat Bahan Tambahan setelah mulai)"}</span>
        </li>
      </ul>
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-p`} className="font-semibold">Pelaksana</label>
        <FormCombobox id={`${id}-p`} name="performer" value={performer} onChange={(e) => setPerformer(e.target.value)} required clinical searchPlaceholder="Cari pelaksana…">
          <option value="" disabled>Pilih pelaksana</option>
          {performers.map((p) => <option key={p.staff_id} value={p.staff_id}>{`${p.name}${p.mode === "supervised" ? " (perlu supervisi dokter)" : ""}${p.credential_ok ? "" : " — STR/SIP belum berlaku"}`}</option>)}
        </FormCombobox>
        {performers.length === 0 && <p className={hint}>Belum ada staf yang berwenang untuk tindakan ini di cabang ini.</p>}
      </div>
      {chosen?.mode === "supervised" && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-sv`} className="font-semibold">Dokter supervisi</label>
          <FormCombobox id={`${id}-sv`} name="supervisor" required defaultValue="" clinical searchPlaceholder="Cari dokter supervisi…">
            <option value="" disabled>Pilih dokter</option>
            {supervisors.filter((x) => x.staff_id !== performer).map((x) => <option key={x.staff_id} value={x.staff_id}>{x.name}</option>)}
          </FormCombobox>
        </div>
      )}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 min-[700px]:grid-cols-2 items-start">
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-a`} className="font-semibold">Asisten (opsional)</label>
          <FormCombobox id={`${id}-a`} name="assistant" defaultValue="" clinical searchPlaceholder="Cari asisten…">
            <option value="">Tanpa asisten</option>
            {assistants.filter((x) => x.staff_id !== performer).map((x) => <option key={x.staff_id} value={x.staff_id}>{x.name}</option>)}
          </FormCombobox>
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`} className="font-semibold">Ruang</label>
          <FormSelect id={`${id}-r`} name="room" defaultValue="" clinical>
            <option value="">{requests.length > 0 ? "Ikuti depot bahan" : "Belum ditentukan"}</option>
            {rooms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        </div>
      </div>
      {requests.length > 0 && <input type="hidden" name="request" value={requests[0].id} />}
      <Notice s={s} />
      <Button type="submit" size="lg" aria-disabled={pending || !ready} className={CLINICAL_CONTROL}>{pending ? "Memulai…" : "Mulai"}</Button>
      {!ready && <p className={hint}>Mulai aktif setelah identitas dicocokkan, semua butir siap, dan pelaksana dipilih.</p>}
    </form>
  );
}

// The stage stepper and Jeda / Lanjut: plain buttons (the view's one prominent action is Selesai Tindakan). The next
// stage travels as the submit button's value.
export function TimerControls({ ctx, execution, stage, paused, stages }: { ctx: RenderedContext; execution: string; stage: Stage; paused: boolean; stages: readonly Stage[] }) {
  const [s, act, pending] = useActionState<RoomFormState, FormData>(timerAction, {});
  const nextStage = stages[stages.indexOf(stage) + 1];
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Tahap dan jeda" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="execution" value={execution} />
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {!paused && nextStage && (
          <Button type="submit" name="next" value={`stage:${nextStage}`} variant="secondary" aria-disabled={pending} className={CLINICAL_CONTROL}>{`Lanjut ke ${STAGE_LABEL[nextStage]}`}</Button>
        )}
        {paused
          ? <Button type="submit" name="next" value="resume" variant="secondary" aria-disabled={pending} className={CLINICAL_CONTROL}>Lanjutkan</Button>
          : <Button type="submit" name="next" value="pause" variant="plain" aria-disabled={pending} className={CLINICAL_CONTROL}>Jeda</Button>}
      </div>
    </form>
  );
}

type Line = { request: string; item: string; name: string; unit: string; issued: number; open: number };
// Selesai Tindakan (UX-9): a sheet of four large outcomes, a reason for a stop, then material deviations only.
export function FinishForm({ ctx, execution, lines }: { ctx: RenderedContext; execution: string; lines: Line[] }) {
  const [s, act, pending] = useActionState<RoomFormState, FormData>(finishAction, {});
  const [open, setOpen] = useState(false);
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and a refusal now keeps it mounted;
  // React keeps defaultChecked in step with the state, so that reset restores the choice instead of the mount-time one.
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [deviate, setDeviate] = useState(false);
  const id = useId();
  if (s.ok) return <Notice s={s} />;
  if (!open && !s.error && !pending) return <Button type="button" size="lg" onClick={() => setOpen(true)} className={CLINICAL_CONTROL}>Selesai Tindakan</Button>;
  return (
    <form action={act} key={`f${s.n ?? 0}`} aria-label="Selesai tindakan" className="grid w-full max-w-2xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="execution" value={execution} />
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold text-foreground">Hasil tindakan</legend>
        {(Object.keys(OUTCOME_LABEL) as Outcome[]).map((o) => (
          <label key={o} className={`grid min-h-[64px] min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 rounded-lg border px-4 py-2.5 transition-colors ${outcome === o ? "border-primary bg-accent/60" : "border-border bg-background hover:bg-muted/40"}`}>
            <input type="radio" name="outcome" value={o} defaultChecked={outcome === o} onChange={() => setOutcome(o)} className="row-span-2 size-5 accent-primary" />
            <span className="text-sm font-semibold text-foreground">{OUTCOME_LABEL[o]}</span>
            <span className={hint}>{OUTCOME_NOTE[o]}</span>
          </label>
        ))}
      </fieldset>
      {outcome && outcome !== "completed" && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`} className="font-semibold">Alasan penghentian</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} placeholder="Tulis alasan penghentian tindakan" className={input} />
        </div>
      )}
      {lines.length > 0 && (
        <div className="grid min-w-0 gap-2">
          <p className="m-0 font-semibold">Bahan</p>
          <p className={hint}>Bahan dianggap terpakai sesuai yang dikeluarkan. Isi hanya bila berbeda.</p>
          {!deviate && <Button type="button" variant="plain" onClick={() => setDeviate(true)} className={`${CLINICAL_CONTROL} justify-self-start`}>Ada penyimpangan bahan</Button>}
          {deviate && lines.map((l) => (
            <div key={`${l.request}:${l.item}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)_8rem] items-center gap-2">
              <label htmlFor={`${id}-${l.request}-${l.item}`} className="[overflow-wrap:anywhere]">{`${l.name} (dikeluarkan ${formatQtyId(l.issued)} ${l.unit}, sisa ${formatQtyId(l.open)})`}</label>
              <FormInput id={`${id}-${l.request}-${l.item}`} lock="none" inputMode="decimal" name={`m:${l.request}:${l.item}`} placeholder={formatQtyId(l.open)} className={input} />
            </div>
          ))}
        </div>
      )}
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" size="lg" aria-disabled={pending || !outcome} className={CLINICAL_CONTROL}>{pending ? "Menyimpan…" : "Simpan Hasil"}</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)} className={CLINICAL_CONTROL}>Batal</Button>
      </div>
    </form>
  );
}

// Bahan Tambahan (UX-9 quick action): a new material request for this item; the pharmacist issues it.
export function ExtraMaterialForm({ ctx, visit, item, depots, stock }: { ctx: RenderedContext; visit: string; item: string; depots: Choice[]; stock: { id: string; name: string; unit: string }[] }) {
  const [s, act, pending] = useActionState<RoomFormState, FormData>(extraMaterialAction, {});
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!open && !s.error && !pending) return (<><Notice s={s} /><Button type="button" variant="plain" onClick={() => setOpen(true)} className={CLINICAL_CONTROL}>Bahan Tambahan</Button></>);
  return (
    <form action={act} key={`x${s.n ?? 0}`} aria-label="Bahan tambahan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="item" value={item} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 min-[700px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem]">
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-s`}>Bahan</label>
          <FormCombobox id={`${id}-s`} name="stock" required defaultValue="" clinical searchPlaceholder="Cari bahan tindakan…">
            <option value="" disabled>Pilih bahan</option>
            {stock.map((x) => <option key={x.id} value={x.id}>{`${x.name} (${x.unit})`}</option>)}
          </FormCombobox>
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-d`}>Depot ruang</label>
          <FormSelect id={`${id}-d`} name="depot" required defaultValue={depots[0]?.id ?? ""} clinical>
            {depots.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-q`}>Jumlah</label>
          <FormInput id={`${id}-q`} lock="none" inputMode="decimal" name="qty" required placeholder="Contoh: 1 atau 0,5" className={input} />
        </div>
      </div>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="secondary" aria-disabled={pending || depots.length === 0} className={CLINICAL_CONTROL}>Kirim ke Apoteker</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)} className={CLINICAL_CONTROL}>Tutup</Button>
      </div>
      {depots.length === 0 && <p className={hint}>Belum ada depot ruang di cabang ini. Apoteker membuatnya di Stok › Depot.</p>}
    </form>
  );
}

// Permintaan bahan menunggu apoteker (HYG-AUDIT-22): an open request blocks Simpan Hasil until the pharmacist issues it
// on Siapkan, or it is cancelled here. Cancelling asks first (UI-5); nothing has moved, so nothing is reversed.
export function OpenRequestForm({ ctx, request, label }: { ctx: RenderedContext; request: string; label: string }) {
  const [s, act, pending] = useActionState<RoomFormState, FormData>(cancelMaterialAction, {});
  const [confirm, setConfirm] = useState(false);
  if (s.ok) return <Notice s={s} />;
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label={`Batalkan permintaan ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} />
      <Notice s={s} />
      {confirm ? (
        <>
          <p className="m-0 [overflow-wrap:anywhere]">{`Batalkan permintaan ${label}? Apoteker tidak akan mengeluarkannya.`}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="button" variant="plain" onClick={() => setConfirm(false)} className={CLINICAL_CONTROL}>Tidak</Button>
            <Button type="submit" variant="destructive" aria-disabled={pending} className={CLINICAL_CONTROL}>{pending ? "Membatalkan…" : "Batalkan Permintaan"}</Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="plain" onClick={() => setConfirm(true)} className={`${CLINICAL_CONTROL} justify-self-start`}>Batalkan Permintaan Bahan</Button>
      )}
    </form>
  );
}
