"use client";
// The code that opens the Halaman Pasien (PR-70, VF-3). It is all a phone loads before the code, so it stands on plain elements: no picker, no
// sheet, no photo tool. Everything behind the code comes from opened.tsx.
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useTransition } from "react";
import type { OtpState } from "./labels";

export async function post<T>(payload: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await fetch("/api/v1/public/aftercare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const data = (await res.json().catch(() => null)) as T | null;
    return data && typeof data === "object" ? data : null;
  } catch {
    return null; // no connection: handled by the caller
  }
}
async function postCode(payload: { action: "send" | "verify"; token: string; code?: string }): Promise<OtpState> {
  const data = await post<OtpState>(payload);
  return data && typeof data.step === "string" ? data : { step: payload.action === "verify" ? "code" : "send", error: "Koneksi terputus. Coba lagi." };
}

const field = "min-h-[var(--target)] w-full max-w-[16rem] rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)] px-3 text-[1.25rem] tracking-[0.3em] tabular-nums";
export const button = "min-h-[max(var(--button-primary),var(--target))] w-full px-[min(1rem,3vw)] text-[1rem] font-semibold";
export const label = "text-[0.94rem] font-semibold";
const press = `${button} min-[700px]:w-auto min-[700px]:min-w-[16rem] min-[700px]:justify-self-start inline-flex cursor-pointer items-center justify-center rounded-[var(--radius-field)] transition-colors aria-disabled:cursor-default`;
const solid = `${press} bg-[var(--tint)] text-[var(--on-tint)] shadow-[var(--e-accent)] hover:bg-[var(--tint-pressed)] active:bg-[var(--tint-active)]`;
const soft = `${press} bg-[var(--support-fill)] text-tint-ink hover:bg-[var(--support-hover)] active:bg-[var(--support-active)]`;

export function Say({ error, message, blocked }: { error?: string; message?: string; blocked?: boolean }) {
  const box = "m-0 flex items-start gap-2 rounded-[var(--radius-field)] p-3";
  const icon = "mt-1 size-4 shrink-0";
  if (error) return <p role="alert" className={`${box} ${blocked ? "bg-[var(--warning-soft)] text-[var(--warning)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"}`}><TriangleAlert aria-hidden className={icon} />{error}</p>;
  if (message) return <p role="status" className={`${box} bg-[var(--success-soft)] text-[var(--success)]`}><CheckCircle2 aria-hidden className={icon} />{message}</p>;
  return null;
}

/** `by`: who gave the code that waits; `canSend`: a code can go out by WhatsApp. A link from the booking carries its code behind the #, which never reaches a server log. */
export function OtpFlow({ token, initial, maskedPhone, by, canSend }: { token: string; initial: "send" | "code"; maskedPhone: string | null; by: "staff" | "booking" | "whatsapp" | null; canSend: boolean }) {
  const router = useRouter();
  // each answer is stamped when it arrives; the page follows the latest of the two (review r1 P3-1: a resend after a wrong code must not keep showing the old error)
  const [sent, send, sending] = useActionState<OtpState>(async () => ({ ...(await postCode({ action: "send", token })), at: Date.now() }), { step: initial });
  const [checked, verify, verifying] = useActionState<OtpState, FormData>(
    async (_prev: OtpState, form: FormData) => ({ ...(await postCode({ action: "verify", token, code: String(form.get("code") ?? "") })), at: Date.now() }),
    { step: "code" },
  );
  const [, start] = useTransition();
  const tried = useRef(false);
  useEffect(() => {
    const code = /^#kode=(\d{6})$/.exec(window.location.hash)?.[1];
    if (!code || tried.current) return;
    tried.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    const form = new FormData();
    form.set("code", code);
    start(() => verify(form));
  }, [verify]);
  useEffect(() => { if (checked.step === "done") router.refresh(); }, [checked, router]);
  const latest = sent.at === undefined && checked.at === undefined ? null : (checked.at ?? 0) > (sent.at ?? 0) ? checked : sent;
  const step: "send" | "code" = latest === null || latest.step === "done" ? initial : latest.step;
  const blocked = Boolean(latest?.blocked);
  const notice = latest ?? { step: initial };
  const given = sent.at === undefined && by !== "whatsapp"; // the clinic told her the code

  if (blocked && sent !== latest) return <Say {...notice} />;
  if (step === "send" || blocked) {
    return (
      <form action={send} className="grid gap-4">
        <Say {...notice} />
        {canSend && !blocked ? (
          <>
            <p className="m-0 text-[var(--label-2)]">
              Untuk menjaga kerahasiaan, kami mengirim kode lewat WhatsApp{maskedPhone ? <> ke nomor <span className="whitespace-nowrap tabular-nums">{maskedPhone}</span></> : null}.
            </p>
            <button type="submit" className={solid} aria-disabled={sending}>{sending ? "Mengirim…" : "Kirim Kode"}</button>
          </>
        ) : <p className="m-0 text-[var(--label-2)]">Untuk membuka halaman ini lagi, minta tautan dan kode baru ke klinik.</p>}
      </form>
    );
  }
  return (
    <div className="grid gap-4">
      <form action={verify} className="grid gap-4">
        <Say {...notice} />
        <label htmlFor="code" className="text-[1rem] font-semibold">{given ? "Kode dari klinik" : "Kode dari WhatsApp"}</label>
        <input inputMode="numeric" onInput={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, ""); }} id="code" name="code" className={field} autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="000000" required aria-describedby="code-help" />
        <p id="code-help" className="m-0 text-[0.94rem] text-[var(--label-2)]">{given ? "6 angka yang diberikan klinik. Dipakai satu kali." : "6 angka, berlaku 5 menit."}</p>
        <button type="submit" className={solid} aria-disabled={verifying}>{verifying ? "Memeriksa…" : "Buka Halaman"}</button>
      </form>
      {canSend && <form action={send}><button type="submit" className={soft} aria-disabled={sending}>{sending ? "Mengirim…" : given ? "Kirim Kode lewat WhatsApp" : "Kirim Ulang Kode"}</button></form>}
    </div>
  );
}
