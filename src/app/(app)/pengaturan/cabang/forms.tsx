"use client";
// Cabang forms (UX-2, PR-2, T-036). One card and form per section with its own Simpan, as Volum's settings page: label at the left, fact or
// field at the right; Ubah puts the form in place of the facts. A room, a device and a new branch open in a sheet. Every form posts its
// rendered context (HYG-009 B2-1) and remounts its fields after each submit from the values the action
// returns (the T-035 lesson: what is shown is what is posted). Labels are <label for> so a select's
// options never join its name (the T-034 lesson).
import { Plus } from "lucide-react";
import { type RefObject, useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import type { RenderedContext } from "../../../../modules/org/context/context";
import {
  activeAction, addClosureAction, type CabangState, createBranchAction, deviceAction, hoursAction, profileAction, removeClosureAction, roomAction, servicesAction,
} from "./actions";
import { WeekFields } from "./week-fields";
import { DEVICE_LABEL, ROOM_LABEL, TZ_LABEL } from "./labels";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormDateRangePicker } from "../../../../components/ui/form-date-range";
import { FormTimePicker } from "../../../../components/ui/form-time";
import { FormInput } from "../../../../components/ui/form-input";
import { Conflicts } from "../../jadwal-staf/conflicts";
import { ConfirmSubmit } from "../../kasir/confirm";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FormNotice } from "../../../../components/ui/form-notice";
import { useAnnounce } from "../../../../components/ui/announcer";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { useTrackUnsaved } from "../../../../components/ui/unsaved";

const input = FIELD_INPUT;
const hintCls = "text-xs text-muted-foreground";

type Action = (prev: CabangState, f: FormData) => Promise<CabangState>;
type Values = Record<string, string>;
const Hidden = ({ ctx, hidden }: { ctx: RenderedContext; hidden: Values }) => (
  <>
    <ContextFields ctx={ctx} />
    {Object.entries(hidden).map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
  </>
);
const COLS = "grid min-w-0 items-start gap-3 @[34rem]:grid-cols-2";

// The facts of a section with Ubah; its form takes their place. A saved form closes and its answer stays under the new facts; a refused one
// stays open with what was typed. Batal, then Ubah, starts from the stored values. The focus goes along.
function EditSection({ title, description, action, label, ctx, hidden, read, startOpen = false, extra, children }: {
  title: string; description?: string; action: Action; label: string; ctx: RenderedContext; hidden: Values; read: React.ReactNode; startOpen?: boolean;
  extra?: (s: CabangState) => React.ReactNode; children: (v: Values) => React.ReactNode;
}) {
  const [state, act] = useActionState<CabangState, FormData>(action, {});
  const [open, setOpen] = useState(startOpen);
  const [seen, setSeen] = useState(state);
  const [told, setTold] = useState<CabangState | null>(null);
  if (seen !== state) {
    setSeen(state);
    if (state.ok) setOpen(false);
  }
  const now = told === state ? {} : state;
  const form = useRef<HTMLFormElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current !== open) (open ? form.current : button.current)?.focus({ preventScroll: open }); // a form taller than the screen would jump
    was.current = open;
  }, [open]);
  // A refusal remounts the form under the pressed button: the focus goes to the form, not to the top of the page.
  useEffect(() => {
    if (state.error) form.current?.focus({ preventScroll: true });
  }, [state]);
  if (!open) {
    return (
      <FormSection title={title} description={description}
        action={<Button ref={button} type="button" variant="outline" size="sm" aria-label={`Ubah ${label}`} onClick={() => { setTold(state); setOpen(true); }}>Ubah</Button>}>
        {read}
        {now.ok && <div className="grid min-w-0 gap-3"><FormNotice answer={now} />{extra?.(now)}</div>}
      </FormSection>
    );
  }
  return (
    // the section is no box of its own: it only keeps the place of the card when cards stand in pairs (CARD_PAIRS), so nothing moves when it opens
    <section className="contents">
    <OpenForm id={`${hidden.branch}-${label}`} formRef={form} action={act} label={label} answer={state}>
      <Hidden ctx={ctx} hidden={hidden} />
      <FormSection title={title} description={description}
        foot={
          <div className="grid min-w-0 gap-3">
            <FormNotice answer={now} />
            <FormFoot>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
              <SubmitButton>Simpan</SubmitButton>
            </FormFoot>
          </div>
        }>
        {children(now.values ?? {})}
      </FormSection>
    </OpenForm>
    </section>
  );
}

