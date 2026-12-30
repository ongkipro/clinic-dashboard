"use client";
// Forms of Staf & Undangan and Pengguna & Akses (UX-3). Each submits one server action
// and shows its message (10 State Copy Patterns: short past tense on success).
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { MessageCircle, TriangleAlert, UserPlus } from "lucide-react";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormNotice } from "../../../components/ui/form-notice";
import { Notice } from "../../../components/ui/notice";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "../../../components/ui/drawer";
import {
  type ActionState,
  assignRoleAction,
  cancelInviteAction,
  decideRoleRequestAction,
  dutyAction,
  inviteAction,
  inviteBackAction,
  removeRoleAction,
  renewInviteAction,
  revokeSessionAction,
  setNameAction,
  setPhoneAction,
} from "../../../modules/org/staff/actions";
import { FIELD_ERROR, FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FormSelect } from "../../../components/ui/form-select";
import { Key } from "../../../components/ui/form-key";
import { ConfirmSubmit } from "../kasir/confirm";
import { copyText } from "../../(auth)/copy-button";
import { roleConflict } from "./roles";

const field = "grid min-w-0 gap-1.5";
const input = FIELD_INPUT;

// React resets a form after its action, so without this a refusal empties it: `typed` is the refused submission, given back as the
// fields' defaults (the reset returns to those). A saved form starts empty. The server never gets `typed` back.
export function useKept<S extends { error?: string }>(run: (p: S, f: FormData) => Promise<S>) {
  return useActionState<{ answer: S; typed?: FormData }, FormData>(async (p, f) => {
    const answer = await run(p.answer, f);
    return { answer, typed: answer.error ? f : undefined };
  }, { answer: {} as S });
}
export const typedText = (f: FormData | undefined, name: string) => { const v = f?.get(name); return typeof v === "string" ? v : ""; };

// The answer stands at the top of a sheet that scrolls: a refusal without a field to go to (FormNotice focuses those) brings the top back.
function useTopOn(answer: ActionState) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (answer.link || (answer.error && !answer.fields)) form.current?.scrollTo({ top: 0 });
  }, [answer]);
  return form;
}

