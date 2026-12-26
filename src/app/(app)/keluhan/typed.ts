"use client";
// What was typed in a Keluhan, Insiden or Logbook form survives a refusal. React resets a form after every action, to the fields' defaults:
// `typed` gives the refused submission back as those defaults, and a saved answer gives the first ones. The server never gets it back.
import { useActionState } from "react";
import { useAnnounce } from "../../../components/ui/announcer";

// A step that takes its own button away says its answer under the page title (Announcer), else nothing confirms the save.
export function useSaid<S extends { ok?: string }>(run: (p: S, f: FormData) => Promise<S>) {
  const say = useAnnounce();
  return async (p: S, f: FormData) => {
    const answer = await run(p, f);
    if (answer.ok) say(answer.ok);
    return answer;
  };
}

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
