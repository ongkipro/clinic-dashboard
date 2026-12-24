"use client";
// Forms of Staf & Undangan and Pengguna & Akses (UX-3). Each submits one server action
// and shows its message (10 State Copy Patterns: short past tense on success).
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { UserPlus } from "lucide-react";
import { useActionState, useState } from "react";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { SubmitButton } from "../../../components/ui/submit-button";
import { FormNotice } from "../../../components/ui/form-notice";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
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
  removeRoleAction,
  revokeSessionAction,
} from "../../../modules/org/staff/actions";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { ConfirmSubmit } from "../kasir/confirm";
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

export function InviteSheet({ roles, branches, ctx }: { roles: { value: string; label: string; branch: boolean; hint?: string }[]; branches: { id: string; name: string }[]; ctx: RenderedContext }) {
  const [{ answer: state, typed }, action] = useKept<ActionState>(inviteAction);
  const [copied, setCopied] = useState<string>(); // the link that was copied: the next invitation has another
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
        <form action={action} className="grid max-h-[60vh] gap-4 overflow-y-auto px-4">
          <ContextFields ctx={ctx} />
          <label className={field}>
            <span className={FIELD_LABEL}>Nama</span>
            <FormInput lock="letters" name="name" defaultValue={typedText(typed, "name")} required minLength={2} maxLength={120} placeholder="Masukkan nama lengkap staf" autoComplete="off" />
          </label>
          <label className={field}>
            <span className={FIELD_LABEL}>Email</span>
            <input className={input} name="email" type="email" defaultValue={typedText(typed, "email")} required placeholder="Contoh: staf@klinik.id" autoComplete="off" />
          </label>
          <fieldset className="m-0 grid gap-1 border-0 p-0">
            <legend className={`mb-1 ${FIELD_LABEL}`}>Peran</legend>
            {roles.map((r) => (
              <label key={r.value} className="flex min-h-[var(--target)] items-start gap-3 py-1">
                <input type="checkbox" name="roles" value={r.value} defaultChecked={typed?.getAll("roles").includes(r.value) ?? false} className="mt-0.5 size-5 shrink-0" />
                <span className="grid min-w-0">
                  {r.label}
                  {r.hint && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.hint}</span>}
                </span>
              </label>
            ))}
          </fieldset>
          <fieldset className="m-0 grid gap-1 border-0 p-0">
            <legend className={`mb-1 ${FIELD_LABEL}`}>Cabang (untuk peran cabang)</legend>
            {branches.map((b) => (
              <label key={b.id} className="flex min-h-[var(--target)] items-center gap-3">
                <input type="checkbox" name="branches" value={b.id} defaultChecked={typed?.getAll("branches").includes(b.id) ?? branches.length === 1} className="size-5" />
                {b.name}
              </label>
            ))}
          </fieldset>
          <FormNotice answer={state} />
          {state.link && (
            <div className="grid gap-2">
              <p className="m-0 text-sm text-muted-foreground">
                Kirim tautan ini langsung ke orangnya (misalnya lewat WhatsApp). Tautan hanya bisa dipakai sekali untuk email yang diundang dan berlaku 7 hari.
              </p>
              <input className={`${input} font-mono pointer-fine:text-[0.82rem]`} readOnly value={state.link} aria-label="Tautan undangan" />
              <Button
                type="button"
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(state.link!);
                  setCopied(state.link);
                }}
              >
                {copied === state.link ? "Tautan disalin" : "Salin Tautan"}
              </Button>
            </div>
          )}
          <DrawerFooter className="px-0">
            <SubmitButton size="lg">Buat Undangan</SubmitButton>
            <DrawerClose asChild>
              <Button variant="outline" type="button">Tutup</Button>
            </DrawerClose>
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  );
}

// HYG-AUDIT-49 (2): the one-click destructive controls ask first (kasir ConfirmSubmit: the first press asks, "Ya, …" posts, Batal goes
// back). The answer's n remounts the control, which closes the question.
// m3: these session commands are keyed. Key is minted per mount and remounted when n moves (every known answer); an unknown outcome keeps
// n, so a retry re-sends the same key and the action replays instead of running twice.
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export function CancelInvite({ id, name, ctx }: { id: string; name: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(cancelInviteAction, {});
  return (
    <form action={action} className="grid gap-1" aria-label={`Batalkan undangan ${name}`}>
      <input type="hidden" name="id" value={id} />
      <ContextFields ctx={ctx} />
      <Key key={`k${state.n ?? 0}`} />
      <ConfirmSubmit key={state.n ?? 0} label="Batalkan" variant="ghost" pending={pending}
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
      <ConfirmSubmit key={state.n ?? 0} label={label} variant={quiet ? "ghost" : "destructive"} pending={pending} ask={ask} />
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
            <div data-slot="left-work" className="grid gap-1 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm text-warning [overflow-wrap:anywhere]">
              <p className="m-0 font-medium">Yang perlu dibagi ke rekan lain:</p>
              <ul className="m-0 grid list-disc gap-0.5 pl-5">{lines.map((x) => <li key={x}>{x}</li>)}</ul>
              <p className="m-0">Tidak ada yang dibatalkan. Manajer cabang mendapat pemberitahuan.</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirm(false)}>Batal</Button>
            <Button type="submit" variant="destructive" aria-disabled={pending}>{at ? "Cabut Cabang" : "Cabut Peran"}</Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="ghost" onClick={() => setConfirm(true)}>{`Cabut ${label}`}</Button>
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
        <ConfirmSubmit key={state.n ?? 0} label={`Akhiri ${label}`} variant="ghost" pending={pending}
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
        <form action={action} className="grid max-h-[60vh] gap-4 overflow-y-auto px-4">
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
              {request && <p className="m-0 text-sm text-muted-foreground">Permintaan belum menyimpan cabang: setelah menyetujui, Owner yang menetapkan cabangnya lewat Ubah Peran.</p>}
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
          <DrawerFooter className="px-0">
            <SubmitButton size="lg">{have ? "Tambah Cabang" : request ? "Ajukan ke Owner" : "Tambah Peran"}</SubmitButton>
            <DrawerClose asChild>
              <Button variant="outline" type="button">Tutup</Button>
            </DrawerClose>
          </DrawerFooter>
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
          <Button type="submit" name="answer" value="tolak" variant="ghost" aria-disabled={pending}>Tolak</Button>
        </div>
      )}
      <FormNotice answer={state} />
    </form>
  );
}
