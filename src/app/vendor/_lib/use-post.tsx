"use client";
// One console write from a form: busy, the refusal beside the form, and a reload once it is saved (the server draws the record anew).
import { useState } from "react";
import { post } from "./post";
import s from "./console.module.css";

export function usePost() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(action: string, body: unknown, after?: (d: Record<string, unknown>) => void) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post(action, body);
    if (!r.ok) {
      setBusy(false);
      return setError(r.message);
    }
    if (after) after(r.data);
    else window.location.reload();
  }
  return { busy, run, setError, alert: error ? <p className={s.alert} role="alert">{error}</p> : null };
}
