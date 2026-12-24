"use client";
// Kurangi transparansi switch (HYG-NAV-1): the shared shadcn Switch (role="switch", keyboard), applied at once.
// The value lives in localStorage (useSyncExternalStore: the server renders "off", the client reads the device value).
import { useId, useSyncExternalStore } from "react";
import { FormRow } from "../../../../components/templates/form-page";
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
    <FormRow label="Kurangi transparansi" help="Bilah tab dan bilah atas tampil putih penuh, tanpa efek kaca." htmlFor={id}>
      <div className="flex min-h-[var(--target)] items-center gap-3 min-[700px]:justify-end">
        <span aria-hidden="true" className="text-sm text-muted-foreground max-[699px]:order-1">{on ? "Nyala" : "Mati"}</span>
        <Switch id={id} checked={on}
          onCheckedChange={(v) => { writeReduce(localStorage, document.documentElement, v); listeners.forEach((l) => l()); }} />
      </div>
    </FormRow>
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
  return on === null ? null : <p className="m-0 text-sm text-muted-foreground min-[700px]:text-right">{on ? "Aktif" : "Tidak aktif"}</p>;
}