// A new link, shown once, with the message the inviter sends to the person. Nothing is sent from here.
function InviteLink({ link, message, phone, back }: { link: string; message?: string; phone?: string; back?: boolean }) {
  const [copied, setCopied] = useState<"Tautan" | "Pesan" | "failed">();
  const copy = async (what: "Tautan" | "Pesan", text: string) => setCopied((await copyText(text)) ? what : "failed");
  return (
    <div className="grid gap-2">
      <p className="m-0 text-sm text-muted-foreground">Kirim langsung ke orangnya, misalnya lewat WhatsApp.{" "}{back ? "Bisa dipakai mulai hari kerja pertamanya, sekali saja, dan berlaku 7 hari sejak hari itu." : "Hanya bisa dipakai sekali untuk email yang diundang dan berlaku 7 hari."}</p>
      <input className={`${input} font-mono pointer-fine:text-[0.82rem]`} readOnly value={link} aria-label="Tautan undangan" onFocus={(e) => e.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        {message && <Button type="button" autoFocus onClick={() => copy("Pesan", message)}>Salin Pesan</Button>}
        <Button type="button" variant="outline" onClick={() => copy("Tautan", link)}>Salin Tautan</Button>
        {phone && <WhatsAppLink phone={phone} />}
      </div>
      <p className="m-0 text-sm empty:hidden" role="status">{copied === "failed" ? "Tidak bisa disalin otomatis. Pilih teks tautan, lalu salin." : copied && `${copied} disalin.`}</p>
    </div>
  );
}

const GroupError = ({ id, children }: { id: string; children?: string }) => children
  ? <p id={id} className={FIELD_ERROR}><TriangleAlert aria-hidden="true" className="absolute top-px left-0 size-3.5" />{children}</p> : null;

type RoleChoice = { value: string; label: string; branch: boolean; hint?: string };
// What a new or returning person will do, and where. before: the roles of somebody who comes back, chosen beforehand.
export function RolesAndBranches({ roles, branches, typed, before, wrong }: { wrong?: Record<string, string>; roles: RoleChoice[]; branches: { id: string; name: string }[]; typed?: FormData; before?: { roles: string[]; branchIds: string[] } }) {
  const id = useId();
  const box = (r: RoleChoice) => (
    <label key={r.value} className="flex min-h-[var(--target)] items-start gap-3 py-1">
      <input type="checkbox" name="roles" value={r.value} aria-invalid={wrong?.roles ? true : undefined} defaultChecked={typed?.getAll("roles").includes(r.value) ?? before?.roles.includes(r.value) ?? false} className="mt-0.5 size-5 shrink-0" />
      <span className="grid min-w-0">
        {r.label}
        {r.hint && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.hint}</span>}
      </span>
    </label>
  );
  const central = roles.filter((r) => !r.branch);
  return (
    <>
      <fieldset aria-describedby={wrong?.roles && `${id}-r`} className="m-0 grid gap-1 border-0 p-0">
        <legend className={`mb-1 ${FIELD_LABEL}`}>Peran</legend>
        <GroupError id={`${id}-r`}>{wrong?.roles}</GroupError>
        {roles.filter((r) => r.branch).map(box)}
        {central.length > 0 && (
          <div role="group" aria-labelledby={`${id}-c`} className="mt-2 grid gap-1">
            <p id={`${id}-c`} className="m-0 text-sm text-muted-foreground">Pusat</p>
            {central.map(box)}
          </div>
        )}
      </fieldset>
      <fieldset aria-describedby={wrong?.branches && `${id}-b`} className="m-0 grid gap-1 border-0 p-0">
        <legend className={`mb-1 ${FIELD_LABEL}`}>Cabang (untuk peran cabang)</legend>
        <GroupError id={`${id}-b`}>{wrong?.branches}</GroupError>
        {branches.map((b) => (
          <label key={b.id} className="flex min-h-[var(--target)] items-center gap-3">
            <input type="checkbox" name="branches" value={b.id} aria-invalid={wrong?.branches ? true : undefined} defaultChecked={typed?.getAll("branches").includes(b.id) ?? (branches.length === 1 || !!before?.branchIds.includes(b.id))} className="size-5" />
            {b.name}
          </label>
        ))}
      </fieldset>
    </>
  );
}

export function InviteSheet({ roles, branches, ctx }: { roles: RoleChoice[]; branches: { id: string; name: string }[]; ctx: RenderedContext }) {
  const [{ answer: state, typed }, action] = useKept<ActionState>(inviteAction);
  const top = useTopOn(state);
  const [done, setDone] = useState<ActionState>(); // the invitation whose link was sent: the empty form is back for the next person
  const sent = state.link && state !== done ? state.link : undefined;
  const wrong = state.fields;
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button><UserPlus aria-hidden="true" />Undang</Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Undang Staf</DrawerTitle>
          <DrawerDescription>Staf membuat kata sandinya sendiri dari tautan undangan.</DrawerDescription>
        </DrawerHeader>
        <form ref={top} action={action} className="grid min-h-0 gap-4 overflow-y-auto px-4">
          <ContextFields ctx={ctx} />
          {state !== done && <FormNotice answer={state} />}
          {sent ? <InviteLink key={sent} link={sent} message={state.message} phone={state.phone} back={state.back} /> : <>
            <Field label="Nama" error={wrong?.name}>
              {(c) => <FormInput {...c} lock="letters" name="name" defaultValue={typedText(typed, "name")} required minLength={2} maxLength={120} placeholder="Masukkan nama lengkap staf" autoComplete="off" />}
            </Field>
            <Field label="Email" error={wrong?.email}>
              {(c) => <input {...c} className={input} name="email" type="email" defaultValue={typedText(typed, "email")} required placeholder="Contoh: staf@klinik.id" autoComplete="off" />}
            </Field>
            <Field label="Nomor HP, WhatsApp (opsional)" error={wrong?.phone}>
              {(c) => <FormInput {...c} lock="phone" name="phone" type="tel" inputMode="tel" defaultValue={typedText(typed, "phone")} maxLength={20} placeholder="Contoh: 081234567890" autoComplete="off" />}
            </Field>
            <RolesAndBranches roles={roles} branches={branches} typed={typed} wrong={wrong} />
          </>}
          <SheetButtons save={sent ? undefined : "Buat Undangan"}>
            {sent && <Button type="button" variant="outline" onClick={() => setDone(state)}>Undang Orang Lain</Button>}
          </SheetButtons>
        </form>
      </DrawerContent>
    </Drawer>
  );
}

