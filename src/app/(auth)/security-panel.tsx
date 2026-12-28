"use client";
// Profil & Keamanan (19 §2.16, DEC-033), shared by the clinic app (/saya/keamanan) and the
// vendor console (/vendor/keamanan): change password, the authenticator (set up, replace
// or turn off, new backup codes) and active sessions. Calls this surface's auth API; ending
// another session goes through `endSession` (a Server Action on the app host, the console
// JSON route on the vendor host), one call per session also for "Keluarkan Semua". Raw server messages are never shown (client.ts).
import { useEffect, useRef, useState } from "react";
import { EnrolForm } from "./aktifkan-2fa/enrol-form";
import { callAuth, recoveryCode } from "./client";
import { RecoveryCodes } from "./codes";
import { Disclosure } from "../../components/ui/disclosure";
import { FormInput } from "../../components/ui/form-input";
import { StatusBadge } from "../../components/ui/status-badge";
import { PasswordInput } from "./password-input";
import s from "./auth.module.css";

// `since` is formatted on the server by the caller with `sessionSince` (./session-since.ts).
export type SessionView = { id: string; device: string; ip: string | null; since: string; current: boolean };

type Props = {
  base?: string; // auth API of this surface
  here: string; // this page, to reload after a change
  enrolPath: string; // the enrolment screen for a TOTP-required account
  email: string;
  totpEnabled: boolean;
  totpRequired: boolean;
  sessions: SessionView[];
  endSession: (id: string) => Promise<boolean>;
  lead?: React.ReactNode; // a card of the page before these (Profil); then the sessions stand beside the others on a wide page
};

function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [ok, setOk] = useState<string>();
  async function run(fn: () => Promise<string | undefined | { ok: string }>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setOk(undefined);
    const r = await fn();
    setBusy(false);
    if (typeof r === "string") setError(r);
    else if (r) setOk(r.ok);
  }
  function clear() {
    setError(undefined);
    setOk(undefined);
  }
  return { busy, error, ok, run, clear };
}

function Alerts({ error, ok }: { error?: string; ok?: string }) {
  return (
    <>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {ok && (
        <p className={s.success} role="status">
          {ok}
        </p>
      )}
    </>
  );
}

// Focus follows a form that opens on demand: to its first field (to Batal in a question without fields), and back to the button that opened it,
// or to the answer where that button is gone.
function useFormFocus<T extends HTMLElement>(open: boolean) {
  const form = useRef<T>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) (form.current?.querySelector<HTMLElement>("input:not([hidden])") ?? form.current?.querySelector<HTMLElement>("button[type=button]"))?.focus();
    else if (wasOpen.current) (opener.current ?? answer.current)?.focus();
    wasOpen.current = open;
  }, [open]);
  return { form, opener, answer };
}

// One thing to change: a row with its button; the form opens on demand and closes when it is done or cancelled, so no password
// field stands open.
function ActionRow({
  id,
  title,
  help,
  label,
  busyLabel,
  danger,
  done,
  submit,
  after,
  children,
}: {
  id: string; // of the heading that names the form: this row's, or the section's when there is no `title`
  title?: string;
  help: string;
  label: string;
  busyLabel: string;
  danger?: boolean;
  done?: boolean; // nothing left to do: no button any more
  submit: (f: FormData) => Promise<string | undefined | { ok: string }>;
  after?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const b = useBusy();
  const [open, setOpen] = useState(false);
  const { form, opener, answer } = useFormFocus<HTMLFormElement>(open);
  function toggle(next: boolean) {
    if (b.busy) return;
    b.clear();
    setOpen(next);
  }
  return (
    <div className={s.sessionRow}>
      <div className={s.sessionText}>
        {title && (
          <h3 id={id} className={s.sessionTitle}>
            {title}
          </h3>
        )}
        <p className={s.help}>{help}</p>
      </div>
      {!open && !done && (
        <button ref={opener} type="button" className={s.secondaryButton} onClick={() => toggle(true)}>
          {label}
        </button>
      )}
      {open ? (
        <form
          ref={form}
          method="post"
          className={s.rowForm}
          aria-labelledby={id}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            b.run(async () => {
              const r = await submit(f);
              if (r && typeof r !== "string") setOpen(false);
              return r;
            });
          }}
        >
          <Alerts error={b.error} />
          {children}
          <div className={s.rowActions}>
            <button className={s.secondaryButton} type="button" aria-disabled={b.busy} onClick={() => toggle(false)}>
              Batal
            </button>
            <button className={danger ? s.destructive : s.primary} type="submit" aria-disabled={b.busy}>
              {b.busy ? busyLabel : label}
            </button>
          </div>
        </form>
      ) : (
        (b.ok || after) && (
          <div ref={answer} tabIndex={-1} className={s.rowForm}>
            <Alerts ok={b.ok} />
            {after}
          </div>
        )
      )}
    </div>
  );
}

