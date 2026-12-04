"use client";
// Forms of Staf & Undangan and Pengguna & Akses (UX-3). Each submits one server action
// and shows its message (10 State Copy Patterns: short past tense on success).
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { useActionState, useState } from "react";
import { Button } from "../../../components/ui/button";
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
  endMembershipAction,
  inviteAction,
  removeRoleAction,
  revokeSessionAction,
} from "../../../modules/org/staff/actions";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { ConfirmSubmit } from "../kasir/confirm";

function Message({ state }: { state: ActionState }) {
  if (state.error) return <p role="alert" className="m-0 text-[var(--danger)]">{state.error}</p>;
  if (state.ok) return <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{state.ok}</p>;
  return null;
}

const field = "grid min-w-0 gap-1.5";
const input = FIELD_INPUT;

export function InviteSheet({ roles, branches, ctx }: { roles: { value: string; label: string; branch: boolean }[]; branches: { id: string; name: string }[]; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(inviteAction, {});
  const [copied, setCopied] = useState(false);
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button>Undang</Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Undang Staf</DrawerTitle>
          <DrawerDescription>Staf membuat kata sandinya sendiri dari tautan undangan.</DrawerDescription>
        </DrawerHeader>
        <form action={action} className="grid max-h-[60vh] gap-4 overflow-y-auto px-4">
          <ContextFields ctx={ctx} />
          <label className={field}>
            <span className="font-semibold">Nama</span>
            <FormInput lock="letters" name="name" required minLength={2} maxLength={120} placeholder="Masukkan nama lengkap staf" autoComplete="off" />
          </label>
          <label className={field}>
            <span className="font-semibold">Email</span>
            <input className={input} name="email" type="email" required placeholder="Contoh: staf@klinik.id" autoComplete="off" />
          </label>
          <fieldset className="m-0 grid gap-1 border-0 p-0">
            <legend className="mb-1 font-semibold">Peran</legend>
            {roles.map((r) => (
              <label key={r.value} className="flex min-h-[var(--target)] items-center gap-3">
                <input type="checkbox" name="roles" value={r.value} className="size-5" />
                {r.label}
              </label>
            ))}
          </fieldset>
          <fieldset className="m-0 grid gap-1 border-0 p-0">
            <legend className="mb-1 font-semibold">Cabang (untuk peran cabang)</legend>
            {branches.map((b) => (
              <label key={b.id} className="flex min-h-[var(--target)] items-center gap-3">
                <input type="checkbox" name="branches" value={b.id} className="size-5" />
                {b.name}
              </label>
            ))}
          </fieldset>
          <Message state={state} />
          {state.link && (
            <div className="grid gap-2">
              <p className="m-0 text-[0.94rem] text-[var(--label-2)]">
                Kirim tautan ini langsung ke orangnya (misalnya lewat WhatsApp). Tautan hanya bisa dipakai sekali untuk email yang diundang dan berlaku 7 hari.
              </p>
              <input className={`${input} font-mono text-[0.82rem]`} readOnly value={state.link} aria-label="Tautan undangan" />
              <Button
                type="button"
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(state.link!);
                  setCopied(true);
                }}
              >
                {copied ? "Tautan disalin" : "Salin Tautan"}
              </Button>
            </div>
          )}
          <DrawerFooter className="px-0">
            <Button type="submit" size="lg" aria-disabled={pending}>
              {pending ? "Menyimpan…" : "Buat Undangan"}
            </Button>
            <DrawerClose asChild>
              <Button variant="plain" type="button">Tutup</Button>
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
      <ConfirmSubmit key={state.n ?? 0} label="Batalkan" variant="plain" pending={pending}
        ask={`Batalkan undangan untuk ${name}? Tautannya tidak bisa dipakai lagi; untuk mengundang lagi perlu undangan baru.`} />
      <Message state={state} />
    </form>
  );
}