// Terima Kembali on the record of somebody who left (0575). `sent`: an invitation is open; the page keeps the sheet, because the link is shown here once. Name and e-mail come from the record; roles and branches start at those of before.
export function ReturnSheet({ staffId, name, roles, branches, before, phone, today, last, sent, ctx }: {
  staffId: string; name: string; roles: RoleChoice[]; branches: { id: string; name: string }[]; before: { roles: string[]; branchIds: string[] }; phone: string | null; today: string; last: string; sent: boolean; ctx: RenderedContext;
}) {
  const [{ answer: state, typed }, action] = useKept<ActionState>(inviteBackAction);
  const top = useTopOn(state);
  return (
    <Drawer>
      {!sent && (
        <DrawerTrigger asChild>
          <Button><UserPlus aria-hidden="true" />Terima Kembali</Button>
        </DrawerTrigger>
      )}
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Terima Kembali {name}</DrawerTitle>
          <DrawerDescription>{name} masuk dengan akunnya yang lama. Izin, riwayat, dan pekerjaannya yang dulu tetap tersimpan di halaman ini.</DrawerDescription>
        </DrawerHeader>
        <form ref={top} action={action} className="grid min-h-0 gap-4 overflow-y-auto px-4">
          <input type="hidden" name="staff" value={staffId} />
          <ContextFields ctx={ctx} />
          <FormNotice answer={state} />
          {!state.link && <><RolesAndBranches roles={roles} branches={branches} typed={typed} before={before} wrong={state.fields} />
          <Field label="Hari kerja pertama" error={state.fields?.start_on} help="Undangannya baru bisa diterima mulai hari itu.">
            {(c) => <FormDatePicker {...c} name="start_on" defaultValue={typedText(typed, "start_on") || today} min={today} max={last} required />}
          </Field>
          <Field label="Nomor HP, WhatsApp (opsional)" error={state.fields?.phone}>
            {(c) => <FormInput {...c} lock="phone" name="phone" type="tel" inputMode="tel" defaultValue={typed ? typedText(typed, "phone") : phone ?? ""} maxLength={20} placeholder="Contoh: 081234567890" autoComplete="off" />}
          </Field></>}
          {state.link && <InviteLink key={state.link} link={state.link} message={state.message} phone={state.phone} back={state.back} />}
          <SheetButtons save={state.link ? undefined : "Buat Undangan"} />
        </form>
      </DrawerContent>
    </Drawer>
  );
}

