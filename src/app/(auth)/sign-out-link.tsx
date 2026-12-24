"use client";
// The way out of a sign-in step (enrolment, lock screen): ends this surface's session through
// its existing sign-out endpoint, which stays open to a locked or not-yet-enrolled session
// (src/auth/server.ts LOCK_EXEMPT_PATHS), then opens the sign-in screen with a full load.
import { LogOut } from "lucide-react";
import { useState } from "react";
import { callAuth } from "./client";
import { forgetWay } from "./masuk/way";
import s from "./auth.module.css";

export function SignOutLink({ base, to = "/masuk", label = "Keluar", prompt }: { base?: string; to?: string; label?: string; prompt?: string }) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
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
          className={s.secondary}
          aria-disabled={state === "busy"}
          onClick={async () => {
            if (state === "busy") return;
            setState("busy");
            const r = await callAuth("/sign-out", {}, base);
            if (!r.ok) return setState("failed");
            forgetWay(); // the next person starts at their own home
            window.location.replace(to);
          }}
        >
          <LogOut aria-hidden="true" />
          {state === "busy" ? "Keluar…" : label}
        </button>
      </div>
    </>
  );
}
