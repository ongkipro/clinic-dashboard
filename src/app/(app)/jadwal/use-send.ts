"use client";

import { startTransition, useActionState } from "react";
import type { JadwalState } from "./actions";

type Action = (prev: JadwalState, f: FormData) => Promise<JadwalState>;

// The action's state and the form's props. `n` counts the known answers.
export function useSend(action: Action) {
  const [s, act, pending] = useActionState<JadwalState, FormData>(action, {});
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    startTransition(() => act(f));
  };
  return { s, pending, n: s.n ?? 0, act, onSubmit };
}