/** The chat of a colleague; nothing is written or sent from here. */
export const WhatsAppLink = ({ phone, name }: { phone: string; name?: string }) => (
  <Button asChild variant="outline">
    <a href={`https://wa.me/${phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" className="no-underline"><MessageCircle aria-hidden="true" />Buka WhatsApp{name && <span className="sr-only"> {name}</span>}</a>
  </Button>
);

// The phone of a colleague on their record: the number with its chat, and one field to change it.
export function PhoneForm({ staffId, phone, ctx }: { staffId: string; phone: string | null; ctx: RenderedContext }) {
  const [state, action] = useActionState<ActionState, FormData>(setPhoneAction, {});
  return (
    <FormSheet label={phone ? "Ubah Nomor HP" : "Tambah Nomor HP"} button={phone ? "Ubah" : undefined} note="Dilihat Owner, Admin Pusat, dan manajer cabangnya." answer={state}>
      {(key) => (
        <form action={action} onReset={(e) => e.preventDefault()} className="grid min-w-0 gap-4">
          <input type="hidden" name="staff" value={staffId} />
          <ContextFields ctx={ctx} />
          {key}
          <label className={field}>
            <span className={FIELD_LABEL}>Nomor HP, WhatsApp</span>
            <FormInput lock="phone" name="phone" type="tel" inputMode="tel" defaultValue={phone ?? ""} maxLength={20} placeholder="Contoh: 081234567890" autoComplete="off" />
          </label>
          {phone && <p className="m-0 text-xs text-muted-foreground">Kosongkan bila nomornya tidak dipakai lagi.</p>}
          {state.error && <FormNotice answer={state} />}
          <SheetButtons save="Simpan" />
        </form>
      )}
    </FormSheet>
  );
}

// Correct a colleague's (or Owner's own) display name; signed papers keep the name of that day (0665).
export function NameForm({ staffId, name, ctx }: { staffId: string; name: string; ctx: RenderedContext }) {
  const [state, action] = useActionState<ActionState, FormData>(setNameAction, {});
  return (
    <FormSheet label="Perbaiki Nama" note="Nama baru dipakai di daftar dan cetakan baru. Surat dan catatan yang sudah ditandatangani tetap memakai nama pada hari itu." answer={state}>
      {(key) => (
        <form action={action} onReset={(e) => e.preventDefault()} className="grid min-w-0 gap-4">
          <input type="hidden" name="staff" value={staffId} />
          <input type="hidden" name="seen" value={name} />
          <ContextFields ctx={ctx} />
          {key}
          <label className={field}>
            <span className={FIELD_LABEL}>Nama lengkap</span>
            <FormInput lock="letters" name="name" defaultValue={name} required minLength={2} maxLength={120} autoComplete="off" />
          </label>
          <label className={field}>
            <span className={FIELD_LABEL}>Alasan</span>
            <textarea name="reason" rows={2} required minLength={5} maxLength={300} className={`${FIELD_INPUT} py-2`} placeholder="Contoh: salah ketik saat mengundang" />
          </label>
          {state.error && <FormNotice answer={state} />}
          <SheetButtons save="Simpan" />
        </form>
      )}
    </FormSheet>
  );
}

// HYG-AUDIT-49 (2): the one-click destructive controls ask first (kasir ConfirmSubmit: the first press asks, "Ya, …" posts, Batal goes
// back). The answer's n remounts the control, which closes the question.

// One waiting or lapsed invitation: a new link for a lost one, or withdraw it. After a new link the old row has nothing left to do.
export function InviteRowActions({ id, name, open, ctx }: { id: string; name: string; open: boolean; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(renewInviteAction, {});
  if (state.link) {
    return (
      <div className="grid gap-2">
        <FormNotice answer={state} />
        <InviteLink link={state.link} message={state.message} phone={state.phone} back={state.back} />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-start gap-2">
      <form action={action} className="grid gap-1" aria-label={`Kirim ulang undangan ${name}`}>
        <input type="hidden" name="id" value={id} />
        <ContextFields ctx={ctx} />
        <ConfirmSubmit label={open ? "Kirim Ulang" : "Undang Lagi"} variant="outline" pending={pending}
          ask={open ? `Buat tautan baru untuk ${name}? Tautan yang lama tidak berlaku lagi.` : `Buat undangan baru untuk ${name} dengan peran dan cabang yang sama?`} />
        <FormNotice answer={state} />
      </form>
      {open && <CancelInvite id={id} name={name} ctx={ctx} />}
    </div>
  );
}

export function CancelInvite({ id, name, ctx }: { id: string; name: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(cancelInviteAction, {});
  return (
    <form action={action} className="grid gap-1" aria-label={`Batalkan undangan ${name}`}>
      <input type="hidden" name="id" value={id} />
      <ContextFields ctx={ctx} />
      <Key key={`k${state.n ?? 0}`} />
      <ConfirmSubmit key={state.n ?? 0} label="Batalkan" variant="outline" pending={pending}
        ask={`Batalkan undangan untuk ${name}? Tautannya tidak bisa dipakai lagi; untuk mengundang lagi perlu undangan baru.`} />
      <FormNotice answer={state} />
    </form>
  );
}

// quiet: in a list of people, where a row must not be loud.
export function RevokeSession({ staffId, sessionId, label, ask, quiet = false, ctx }: { staffId: string; sessionId?: string; label: string; ask: string; quiet?: boolean; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(revokeSessionAction, {});
  return (
    <form action={action} className="grid gap-1">
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="session" value={sessionId ?? ""} />
      <Key key={`k${state.n ?? 0}`} />
      <ConfirmSubmit key={state.n ?? 0} label={label} variant={quiet ? "outline" : "destructive"} pending={pending} ask={ask} />
      <FormNotice answer={state} />
    </form>
  );
}

// HYG-AUDIT-117: both controls below leave the page with their success, which names the appointments left in the person's name, so it is
// said in the page's live region (Announcement on /staf/[id]); only a refusal shows beside the control.
function useSaidAbove(run: (p: ActionState, f: FormData) => Promise<ActionState>) {
  const announce = useAnnounce();
  return useActionState<ActionState, FormData>(async (p, f) => {
    const r = await run(p, f);
    if (r.ok) announce(r.ok);
    return r;
  }, {});
}

// UI-5 destructive confirm (audit E2-12): the first click only asks; removing a role also ends that role's sessions. A role held at more than one
// branch can also be taken away at one of them. `left`: what would stay in this person's name, by the choice made (ACCESS-26); it informs only.
export function RemoveRole({ staffId, role, label, branches, left, ctx }: {
  staffId: string; role: string; label: string; branches: { id: string; name: string }[]; left: { branchId: string | null; lines: string[] }[]; ctx: RenderedContext;
}) {
  const [state, action, pending] = useSaidAbove(removeRoleAction);
  const [confirm, setConfirm] = useState(false);
  const [branch, setBranch] = useState("");
  const [seen, setSeen] = useState(state.n);
  if (state.ok && seen !== state.n) { setSeen(state.n); setConfirm(false); setBranch(""); } // one branch gone: the role and this control stay
  const lines = left.find((x) => (x.branchId ?? "") === branch)?.lines ?? [];
  const at = branches.find((b) => b.id === branch)?.name;
  return (
    <form action={action} className="grid min-w-0 gap-2">
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="role" value={role} />
      <Key key={`k${state.n ?? 0}`} />
      {confirm ? (
        <>
          {branches.length > 1 && (
            <label className={field}>
              <span className={FIELD_LABEL}>Dicabut di</span>
              <FormSelect name="branch" value={branch} onValueChange={setBranch} options={[{ value: "", label: "Semua cabang" }, ...branches.map((b) => ({ value: b.id, label: b.name }))]} />
            </label>
          )}
          <p className="m-0">{at ? `Cabut peran ${label} di ${at}? Staf ini keluar dari sesi dengan peran itu.` : `Cabut peran ${label}? Staf ini keluar dari sesi dengan peran itu.`}</p>
          {lines.length > 0 && (
            <Notice tone="todo" data-slot="left-work">
              <div className="grid gap-1 font-normal text-foreground">
                <p className="m-0 font-medium">Yang perlu dibagi ke rekan lain:</p>
                <ul className="m-0 grid list-disc gap-0.5 pl-5">{lines.map((x) => <li key={x}>{x}</li>)}</ul>
                <p className="m-0">Tidak ada yang dibatalkan. Manajer cabang mendapat pemberitahuan.</p>
              </div>
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirm(false)}>Batal</Button>
            <Button type="submit" variant="destructive" aria-disabled={pending}>{at ? "Cabut Cabang" : "Cabut Peran"}</Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="outline" onClick={() => setConfirm(true)}>{`Cabut ${label}`}</Button>
      )}
      {state.error && <FormNotice answer={state} />}
    </form>
  );
}

// Ending a duty also signs the holder out (staff_duty_set → staff_revoke 'duty_removed'), so it asks first; giving one does not.
export function DutyToggle({ staffId, name, duty, assigned, label, ctx }: { staffId: string; name: string; duty: string; assigned: boolean; label: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(dutyAction, {});
  return (
    <form action={action} className="grid gap-1">
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="duty" value={duty} />
      <input type="hidden" name="assign" value={assigned ? "0" : "1"} />
      <Key key={`k${state.n ?? 0}`} />
      {assigned ? (
        <ConfirmSubmit key={state.n ?? 0} label={`Akhiri ${label}`} variant="outline" pending={pending}
          ask={`Akhiri tugas ${label} untuk ${name}? Semua sesi ${name} ikut dicabut; ia perlu masuk lagi.`} />
      ) : (
        <Button type="submit" variant="outline" className="justify-self-start" aria-disabled={pending}>{`Tugaskan ${label}`}</Button>
      )}
      <FormNotice answer={state} />
    </form>
  );
}

// Ubah Peran (audit E2-02): add a role, or more branches to a branch role already held. The database decides who
// may (Admin Pusat's non-Level-3 asks wait for the Owner; an Owner grant of Owner waits for the person).
export function AssignRoleSheet({ staffId, roles, held, branches, ctx }: {
  staffId: string;
  roles: { value: string; label: string; branch: boolean; request?: boolean }[];
  held: { role: string; branchIds: string[] }[];
  branches: { id: string; name: string }[];
  ctx: RenderedContext;
}) {
  const [{ answer: state, typed }, action] = useKept<ActionState>(assignRoleAction);
  const [role, setRole] = useState("");
  const pick = roles.find((r) => r.value === role);
  const have = held.find((h) => h.role === role);
  const asks = roles.some((r) => r.request);
  const request = Boolean(pick?.request && !have);
  const labelOf = (v: string) => roles.find((r) => r.value === v)?.label ?? v;
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button variant="outline" className="justify-self-start">Ubah Peran</Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Ubah Peran</DrawerTitle>
          <DrawerDescription>
            {asks
              ? "Tambah peran atau cabang. Peran bertanda “Perlu persetujuan Owner” dikirim sebagai permintaan ke Owner. Untuk mencabut, pakai Cabut di daftar peran."
              : "Tambah peran atau cabang. Untuk mencabut, pakai Cabut di daftar peran."}
          </DrawerDescription>
        </DrawerHeader>
        <form action={action} className="grid min-h-0 gap-4 overflow-y-auto px-4">
          <input type="hidden" name="staff" value={staffId} />
          <ContextFields ctx={ctx} />
          <label className={field}>
            <span className={FIELD_LABEL}>Peran</span>
            <FormSelect
              name="role"
              value={role}
              onValueChange={setRole}
              required
              placeholder="Pilih peran"
              options={roles.map((r) => ({
                value: r.value,
                label: r.label,
                hint: held.some((h) => h.role === r.value) ? "Sudah dimiliki" : roleConflict(held, r.value) ? `Tidak bisa bersama peran ${labelOf(roleConflict(held, r.value)!)}` : r.request ? "Perlu persetujuan Owner" : undefined,
              }))}
            />
          </label>
          {request && (
            <p className="m-0 text-sm text-muted-foreground">
              Admin Pusat tidak menetapkan peran ini sendiri. Permintaan masuk ke Owner di Staf › Permintaan Peran; peran aktif setelah Owner menyetujui.
            </p>
          )}
          {pick?.branch && (
            <fieldset className="m-0 grid gap-1 border-0 p-0">
              <legend className={`mb-1 ${FIELD_LABEL}`}>Cabang</legend>
              {request && <p className="m-0 text-sm text-muted-foreground">Cabangnya dipilih Owner lewat Ubah Peran, setelah permintaan ini disetujui.</p>}
              {branches.map((b) => {
                const on = have?.branchIds.includes(b.id) ?? false;
                return (
                  <label key={b.id} className="flex min-h-[var(--target)] items-center gap-3">
                    <input type="checkbox" name="branches" value={b.id} className="size-5" defaultChecked={on || (typed?.getAll("branches").includes(b.id) ?? false)} disabled={on} />
                    {b.name}{on ? " (sudah)" : ""}
                  </label>
                );
              })}
            </fieldset>
          )}
          <FormNotice answer={state} />
          <SheetButtons save={have ? "Tambah Cabang" : request ? "Ajukan ke Owner" : "Tambah Peran"} />
        </form>
      </DrawerContent>
    </Drawer>
  );
}

// Permintaan Peran (owner): Setujui / Tolak one Admin Pusat request.
export function DecideRoleRequest({ id, ctx }: { id: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(decideRoleRequestAction, {});
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="id" value={id} />
      <ContextFields ctx={ctx} />
      {!state.ok && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="answer" value="setujui" variant="outline" aria-disabled={pending}>Setujui</Button>
          <Button type="submit" name="answer" value="tolak" variant="outline" aria-disabled={pending}>Tolak</Button>
        </div>
      )}
      <FormNotice answer={state} />
    </form>
  );
}