// Mounted only while its section is open, so unsaved edits are counted from the stored facts each time; the form itself remounts on every answer.
function OpenForm({ id, formRef, action, label, answer, children }: {
  id: string; formRef: RefObject<HTMLFormElement | null>; action: (f: FormData) => void; label: string; answer: CabangState; children: React.ReactNode;
}) {
  useTrackUnsaved(`cabang-${id}`, formRef, answer);
  return <form ref={formRef} tabIndex={-1} action={action} aria-label={label} className="min-w-0 outline-none" key={answer.n ?? 0}>{children}</form>;
}

// A short form in a sheet. An answer from before this opening does not return, nor what was typed with it.
function SheetForm({ action, title, note, button, buttonLabel, icon, save, ask, prominent, ctx, hidden, children }: {
  action: Action; title: string; note: string; button: string; icon?: React.ReactNode; buttonLabel?: string; save: string; prominent?: boolean; ctx: RenderedContext; hidden: Values;
  ask?: (f: FormData) => string; // what cannot be undone is asked first
  children: (v: Values, wrong: Values) => React.ReactNode;
}) {
  const [state, act, pending] = useActionState<CabangState, FormData>(action, {});
  return (
    <FormSheet label={title} note={note} button={button} buttonLabel={buttonLabel} icon={icon} prominent={prominent} answer={state}>
      {(_key, fresh) => (
        <form action={act} aria-label={title} className="@container grid min-w-0 gap-3" key={state.n ?? 0}>
          <Hidden ctx={ctx} hidden={hidden} />
          {children((fresh && state.values) || {}, (fresh && state.fields) || {})}
          {fresh && <FormNotice answer={state} />}
          {ask ? <SheetButtons><ConfirmSubmit label={save} variant="default" pending={pending} ask={ask} /></SheetButtons> : <SheetButtons save={save} />}
        </form>
      )}
    </FormSheet>
  );
}

