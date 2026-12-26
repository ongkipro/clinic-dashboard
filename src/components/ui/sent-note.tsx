"use client";
import { useSyncExternalStore } from "react";
import { justSent } from "./just-sent";

const never = () => () => {};
/** The second line of an error state, only after a form was sent (just-sent.ts). */
export function SentNote({ className }: { className?: string }) {
  return useSyncExternalStore(never, justSent, () => false) && <p className={className}>Yang baru Anda kirim mungkin sudah tersimpan. Periksa dulu sebelum mengulang.</p>;
}
