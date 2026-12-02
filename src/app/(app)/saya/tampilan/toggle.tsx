"use client";
// Kurangi transparansi switch (HYG-NAV-1): the shared shadcn Switch (role="switch", keyboard), applied at once.
// The value lives in localStorage (useSyncExternalStore: the server renders "off", the client reads the device value).
import { useId, useSyncExternalStore } from "react";
import { Switch } from "../../../../components/ui/switch";
import { readReduce, writeReduce } from "./prefs";

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function ReduceTransparency() {
  const id = useId();
  const on = useSyncExternalStore(subscribe, () => readReduce(localStorage), () => false);
  return (
    <label htmlFor={id} className="flex min-h-[var(--target)] min-w-0 items-center justify-between gap-3 px-4">
      <span className="grid min-w-0">
        <span className="font-medium">Kurangi transparansi</span>
        <span className="text-[0.88rem] text-[var(--label-2)]">Bilah tab dan bilah atas tampil putih penuh, tanpa efek kaca.</span>
      </span>
      <Switch id={id} checked={on}
        onCheckedChange={(v) => { writeReduce(localStorage, document.documentElement, v); listeners.forEach((l) => l()); }} />
    </label>
  );
}

// Whether the device asks for a preference now (prefers-contrast / prefers-reduced-motion); the server renders nothing.
export function MediaState({ query }: { query: string }) {
  const on = useSyncExternalStore(
    (l) => {
      const m = matchMedia(query);
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => matchMedia(query).matches,
    () => null,
  );
  return on === null ? null : <span className="shrink-0 text-[0.88rem] text-[var(--label-2)]">{on ? "Aktif" : "Tidak aktif"}</span>;
}
