"use client";
// One console write from a form: busy, the refusal beside the form, and a reload once it is saved (the server draws the record anew).
import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "./post";
import { Notice } from "../../../components/ui/notice";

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
  return { busy, run, setBusy, setError, alert: error ? <Notice tone="danger">{error}</Notice> : null };
}

/** For a page where something typed or shown elsewhere must stay: `refresh` in `after` draws the record anew without a reload, so every other form keeps
 *  its state. Not for a form whose one-time key is made once per page: that one needs the reload of usePost. A form that sends what it saw keeps that
 *  value itself, or a refresh would bring in another person's change unseen. */
export function usePostHere() {
  const router = useRouter();
  const p = usePost();
  return { ...p, refresh: () => { p.setBusy(false); router.refresh(); } };
}