// Password and current code: what the auth API asks for before it changes the authenticator or the recovery codes. Without the old phone one
// unused recovery code does (src/auth/server.ts POSSESSION_PATHS).
function PasswordAndCode({ prefix }: { prefix: string }) {
  const [lost, setLost] = useState(false);
  return (
    <>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${prefix}Password`}>
          Kata sandi
        </label>
        <PasswordInput id={`${prefix}Password`} name="password" autoComplete="current-password" placeholder="Masukkan kata sandi" required />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${prefix}Code`}>
          {lost ? "Kode cadangan yang belum dipakai" : "Kode autentikator"}
        </label>
        {lost ? (
          <input key="lost" className={`${s.input} ${s.codeShort}`} id={`${prefix}Code`} name="code" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="aB3dE-7fGh2" required autoFocus />
        ) : (
          <FormInput
            key="totp"
            unstyled
            lock="digitCode"
            maxLength={6}
            className={`${s.input} ${s.codeShort}`}
            id={`${prefix}Code`}
            name="code"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            placeholder="6 digit"
            required
          />
        )}
        <button type="button" className={`${s.secondary} ${s.start}`} onClick={() => setLost(!lost)}>
          {lost ? "Pakai kode autentikator" : "Ponsel lama tidak ada? Pakai kode cadangan"}
        </button>
      </div>
    </>
  );
}

const proof = (f: FormData) => {
  const typed = String(f.get("code") ?? "").replace(/\s/g, "");
  return { password: f.get("password"), code: /^\d{6}$/.test(typed) ? typed : recoveryCode(typed) };
};

function PasswordSection({ base, email, onChanged }: { base?: string; email: string; onChanged: () => void }) {
  return (
    <section aria-labelledby="sandi" className={s.section}>
      <h2 id="sandi" className={s.heading}>
        Kata Sandi
      </h2>
      <div className={s.sessions}>
        <ActionRow
          id="sandi"
          help="Setelah diubah, sesi di perangkat lain dikeluarkan."
          label="Ubah Kata Sandi"
          busyLabel="Menyimpan…"
          submit={async (f) => {
            if (f.get("newPassword") !== f.get("confirm")) return "Kedua kata sandi baru tidak sama.";
            const r = await callAuth("/change-password", { currentPassword: f.get("currentPassword"), newPassword: f.get("newPassword") }, base);
            if (!r.ok) return r.message;
            onChanged();
            return { ok: "Kata sandi diubah. Sesi di perangkat lain sudah dikeluarkan." };
          }}
        >
          <input type="email" value={email} readOnly hidden autoComplete="username" />
          <div className={s.field}>
            <label className={s.label} htmlFor="currentPassword">
              Kata sandi sekarang
            </label>
            <PasswordInput id="currentPassword" name="currentPassword" autoComplete="current-password" placeholder="Masukkan kata sandi sekarang" required />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="newPassword">
              Kata sandi baru
            </label>
            <PasswordInput id="newPassword" name="newPassword" autoComplete="new-password" placeholder="Masukkan kata sandi baru" minLength={15} maxLength={128} required />
            <p className={s.help}>Minimal 15 karakter. Boleh berupa beberapa kata.</p>
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="confirm">
              Ulangi kata sandi baru
            </label>
            <PasswordInput id="confirm" name="confirm" autoComplete="new-password" placeholder="Ulangi kata sandi baru" required />
          </div>
        </ActionRow>
      </div>
    </section>
  );
}

