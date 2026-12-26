"use client";
// The idempotency key of a form: one per mount, so a second press sends the same key and the server gives the stored answer instead of
// doing the work twice (lib/command.ts). The caller remounts it with key={state.n}: every known answer, a refusal too, moves n and draws a
// new key; an unknown outcome keeps n, so the next press is a retry of the same submission (HYG-AUDIT-22).
import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useHeldWhile } from "./one-send";

/** The key of a form that can be closed and opened again: kept where the answer is kept (`n` of it), given to <Key value>. */
export function useKey(n: number) {
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  return key.id;
}

export function Key({ value }: { value?: string }) {
  const [k] = useState(() => crypto.randomUUID());
  const own = useRef<HTMLInputElement>(null);
  useHeldWhile(useFormStatus().pending, own); // also for a form whose button stands outside it
  return <input ref={own} type="hidden" name="key" value={value ?? k} />;
}
