"use client";
// What was typed in a Keluhan, Insiden or Logbook form survives a refusal. React resets a form after every action, to the fields' defaults:
// `typed` gives the refused submission back as those defaults, and a saved answer gives the first ones. The server never gets it back.
import { useActionState } from "react";

export function useTyped<S extends { error?: string; n?: number }>(run: (p: S, f: FormData) => Promise<S>) {
  const [{ answer, sent }, act, pending] = useActionState<{ answer: S; sent?: FormData }, FormData>(async (p, f) => {
    const answer = await run(p.answer, f);
    return { answer, sent: answer.error ? f : undefined };
  }, { answer: {} as S });
  const typed = (name: string, first = "") => {
    const v = sent?.get(name);
    return typeof v === "string" ? v : first;
  };
  return { s: answer, act, pending, typed, sent };
}