export function RevokeSession({ staffId, sessionId, label, ask, ctx }: { staffId: string; sessionId?: string; label: string; ask: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(revokeSessionAction, {});
  return (
    <form action={action} className="grid gap-1">
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="session" value={sessionId ?? ""} />
      <Key key={`k${state.n ?? 0}`} />
      <ConfirmSubmit key={state.n ?? 0} label={label} pending={pending} ask={ask} />
      <Message state={state} />
    </form>
  );
}

// UI-5 destructive confirm (audit E2-12): the first click only asks; removing a role also ends that role's sessions.
export function RemoveRole({ staffId, role, label, ctx }: { staffId: string; role: string; label: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(removeRoleAction, {});
  const [confirm, setConfirm] = useState(false);
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="role" value={role} />
      {confirm ? (
        <>
          <p className="m-0">{`Cabut peran ${label}? Staf ini keluar dari sesi dengan peran itu.`}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="plain" onClick={() => setConfirm(false)}>Batal</Button>
            <Button type="submit" variant="destructive" aria-disabled={pending}>Cabut Peran</Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="plain" onClick={() => setConfirm(true)}>{`Cabut ${label}`}</Button>
      )}
      <Message state={state} />
    </form>
  );
}

export function EndMembership({ staffId, ctx }: { staffId: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(endMembershipAction, {});
  const [confirm, setConfirm] = useState(false);
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      {confirm ? (
        <>
          <p className="m-0">Akhiri keanggotaan? Semua sesi staf ini dicabut dan riwayatnya tetap tersimpan.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="plain" onClick={() => setConfirm(false)}>Batal</Button>
            <Button type="submit" variant="destructive" aria-disabled={pending}>Akhiri Keanggotaan</Button>
          </div>
        </>
      ) : (
        <>
          <p className="m-0 text-sm text-[var(--label-2)]">Akses dicabut; riwayat klinis dan komisi tetap tersimpan.</p>
          <Button type="button" variant="outline" onClick={() => setConfirm(true)} className="justify-self-start text-destructive">Akhiri Keanggotaan</Button>
        </>
      )}
      <Message state={state} />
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
        <ConfirmSubmit key={state.n ?? 0} label={`Akhiri ${label}`} variant="plain" pending={pending}
          ask={`Akhiri tugas ${label} untuk ${name}? Semua sesi ${name} ikut dicabut; ia perlu masuk lagi.`} />
      ) : (
        <Button type="submit" variant="secondary" aria-disabled={pending}>{`Tugaskan ${label}`}</Button>
      )}
      <Message state={state} />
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
  const [state, action, pending] = useActionState<ActionState, FormData>(assignRoleAction, {});
  const [role, setRole] = useState("");
  const pick = roles.find((r) => r.value === role);
  const have = held.find((h) => h.role === role);
  const asks = roles.some((r) => r.request);
  const request = Boolean(pick?.request && !have);
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button variant="secondary" className="justify-self-start">Ubah Peran</Button>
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
            <span className="font-semibold">Peran</span>
            <FormSelect
              name="role"
              value={role}
              onValueChange={setRole}
              required
              placeholder="Pilih peran"
              options={roles.map((r) => ({
                value: r.value,
                label: r.label,
                hint: held.some((h) => h.role === r.value) ? "Sudah dimiliki" : r.request ? "Perlu persetujuan Owner" : undefined,
              }))}
            />
          </label>
          {request && (
            <p className="m-0 text-sm text-[var(--label-2)]">
              Admin Pusat tidak menetapkan peran ini sendiri (IAM-11). Permintaan masuk ke Owner di Staf › Permintaan Peran; peran aktif setelah Owner menyetujui.
            </p>
          )}
          {pick?.branch && (
            <fieldset className="m-0 grid gap-1 border-0 p-0">
              <legend className="mb-1 font-semibold">Cabang</legend>
              {request && <p className="m-0 text-sm text-[var(--label-2)]">Permintaan belum menyimpan cabang: setelah menyetujui, Owner yang menetapkan cabangnya lewat Ubah Peran.</p>}
              {branches.map((b) => {
                const on = have?.branchIds.includes(b.id) ?? false;
                return (
                  <label key={b.id} className="flex min-h-[var(--target)] items-center gap-3">
                    <input type="checkbox" name="branches" value={b.id} className="size-5" defaultChecked={on} disabled={on} />
                    {b.name}{on ? " (sudah)" : ""}
                  </label>
                );
              })}
            </fieldset>
          )}
          <Message state={state} />
          <DrawerFooter className="px-0">
            <Button type="submit" size="lg" aria-disabled={pending}>
              {pending ? "Menyimpan…" : have ? "Tambah Cabang" : request ? "Ajukan ke Owner" : "Tambah Peran"}
            </Button>
            <DrawerClose asChild>
              <Button variant="plain" type="button">Tutup</Button>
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
          <Button type="submit" name="answer" value="setujui" aria-disabled={pending}>Setujui</Button>
          <Button type="submit" name="answer" value="tolak" variant="plain" aria-disabled={pending}>Tolak</Button>
        </div>
      )}
      <Message state={state} />
    </form>
  );
}