export function NewBranchForm({ ctx }: { ctx: RenderedContext }) {
  return (
    <SheetForm action={createBranchAction} title="Tambah Cabang" note="Setelah dibuat, jam buka, ruang dan layanan bisa disalin dari cabang lain." button="Tambah Cabang" icon={<Plus />} save="Tambah Cabang" prominent ctx={ctx} hidden={{}}
      ask={(f) => `Tambah cabang ${String(f.get("name")).trim()} dengan kode ${String(f.get("code")).trim().toUpperCase()}? Kode tampil di nomor tagihan dan struk, dan tidak bisa diubah lagi setelah dipakai.`}>
      {(v, wrong) => (
        <div className={COLS}>
          <Field label="Kode" error={wrong.code} help="2 sampai 16 huruf atau angka, untuk nomor tagihan dan struk">{(c) => <FormInput {...c} required maxLength={16} lock="uppercaseCode" name="code" defaultValue={v.code ?? ""} placeholder="Contoh: JKS" />}</Field>
          <Field label="Nama cabang" error={wrong.name} help="Nama yang tampil di aplikasi dan situs">{(c) => <input {...c} required maxLength={120} className={input} name="name" defaultValue={v.name ?? ""} placeholder="Contoh: Cabang Jakarta Selatan" />}</Field>
          <Field label="Zona waktu" help="Mengikuti kota cabang">
            {(c) => (
              <FormSelect {...c} name="timezone" defaultValue={v.timezone ?? "Asia/Jakarta"}>
                {Object.entries(TZ_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
        </div>
      )}
    </SheetForm>
  );
}

export function ProfileForm({ title, description, ctx, branch, section, seen, initial, staff, read, startOpen }: {
  title: string; description?: string; ctx: RenderedContext; branch: string; section: "identitas" | "kontak" | "lokasi" | "situs" | "izin"; seen: string; initial: Values; staff?: { id: string; name: string; unfit?: boolean }[];
  read: React.ReactNode; startOpen?: boolean;
}) {
  const label = { identitas: "Identitas cabang", kontak: "Nomor WhatsApp", lokasi: "Lokasi dan peta", situs: "Tayang di situs", izin: "Data izin" }[section];
  return (
    <EditSection title={title} description={description} action={profileAction} label={label} ctx={ctx} hidden={{ branch, section, seen }} read={read} startOpen={startOpen}>
      {(v0) => {
        const v = (k: string) => (v0[k] ?? initial[k] ?? "");
        if (section === "identitas") {
          return (
            <>
              <Field label="Nama cabang">{(c) => <input {...c} className={input} name="name" defaultValue={v("name")} placeholder="Masukkan nama cabang" />}</Field>
              <Field label="Zona waktu">
                {(c) => (
                  <FormSelect {...c} name="timezone" defaultValue={v("timezone")}>
                    {Object.entries(TZ_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </FormSelect>
                )}
              </Field>
              <Field label="Alamat">{(c) => <input {...c} className={input} name="address" defaultValue={v("address")} placeholder="Masukkan alamat lengkap cabang" />}</Field>
            </>
          );
        }
        if (section === "kontak") return <Field label="Nomor WhatsApp cabang" help="Opsional, format +62…">{(c) => <FormInput {...c} lock="phone" name="whatsapp_number" defaultValue={v("whatsapp_number")} placeholder="Contoh: +6281234567890" />}</Field>;
        if (section === "lokasi") return <Field label="Tautan peta" help="Diawali https://">{(c) => <input {...c} className={input} name="map_url" defaultValue={v("map_url")} placeholder="Contoh: https://maps.google.com/..." />}</Field>;
        if (section === "situs") {
          return (
            <Field label="Masa tayang" help="Tanggal di zona waktu cabang. Tanpa tanggal akhir berarti tayang terus.">
              {(c) => <FormDateRangePicker {...c} typed openEnd fromName="publish_from" toName="publish_until" defaultFrom={v("publish_from")} defaultTo={v("publish_until")} />}
            </Field>
          );
        }
        return (
          <>
            <Field label="Nomor izin klinik">{(c) => <input {...c} className={input} name="licence_number" defaultValue={v("licence_number")} placeholder="Masukkan nomor izin klinik" />}</Field>
            <Field label="NIB" help="13 digit">{(c) => <FormInput {...c} lock="digitCode" maxLength={13} name="nib" defaultValue={v("nib")} placeholder="Contoh: 1234567890123" />}</Field>
            <Field label="Kode fasyankes">{(c) => <FormInput {...c} lock="code" name="facility_code" defaultValue={v("facility_code")} placeholder="Masukkan kode fasyankes" />}</Field>
            <Field label="ID organisasi SATUSEHAT" help="Dari SATUSEHAT Platform milik Kementerian Kesehatan, setelah klinik terdaftar di sana.">{(c) => <FormInput {...c} lock="code" name="satusehat_org_id" defaultValue={v("satusehat_org_id")} placeholder="Masukkan ID organisasi SATUSEHAT" />}</Field>
            <Field label="Penanggung jawab klinik" help={staff?.some((s) => !s.unfit) ? "Hanya staf aktif dengan peran Penanggung Jawab Klinik di cabang ini." : <>Belum ada staf dengan peran Penanggung Jawab Klinik di cabang ini. Beri peran itu dulu di <Link href="/staf">Data Staf</Link>.</>}>
              {(c) => (
                <FormCombobox {...c} name="responsible_staff_id" defaultValue={v("responsible_staff_id")} searchPlaceholder="Cari staf penanggung jawab…">
                  <option value="">Belum dipilih</option>
                  {(staff ?? []).map((s) => <option key={s.id} value={s.id}>{s.unfit ? `${s.name} (perlu diganti)` : s.name}</option>)}
                </FormCombobox>
              )}
            </Field>
          </>
        );
      }}
    </EditSection>
  );
}

export function HoursForm({ ctx, branch, initial, read }: { ctx: RenderedContext; branch: string; initial: { weekday: number; opens: string; closes: string }[]; read: React.ReactNode }) {
  return (
    <EditSection title="Jam Buka" description="Dipakai untuk jadwal dan booking online." action={hoursAction} label="Jam buka" ctx={ctx} hidden={{ branch, seen: JSON.stringify(initial) }} read={read}
      extra={(s) => <Conflicts s={{ error: s.ok, conflicts: s.conflicts }} />}>
      {(v) => (
        <>
          <p className={`m-0 ${hintCls}`}>Kosongkan untuk hari tutup. Isi Buka 2 dan Tutup 2 hanya bila cabang tutup istirahat di tengah hari.</p>
          <WeekFields typed={v} initial={initial} />
        </>
      )}
    </EditSection>
  );
}

// The answer of a success goes to the page's Announcement; a refusal stays beside its form.
function useTold(action: Action, words?: string): Action {
  const tell = useAnnounce();
  return async (prev, f) => {
    const s = await action(prev, f);
    if (s.ok) tell(words ?? s.ok);
    return s;
  };
}

export function AddClosureForm({ ctx, branch, today }: { ctx: RenderedContext; branch: string; today: string }) {
  const [state, act, pending] = useActionState<CabangState, FormData>(useTold(addClosureAction), {});
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved(`cabang-${branch}-libur`, form, state);
  return (
    <form ref={form} action={act} aria-label="Tambah libur" className="@container grid min-w-0 gap-3" key={state.n ?? 0}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="branch" value={branch} />
      <ClosureFields state={state} pending={pending} today={today} />
    </form>
  );
}

// HYG-AUDIT-117: a closure over live appointments is refused with their list; Tetap Tutup (asks first, posts tetap=1) records it anyway.
// That button stands only while the form still says what was refused, so the confirmation always matches the list above it; after an
// edit Tambah Libur asks the server again. Remounted with the form (key n), so `now` starts from each answer's values.
function ClosureFields({ state, pending, today }: { state: CabangState; pending: boolean; today: string }) {
  const v = { date: "", reason: "", from: "", until: "", ...state.values };
  const [now, setNow] = useState({ date: v.date, reason: v.reason, from: v.from, until: v.until });
  const set = (k: keyof typeof now) => (x: string) => setNow((o) => ({ ...o, [k]: x }));
  const same = now.date === v.date && now.reason === v.reason && now.from === v.from && now.until === v.until;
  return (
    <>
      <div className="grid min-w-0 items-start gap-3 @[28rem]:grid-cols-2">
        <Field label="Tanggal libur">{(c) => <FormDatePicker {...c} name="date" min={today} defaultValue={v.date} onValueChange={set("date")} />}</Field>
        <Field label="Alasan">{(c) => <input {...c} className={input} name="reason" defaultValue={v.reason} onChange={(e) => set("reason")(e.target.value)} placeholder="Contoh: Libur nasional / renovasi" />}</Field>
        <Field label="Mulai (opsional)" help="Kosongkan untuk sehari penuh">{(c) => <FormTimePicker {...c} tzLabel="Waktu cabang" name="from" placeholder="Pilih jam" defaultValue={v.from} onValueChange={set("from")} />}</Field>
        <Field label="Selesai (opsional)">{(c) => <FormTimePicker {...c} tzLabel="Waktu cabang" allowMidnightEnd name="until" placeholder="Pilih jam" defaultValue={v.until} onValueChange={set("until")} />}</Field>
      </div>
      {state.error && <FormNotice answer={state} />}
      <Conflicts s={state} />
      {state.conflicts && <input type="hidden" name="shown" value={state.conflicts.map((c) => c.id).join(",")} />}
      {state.conflicts && state.conflicts.length >= 20 && <p className={`m-0 ${hintCls}`}>Daftar ini memuat paling banyak 20 janji.</p>}
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="outline" aria-disabled={pending}><Plus />Tambah Libur</Button>
        {state.conflicts && same && (
          <ConfirmSubmit label="Tetap Tutup" pending={pending} name="tetap" value="1"
            ask={`${state.conflicts.length > 0 ? "Janji temu di atas" : "Janji temu pada waktu itu"} tidak ikut berubah dan pasien tidak diberi tahu. Pindahkan atau batalkan satu per satu di Jadwal. Tetap tambahkan libur?`} />
        )}
      </div>
    </>
  );
}

// A removed holiday leaves the list with its button, so its answer goes to the line above the list; a new one is told there too, and takes the place of the older line.
export function RemoveClosure({ ctx, branch, id, label }: { ctx: RenderedContext; branch: string; id: string; label: string }) {
  const [state, act, pending] = useActionState<CabangState, FormData>(useTold(removeClosureAction, `Libur ${label} dihapus.`), {});
  return (
    <form action={act} aria-label={`Hapus libur ${label}`} className="grid gap-1">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="branch" value={branch} />
      <input type="hidden" name="id" value={id} />
      {/* HYG-AUDIT-49 (2): asks first, naming the date; once removed, online and front-desk bookings may land on it again. */}
      <ConfirmSubmit key={state.n ?? 0} label="Hapus" ariaLabel={`Hapus libur ${label}`} variant="ghost" pending={pending}
        ask={`Hapus libur ${label}? Cabang dianggap buka lagi pada waktu itu, jadi booking bisa masuk ke tanggal tersebut.`} />
      <FormNotice answer={state} />
    </form>
  );
}

export function RoomForm({ ctx, branch, room }: { ctx: RenderedContext; branch: string; room?: { id: string; name: string; kind: string; satusehatLocationId: string | null } }) {
  return (
    <SheetForm action={roomAction} title={room ? `Ubah ${room.name}` : "Tambah ruang"} note={room ? "Perubahan langsung dipakai di jadwal." : "Ruang yang aktif dipakai saat menjadwalkan janji temu."}
      button={room ? "Ubah" : "Tambah Ruang"} icon={!room && <Plus />} buttonLabel={room && `Ubah ${room.name}`} save={room ? "Simpan Ruang" : "Tambah Ruang"} ctx={ctx} hidden={{ branch, id: room?.id ?? "" }}>
      {(v) => (
        <div className={COLS}>
          <Field label="Nama ruang">{(c) => <input {...c} className={input} name="name" defaultValue={v.name ?? room?.name ?? ""} placeholder="Contoh: Ruang Tindakan 1" />}</Field>
          <Field label="Jenis ruang">
            {(c) => (
              <FormSelect {...c} name="kind" defaultValue={v.kind ?? room?.kind ?? "treatment"}>
                {Object.entries(ROOM_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          <Field label="ID lokasi SATUSEHAT (opsional)">{(c) => <FormInput {...c} lock="code" name="satusehat" defaultValue={v.satusehat ?? room?.satusehatLocationId ?? ""} placeholder="Contoh: 7f0b2c1e" />}</Field>
        </div>
      )}
    </SheetForm>
  );
}

export function DeviceForm({ ctx, branch, device }: { ctx: RenderedContext; branch: string; device?: { id: string; type: string; label: string } }) {
  return (
    <SheetForm action={deviceAction} title={device ? `Ubah ${device.label}` : "Tambah alat"} note={device ? "Perubahan langsung dipakai di jadwal." : "Alat yang aktif dipakai saat menjadwalkan janji temu."}
      button={device ? "Ubah" : "Tambah Alat"} icon={!device && <Plus />} buttonLabel={device && `Ubah ${device.label}`} save={device ? "Simpan Alat" : "Tambah Alat"} ctx={ctx} hidden={{ branch, id: device?.id ?? "" }}>
      {(v) => (
        <div className={COLS}>
          <Field label="Nama alat">{(c) => <input {...c} className={input} name="label" defaultValue={v.label ?? device?.label ?? ""} placeholder="Contoh: Laser PicoSure #1" />}</Field>
          <Field label="Jenis alat">
            {(c) => (
              <FormSelect {...c} name="type" defaultValue={v.type ?? device?.type ?? "laser"}>
                {Object.entries(DEVICE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
        </div>
      )}
    </SheetForm>
  );
}

export function ActiveToggle({ ctx, branch, id, what, active, name }: { ctx: RenderedContext; branch: string; id: string; what: "room" | "device"; active: boolean; name: string }) {
  const [state, act, pending] = useActionState<CabangState, FormData>(activeAction, {});
  const label = active ? `Nonaktifkan ${name}` : `Aktifkan ${name}`;
  return (
    <form action={act} aria-label={label} className="grid gap-1">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="branch" value={branch} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="what" value={what} />
      <input type="hidden" name="active" value={active ? "0" : "1"} />
      <div><Button type="submit" variant="ghost" aria-disabled={pending} aria-label={label}>{active ? "Nonaktifkan" : "Aktifkan"}</Button></div>
      <FormNotice answer={state} />
    </form>
  );
}

export function ServicesForm({ ctx, branch, catalog, chosen }: { ctx: RenderedContext; branch: string; catalog: { itemId: string; name: string; code: string }[]; chosen: string[] }) {
  const [state, act] = useActionState<CabangState, FormData>(servicesAction, {});
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved(`cabang-${branch}-layanan`, form, state);
  if (catalog.length === 0) {
    return (
      <FormSection title="Layanan Tersedia">
        <div className="grid min-w-0 justify-items-start gap-3 text-sm">
          <p className="m-0">Belum ada layanan aktif di katalog.</p>
          <Button asChild variant="outline" size="sm"><Link href="/layanan" className="no-underline">Buka Master Layanan</Link></Button>
        </div>
      </FormSection>
    );
  }
  const ticked = state.values?.item?.split(",") ?? chosen; // after a refusal, the boxes as they were sent
  return (
    <form ref={form} action={act} aria-label="Layanan tersedia" className="min-w-0" key={state.n ?? 0}>
      <Hidden ctx={ctx} hidden={{ branch, seen: JSON.stringify(chosen) }} />
      <FormSection title="Layanan Tersedia" description={`Centang layanan yang bisa dipesan di cabang ini. Saat ini ${catalog.filter((c) => chosen.includes(c.itemId)).length} dari ${catalog.length} layanan.`}
        foot={<div className="grid min-w-0 gap-3"><FormNotice answer={state} /><FormFoot><SubmitButton>Simpan</SubmitButton></FormFoot></div>}>
        <fieldset aria-label="Layanan yang bisa dipesan" className="m-0 grid min-w-0 gap-x-6 border-0 @[36rem]:grid-cols-2 @[60rem]:grid-cols-3">
          {catalog.map((c) => (
            <label key={c.itemId} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 py-1 text-sm">
              <input type="checkbox" name="item" value={c.itemId} className="size-5 shrink-0" defaultChecked={ticked.includes(c.itemId)} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
            </label>
          ))}
        </fieldset>
      </FormSection>
    </form>
  );
}
