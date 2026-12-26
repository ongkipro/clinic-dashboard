"use client";
// "Salin" beside the authenticator key and the backup codes (enrolment, security panel). The result shows on the button; when the
// browser refuses to copy, the way to do it by hand is said in plain sight.
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import s from "./auth.module.css";

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy selection copy when clipboard permission is unavailable.
  }
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let el: HTMLTextAreaElement | null = null;
  try {
    el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.className = s.srOnly;
    document.body.appendChild(el);
    el.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    if (el) {
      el.value = "";
      el.remove();
    }
    prevFocus?.focus();
  }
}

// `name`: the button's accessible name when `label` alone does not say what is copied; `said`: the spoken result.
export function CopyButton({ text, label, name, done, said }: { text: string; label: string; name?: string; done: string; said: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    if (!(await copyText(text))) return setState("failed");
    setState("done");
    timer.current = setTimeout(() => setState("idle"), 2000);
  }
  const Icon = state === "done" ? Check : Copy;
  return (
    <>
      <button type="button" className={s.copyButton} aria-label={name} onClick={copy}>
        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
        <span>{state === "done" ? done : label}</span>
      </button>
      <span className={state === "failed" ? s.copyNote : s.srOnly} role="status">
        {state === "failed" ? "Gagal menyalin otomatis. Pilih teks lalu salin secara manual." : state === "done" ? said : ""}
      </span>
    </>
  );
}
