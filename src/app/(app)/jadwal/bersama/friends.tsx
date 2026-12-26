"use client";
// Datang Bersama (FF-9): Ajak Teman books another patient at the same hour, and Ubah Jadwal moves the whole group. The form says at once whether there is
// a person and a room for one more; when not, it names the hours of that day at which everybody fits.
import Link from "next/link";
import { startTransition, useActionState, useEffect, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { LoadingList } from "../../../../components/ui/states";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { addFriendAction, friendsAction, type FriendsState } from "../actions";
import { CallerForm, typedPatient } from "../baru/caller-form";
import { FindPatient, type Patient, patientLine } from "../forms";
import { CHOICE, PERMIT_MARK, PermitWarning, useSend } from "../janji-forms";
import { dayTitle } from "../labels";
import { MoveWhole } from "./whole";

// What the server says about an appointment and a service (or a date), asked again after every answer of the form.
function useFriends(ctx: RenderedContext, id: string, ask: { version?: string; date?: string }, answers: number) {
  const [s, act, pending] = useActionState<FriendsState, FormData>(friendsAction, {});
  const version = ask.version ?? "", date = ask.date ?? "";
  const asked = version || date ? `${version}|${date}` : "";
  const { t, r, b } = ctx;
  useEffect(() => {
    if (!asked) return;
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, id, version, date, asked })) f.set(k, v);
    startTransition(() => act(f));
  }, [asked, answers, act, t, r, b, id, version, date]);
  return { s: s.asked === asked ? s : {}, busy: pending || (asked !== "" && s.asked !== asked) };
}

export function AddFriend({ ctx, id, branch, services, version: own, name, when, date, back }: {
  ctx: RenderedContext; id: string; branch: string; services: { versionId: string; name: string }[]; version: string; name: string; when: string; date: string; back: string;
}) {
  const [picked, setPicked] = useState<Patient | null>(null);
  const [typed, setTyped] = useState("");
  const [version, setVersion] = useState(services.some((x) => x.versionId === own) ? own : "");
  const [staff, setStaff] = useState("");
  const { s, pending, n, act, onSubmit } = useSend(addFriendAction);
  const { s: q, busy } = useFriends(ctx, id, { version }, n);
  const person = q.free?.find((x) => x.id === staff) ?? q.free?.[0];
  return (
    <FormSection id="teman" title="Ajak Teman" description={`Teman ${name} datang ${when}, dengan janji, nomor antrean, dan tagihan sendiri.`}>
      <FormRow label="Teman">
        {picked ? <div className="flex min-w-0 flex-wrap items-center justify-between gap-3"><PersonCell name={picked.fullName} detail={patientLine(picked)} /><Button type="button" variant="outline" size="sm" onClick={() => setPicked(null)}>Ganti Pasien</Button></div>
          : <div className="grid min-w-0 gap-2"><FindPatient ctx={ctx} onPick={setPicked} onQuery={setTyped} /><CallerForm ctx={ctx} branch={branch} preset={typedPatient(typed)} onPick={setPicked} /></div>}
        {s.fields?.patient && !picked && <p className="m-0 mt-1 text-xs font-medium text-destructive">{s.fields.patient}</p>}
      </FormRow>
      <Field label="Layanan teman" error={version ? undefined : s.fields?.version}>
        {(c) => <FormCombobox {...c} value={version} onChange={(e) => { setVersion(e.target.value); setStaff(""); }} placeholder="Pilih layanan" searchPlaceholder="Cari layanan…">{services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}</FormCombobox>}
      </Field>
      {version && <FormRow label="Petugas teman">
        {busy ? <LoadingList rows={1} label="Mencari petugas dan ruang" /> : q.error ? <FormNotice answer={q} /> : q.free?.length ? (
          <div className="grid min-w-0 gap-2">
            <FormSelect aria-label="Petugas teman" value={person?.id ?? ""} onChange={(e) => setStaff(e.target.value)}>{q.free.map((x) => <option key={x.id} value={x.id}>{`${x.name || "Petugas"}${x.permit ? PERMIT_MARK[x.permit] : ""}`}</option>)}</FormSelect>
            {person?.permit && <PermitWarning invalid={person.permit === "not_valid"} name={person.name || "petugas ini"} date={date} />}
          </div>
        ) : (
          <div className="grid min-w-0 gap-2" data-slot="friends-full">
            <p role="status" className="m-0 text-sm">Petugas atau ruangnya tidak cukup untuk datang bersama di jam ini.</p>
            {q.other?.length ? <p className="m-0 text-sm">{`Hari itu semuanya bisa di jam ${q.other.join(", ")}. Pindahkan dulu jadwalnya, lalu ajak temannya.`}</p> : <p className="m-0 text-sm text-muted-foreground">Hari itu juga tidak ada jam lain yang cukup. Pilih hari lain lewat Ubah Jadwal.</p>}
            <div><Button asChild variant="outline" size="sm"><Link href={`${back}?aksi=ubah`} className="no-underline">Ubah Jadwal</Link></Button></div>
          </div>
        )}
      </FormRow>}
      <form action={act} onSubmit={onSubmit} aria-label="Simpan janji teman" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="patient" value={picked?.id ?? ""} /><input type="hidden" name="version" value={version} /><input type="hidden" name="staff" value={busy ? "" : person?.id ?? ""} />
        <FormNotice answer={s} />
        <FormFoot>
          <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
          <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : "Simpan Janji Teman"}</Button>
        </FormFoot>
      </form>
    </FormSection>
  );
}

// Ubah Jadwal of everybody who comes together: one new hour, all or none.
function Times({ ctx, id, form, day, answers, error }: { ctx: RenderedContext; id: string; form: string; day: string; answers: number; error?: string }) {
  const [at, setAt] = useState("");
  const { s, busy } = useFriends(ctx, id, { date: day }, answers);
  if (busy) return <LoadingList rows={2} label="Memuat jam" />;
  if (s.error) return <FormNotice answer={s} />;
  const times = s.times ?? [];
  if (times.length === 0) return <p role="status" className="m-0 text-sm">{`Tidak ada jam yang cukup untuk semuanya pada ${dayTitle(day)}. Pilih tanggal lain, atau pindahkan hanya janji ini.`}</p>;
  const picked = times.find((x) => x.start === at);
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="sr-only">{`Jam mulai ${dayTitle(day)}`}</legend>
      <div className="grid max-h-[22rem] min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2 overflow-y-auto p-0.5">
        {times.map((x) => <label key={x.start} className={CHOICE}><input type="radio" name={`${form}-at`} value={x.start} checked={x === picked} onChange={() => setAt(x.start)} className="shrink-0" /><span className="font-semibold tabular-nums">{x.label}</span></label>)}
      </div>
      {picked?.parts.map((x) => <input key={x} type="hidden" form={form} name="part" value={x} />)}
      {error && !picked && <p className="m-0 mt-1 text-xs font-medium text-destructive">{error}</p>}
    </fieldset>
  );
}
export const MoveFriends = (p: Omit<React.ComponentProps<typeof MoveWhole>, "times" | "title" | "description" | "ask">) => (
  <MoveWhole {...p} title={`Ubah Jadwal ${p.members.length} Orang`} description="Pilih tanggal dan jam baru yang sama untuk semuanya." ask={`${p.members.length} orang`} times={(x) => <Times ctx={p.ctx} id={p.id} {...x} />} />
);
