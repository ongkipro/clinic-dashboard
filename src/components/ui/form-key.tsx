"use client";
// The idempotency key of a form: one per mount, so a second press sends the same key and the server gives the stored answer instead of
// doing the work twice (lib/command.ts). The caller remounts it with key={state.n}: every known answer, a refusal too, moves n and draws a
// new key; an unknown outcome keeps n, so the next press is a retry of the same submission (HYG-AUDIT-22).
import { useState } from "react";

export function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
