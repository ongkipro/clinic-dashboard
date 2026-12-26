"use client";
// The way out of a sign-in step (enrolment, lock screen): ends this surface's session through
// its existing sign-out endpoint, which stays open to a locked or not-yet-enrolled session
// (src/auth/server.ts LOCK_EXEMPT_PATHS), then opens the sign-in screen with a full load.
import { LogOut } from "lucide-react";
import { useState } from "react";
import { callAuth } from "./client";
import { forgetWay } from "./masuk/way";
import s from "./auth.module.css";

export function SignOutLink({ base, to = "/masuk", label = "Keluar", prompt, ask }: { base?: string; to?: string; label?: string; prompt?: string; /** what is lost by going; asked first */ ask?: string }) {
  const [state, setState] = useState<"idle" | "ask" | "busy" | "failed">("idle");
  async function leave() {
    if (state === "busy") return;
    setState("busy");
    const r = await callAuth("/sign-out", {}, base);
    if (!r.ok) return setState("failed");
    forgetWay(); // the next person starts at their own home
    window.location.replace(to);
  }
  if (state === "ask") {
    return (
      <div className={s.group} role="group" aria-label="Keluar dan ganti pengguna">
        <p className={s.question} role="alert">{ask}</p>
        <div className={s.rowActions}>
          <button type="button" className={s.secondaryButton} onClick={() => setState("idle")} autoFocus>
            Kembali
          </button>
          <button type="button" className={s.destructive} onClick={leave}>
            Keluar
          </button>
        </div>
      </div>
    );
  }
  return (
    <>
      {state === "failed" && (
        <p className={s.error} role="alert">
          Belum dapat keluar. Periksa koneksi lalu coba lagi.
        </p>
      )}
      <div className={s.exit}>
        {prompt && <span className={s.lead}>{prompt}</span>}
        <button
          type="button"
          className={prompt ? s.secondary : s.secondaryButton} // alone it is the screen's action, after a question a quiet link
          aria-disabled={state === "busy"}
          onClick={() => (ask ? setState("ask") : void leave())}
        >
          <LogOut aria-hidden="true" />
          {state === "busy" ? "Keluar…" : label}
        </button>
      </div>
    </>
  );
}