function TotpSection({ base, here, enrolPath, totpEnabled, totpRequired }: Omit<Props, "email" | "sessions" | "endSession">) {
  const [backup, setBackup] = useState<string[]>();
  const [enrolling, setEnrolling] = useState(false);
  const { form, opener } = useFormFocus<HTMLDivElement>(enrolling);
  if (!totpEnabled) {
    return (
      <section aria-labelledby="dua-langkah" className={s.section}>
        <div className={s.headingRow}>
          <h2 id="dua-langkah" className={s.heading}>
            Verifikasi Dua Langkah
          </h2>
          <StatusBadge tone="warning">Belum aktif</StatusBadge>
        </div>
        {enrolling ? (
          <div ref={form} className={s.section}>
            <EnrolForm base={base} home={here} />
            <button type="button" className={s.secondaryButton} onClick={() => setEnrolling(false)}>
              Batal
            </button>
          </div>
        ) : (
          <div className={s.sessions}>
            <div className={s.sessionRow}>
              <div className={s.sessionText}>
                <p className={s.help}>Pasang aplikasi autentikator agar akun tidak bisa dibuka hanya dengan kata sandi.</p>
              </div>
              <button ref={opener} type="button" className={s.secondaryButton} onClick={() => setEnrolling(true)}>
                Pasang Autentikator
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }
  const swap = totpRequired ? "Ganti Autentikator" : "Matikan Autentikator";
  return (
    <section aria-labelledby="dua-langkah" className={s.section}>
      <div className={s.headingRow}>
        <h2 id="dua-langkah" className={s.heading}>
          Verifikasi Dua Langkah
        </h2>
        <StatusBadge tone="success">Aktif</StatusBadge>
      </div>
      <p className={s.help}>
        Memakai aplikasi autentikator.{totpRequired ? " Akun Anda wajib memakainya, jadi autentikator hanya bisa diganti, tidak dimatikan." : ""}
      </p>
      <div className={s.sessions}>
        <ActionRow
          id="kode-cadangan"
          title="Kode cadangan"
          help="Untuk masuk saat ponsel Anda tidak ada. Membuat kode baru membatalkan semua kode lama."
          label="Buat Kode Cadangan Baru"
          busyLabel="Membuat…"
          submit={async (f) => {
            const r = await callAuth("/two-factor/generate-backup-codes", proof(f), base);
            if (!r.ok) return r.message;
            setBackup((r.data.backupCodes as string[]) ?? []);
            return { ok: "Kode cadangan baru dibuat. Kode lama tidak berlaku lagi." };
          }}
          after={
            backup && (
              <>
                <RecoveryCodes codes={backup} />
                <p className={s.help}>Simpan di tempat aman sebelum meninggalkan halaman ini. Setiap kode hanya bisa dipakai sekali.</p>
              </>
            )
          }
        >
          <PasswordAndCode prefix="codes" />
        </ActionRow>
        <ActionRow
          id="ganti-autentikator"
          title={totpRequired ? "Ganti autentikator" : "Matikan autentikator"}
          help={
            totpRequired
              ? "Untuk ponsel baru: masukkan kata sandi dan kode dari autentikator lama atau satu kode cadangan, lalu pasang autentikator baru."
              : "Masukkan kata sandi dan kode dari autentikator untuk mematikannya."
          }
          label={swap}
          busyLabel="Memeriksa…"
          danger={!totpRequired}
          submit={async (f) => {
            const r = await callAuth("/two-factor/disable", proof(f), base);
            if (!r.ok) return r.message;
            // The session changed (new cookie): a full load. A required role goes straight
            // to enrolment of the new authenticator.
            window.location.replace(totpRequired ? enrolPath : here);
            return undefined;
          }}
        >
          <PasswordAndCode prefix="off" />
        </ActionRow>
      </div>
    </section>
  );
}

const SHOWN = 4; // other sessions before "Tampilkan … lainnya"

// An ended session keeps its row and says so where its button was: no other "Keluarkan" moves under a second press.
function SessionsSection({ sessions, endSession }: Pick<Props, "sessions" | "endSession">) {
  const [ended, setEnded] = useState<string[]>([]);
  const [last, setLast] = useState<string>(); // ended with its own button: the focus goes to its answer
  const b = useBusy();
  // This device first; the others keep their order, newest first.
  const others = sessions.filter((x) => !x.current);
  const left = others.filter((x) => !ended.includes(x.id));
  const row = (x: SessionView) => (
    <li key={x.id} className={s.sessionRow}>
      <div className={s.sessionText}>
        <p className={s.sessionTitle}>
          {x.device}
          {x.current && <span className={s.badge}>Perangkat ini</span>}
        </p>
        <p className={s.help}>
          Masuk {x.since}
          {x.ip ? ` · ${x.ip}` : ""}
        </p>
      </div>
      {!x.current &&
        (ended.includes(x.id) ? (
          <span ref={(el) => { if (el && last === x.id) el.focus(); }} tabIndex={-1} className={s.ended}>
            Dikeluarkan
          </span>
        ) : (
          <button
            type="button"
            className={s.quietButton}
            aria-label={`Keluarkan ${x.device}, masuk ${x.since}`}
            aria-disabled={b.busy}
            onClick={() =>
              b.run(async () => {
                if (!(await endSession(x.id).catch(() => false))) return "Sesi belum dapat dikeluarkan. Coba Lagi.";
                setLast(x.id);
                setEnded((e) => [...e, x.id]);
                return undefined;
              })
            }
          >
            Keluarkan
          </button>
        ))}
    </li>
  );
  return (
    <section aria-labelledby="sesi" className={s.section}>
      <h2 id="sesi" className={s.heading}>
        Sesi Aktif
      </h2>
      <Alerts error={b.error} />
      <div className={s.sessions}>
        <ul className={s.sessionList}>{sessions.filter((x) => x.current).map(row)}</ul>
        {others.length > 1 && (
          <ActionRow
            id="sesi-lain"
            title="Perangkat lain"
            help={left.length === 0 ? "Semua perangkat lain sudah dikeluarkan." : `${left.length} sesi masih masuk. Bila ada yang bukan Anda, keluarkan semua lalu ubah kata sandi.`}
            label="Keluarkan Semua"
            busyLabel="Mengeluarkan…"
            danger
            done={left.length === 0}
            submit={async () => {
              // one after the other: each is its own request, and what ended before a failure stays ended
              for (const x of left) {
                if (!(await endSession(x.id).catch(() => false))) return "Belum semua sesi dikeluarkan. Coba Lagi.";
                setEnded((e) => [...e, x.id]);
              }
              return { ok: "Semua perangkat lain dikeluarkan." };
            }}
          >
            <p className={s.question}>{`${left.length} sesi di perangkat lain akan berakhir. Perangkat ini tetap masuk.`}</p>
          </ActionRow>
        )}
        {others.length > 0 && <ul className={s.sessionList}>{others.slice(0, SHOWN).map(row)}</ul>}
        {others.length > SHOWN && (
          <Disclosure summary={`Tampilkan ${others.length - SHOWN} sesi lainnya`} className={s.moreSessions}>
            <ul className={s.sessionList}>{others.slice(SHOWN).map(row)}</ul>
          </Disclosure>
        )}
      </div>
    </section>
  );
}

export function SecurityPanel(p: Props) {
  // A changed password signs every other device out (src/auth/server.ts forces it), so the list below may not keep showing them.
  const [alone, setAlone] = useState(false);
  const account = (
    <>
      {p.lead}
      <PasswordSection base={p.base} email={p.email} onChanged={() => setAlone(true)} />
      <TotpSection base={p.base} here={p.here} enrolPath={p.enrolPath} totpEnabled={p.totpEnabled} totpRequired={p.totpRequired} />
    </>
  );
  const sessions = <SessionsSection sessions={alone ? p.sessions.filter((x) => x.current) : p.sessions} endSession={p.endSession} />;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-2">
      <div className={s.stack}>{account}</div>
      {sessions}
    </div>
  );
}
