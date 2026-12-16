"use client";
// Cabang forms (UX-2, PR-2, T-036). One form per section with its own Simpan. Every form posts its
// rendered context (HYG-009 B2-1) and remounts its fields after each submit from the values the action
// returns (the T-035 lesson: what is shown is what is posted). Labels are <label for> so a select's
// options never join its name (the T-034 lesson).
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import type { RenderedContext } from "../../../../modules/org/context/context";
import {
  activeAction, addClosureAction, type CabangState, createBranchAction, deviceAction, hoursAction, profileAction, removeClosureAction, roomAction, servicesAction,
} from "./actions";
import { DAYS, DEVICE_LABEL, ROOM_LABEL, TZ_LABEL } from "./labels";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormDatePicker, FormTimePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { ConfirmSubmit } from "../../kasir/confirm";
import { FormNotice } from "../../../../components/ui/form-notice";

const input = FIELD_INPUT;
const hintCls = "text-xs text-muted-foreground";

type Action = (prev: CabangState, f: FormData) => Promise<CabangState>;


// A form whose fields remount after every submit; `render` gets the last returned values.
// F2-11 (d) / H-12: section saves are secondary; the one tinted action of a view is passed explicitly ("Tambah Cabang").
function SectionForm({ action, label, ctx, hidden, children, submit = "Simpan", variant = "secondary" }: {
  action: Action; label: string; ctx: RenderedContext; hidden: Record<string, string>;
  children: (v: Record<string, string>) => React.ReactNode; submit?: string; variant?: "plain" | "secondary" | "default";
}) {
  const [state, act, pending] = useActionState<CabangState, FormData>(action, {});
  const v = state.values ?? {};
  return (
    <form action={act} aria-label={label} className="@container grid min-w-0 gap-3" key={state.n ?? 0}>
      <ContextFields ctx={ctx} />
      {Object.entries(hidden).map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
      {children(v)}
      <FormNotice answer={state} />
      <div><Button type="submit" variant={variant} aria-disabled={pending}>{submit}</Button></div>
    </form>
  );
}

export function NewBranchForm({ ctx }: { ctx: RenderedContext }) {
  return (
    <SectionForm action={createBranchAction} label="Tambah cabang" ctx={ctx} hidden={{}} submit="Tambah Cabang" variant="default">
      {(v) => (
        <div className="grid min-w-0 gap-3 @[34rem]:grid-cols-2 items-start">
          <Field label="Kode" help="Dipakai di nomor tagihan dan struk, mis. KMG">{(c) => <FormInput {...c} lock="uppercaseCode" name="code" defaultValue={v.code ?? ""} placeholder="Contoh: JKS" />}</Field>
          <Field label="Nama cabang" help="Nama yang tampil di aplikasi dan situs">{(c) => <input {...c} className={input} name="name" defaultValue={v.name ?? ""} placeholder="Contoh: Cabang Jakarta Selatan" />}</Field>
          <Field label="Zona waktu" help="Mengikuti kota cabang">
            {(c) => (
              <FormSelect {...c} name="timezone" defaultValue={v.timezone ?? "Asia/Jakarta"}>
                {Object.entries(TZ_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
        </div>
      )}
    </SectionForm>
  );
}

export function ProfileForm({ ctx, branch, section, initial, staff }: {
  ctx: RenderedContext; branch: string; section: "identitas" | "kontak" | "lokasi" | "situs" | "izin"; initial: Record<string, string>; staff?: { id: string; name: string }[];
}) {
  const label = { identitas: "Identitas cabang", kontak: "Nomor WhatsApp", lokasi: "Lokasi dan peta", situs: "Tayang di situs", izin: "Data izin" }[section];
  return (
    <SectionForm action={profileAction} label={label} ctx={ctx} hidden={{ branch, section }}>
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
            <div className="grid min-w-0 gap-3 @[34rem]:grid-cols-2 items-start">
              <Field label="Tayang mulai" help="Tanggal di zona waktu cabang">{(c) => <FormDatePicker {...c} name="publish_from" defaultValue={v("publish_from")}  />}</Field>
              <Field label="Tayang sampai" help="Kosongkan bila tanpa batas">{(c) => <FormDatePicker {...c} name="publish_until" defaultValue={v("publish_until")}  />}</Field>
            </div>
          );
        }
        return (
          <>
            <Field label="Nomor izin klinik">{(c) => <input {...c} className={input} name="licence_number" defaultValue={v("licence_number")} placeholder="Masukkan nomor izin klinik" />}</Field>
            <Field label="NIB" help="13 digit">{(c) => <FormInput {...c} lock="digits" maxLength={13} name="nib" defaultValue={v("nib")} placeholder="Contoh: 1234567890123" />}</Field>
            <Field label="Kode fasyankes">{(c) => <FormInput {...c} lock="code" name="facility_code" defaultValue={v("facility_code")} placeholder="Masukkan kode fasyankes" />}</Field>
            <Field label="ID organisasi SATUSEHAT">{(c) => <FormInput {...c} lock="code" name="satusehat_org_id" defaultValue={v("satusehat_org_id")} placeholder="Masukkan ID organisasi SATUSEHAT" />}</Field>
            <Field label="Penanggung jawab klinik">
              {(c) => (
                <FormCombobox {...c} name="responsible_staff_id" defaultValue={v("responsible_staff_id")} searchPlaceholder="Cari staf penanggung jawab…">
                  <option value="">Belum dipilih</option>
                  {(staff ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </FormCombobox>
              )}
            </Field>
          </>
        );
      }}
    </SectionForm>
  );
}

export function HoursForm({ ctx, branch, initial }: { ctx: RenderedContext; branch: string; initial: { weekday: number; opens: string; closes: string }[] }) {
  return (
    <SectionForm action={hoursAction} label="Jam buka" ctx={ctx} hidden={{ branch }}>
      {(v) => (
        <div className="grid min-w-0 gap-2.5">
          <p className={`m-0 ${hintCls}`}>Kosongkan untuk hari tutup. Gunakan Sesi 1 untuk jam normal; isi Sesi 2 hanya bila cabang tutup istirahat di tengah hari.</p>
          {DAYS.map((day, d) => {
            const mine = initial.filter((x) => x.weekday === d);
            return (
              <fieldset key={d} className="grid min-w-0 gap-2.5 rounded-lg border border-border bg-muted/35 p-3 @[34rem]:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] @[34rem]:items-start">
                <legend className="float-left text-sm font-semibold text-foreground @[34rem]:pt-1">{day}</legend>
                {[0, 1].map((i) => (
                  <div key={i} className="grid min-w-0 gap-1.5 rounded-md border border-border/80 bg-card p-2.5">
                    <span className="text-[0.75rem] font-medium text-muted-foreground">
                      {i === 0 ? "Sesi 1 · Jam utama" : "Sesi 2 · Opsional (setelah istirahat)"}
                    </span>
                    <div className="grid min-w-0 grid-cols-2 gap-2 items-start">
                      {/* No sample time in an empty field: "09:00" in Sesi 2 read as a second, overlapping session. */}
                      <Field label={`Buka ${i + 1}`}>{(c) => <FormTimePicker {...c} name={`h_${d}_${i}_open`} placeholder="--.--" defaultValue={v[`h_${d}_${i}_open`] ?? mine[i]?.opens ?? ""} />}</Field>
                      <Field label={`Tutup ${i + 1}`}>{(c) => <FormTimePicker {...c} allowMidnightEnd name={`h_${d}_${i}_close`} placeholder="--.--" defaultValue={v[`h_${d}_${i}_close`] ?? mine[i]?.closes ?? ""} />}</Field>
                    </div>
                  </div>
                ))}
              </fieldset>
            );
          })}
        </div>
      )}
    </SectionForm>
  );
}

export function AddClosureForm({ ctx, branch, today }: { ctx: RenderedContext; branch: string; today: string }) {
  return (
    <SectionForm action={addClosureAction} label="Tambah libur" ctx={ctx} hidden={{ branch }} submit="Tambah Libur">
      {(v) => (
        <div className="grid min-w-0 gap-3 @[34rem]:grid-cols-2 items-start">
          <Field label="Tanggal libur">{(c) => <FormDatePicker {...c} name="date" min={today} defaultValue={v.date ?? ""}  />}</Field>
          <Field label="Alasan">{(c) => <input {...c} className={input} name="reason" defaultValue={v.reason ?? ""} placeholder="Contoh: Libur nasional / renovasi" />}</Field>
          <Field label="Mulai (opsional)" help="Kosongkan untuk sehari penuh">{(c) => <FormTimePicker {...c} name="from" placeholder="--.--" defaultValue={v.from ?? ""} />}</Field>
          <Field label="Selesai (opsional)">{(c) => <FormTimePicker {...c} allowMidnightEnd name="until" placeholder="--.--" defaultValue={v.until ?? ""} />}</Field>
        </div>
      )}
    </SectionForm>
  );
}

export function RemoveClosure({ ctx, branch, id, label }: { ctx: RenderedContext; branch: string; id: string; label: string }) {
  const [state, act, pending] = useActionState<CabangState, FormData>(removeClosureAction, {});
  return (
    <form action={act} aria-label={`Hapus libur ${label}`} className="grid gap-1">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="branch" value={branch} />
      <input type="hidden" name="id" value={id} />
      {/* HYG-AUDIT-49 (2): asks first, naming the date; once removed, online and front-desk bookings may land on it again. */}
      <ConfirmSubmit key={state.n ?? 0} label="Hapus" ariaLabel={`Hapus libur ${label}`} variant="plain" pending={pending}
        ask={`Hapus libur ${label}? Cabang dianggap buka lagi pada waktu itu, jadi booking bisa masuk ke tanggal tersebut.`} />
      <FormNotice answer={state} />
    </form>
  );
}

export function RoomForm({ ctx, branch, room }: { ctx: RenderedContext; branch: string; room?: { id: string; name: string; kind: string; satusehatLocationId: string | null } }) {
  return (
    <SectionForm action={roomAction} label={room ? `Ubah ${room.name}` : "Tambah ruang"} ctx={ctx} hidden={{ branch, id: room?.id ?? "" }} submit={room ? "Simpan Ruang" : "Tambah Ruang"}>
      {(v) => (
        <div className="grid min-w-0 gap-3 @[34rem]:grid-cols-3 items-start">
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
    </SectionForm>
  );
}

export function DeviceForm({ ctx, branch, device }: { ctx: RenderedContext; branch: string; device?: { id: string; type: string; label: string } }) {
  return (
    <SectionForm action={deviceAction} label={device ? `Ubah ${device.label}` : "Tambah alat"} ctx={ctx} hidden={{ branch, id: device?.id ?? "" }} submit={device ? "Simpan Alat" : "Tambah Alat"}>
      {(v) => (
        <div className="grid min-w-0 gap-3 @[34rem]:grid-cols-2 items-start">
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
    </SectionForm>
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
      <div><Button type="submit" variant="plain" aria-disabled={pending} aria-label={label}>{active ? "Nonaktifkan" : "Aktifkan"}</Button></div>
      <FormNotice answer={state} />
    </form>
  );
}

export function ServicesForm({ ctx, branch, catalog, chosen }: { ctx: RenderedContext; branch: string; catalog: { itemId: string; name: string; code: string }[]; chosen: string[] }) {
  return (
    <SectionForm action={servicesAction} label="Layanan tersedia" ctx={ctx} hidden={{ branch }}>
      {() => (
        catalog.length === 0
          ? <p className="m-0">Belum ada layanan aktif di katalog.</p>
          : (
            <fieldset className="grid min-w-0 gap-1 border-0 p-0">
              <legend className="mb-1 font-semibold">Layanan yang bisa dipesan di cabang ini</legend>
              {catalog.map((c) => (
                <label key={c.itemId} className="flex min-h-[var(--target)] items-center gap-3">
                  <input type="checkbox" name="item" value={c.itemId} className="size-5" defaultChecked={chosen.includes(c.itemId)} />
                  <span className="[overflow-wrap:anywhere]">{c.name}</span>
                </label>
              ))}
            </fieldset>
          )
      )}
    </SectionForm>
  );
}
