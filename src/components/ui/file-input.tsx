"use client";
// A file input in Indonesian (system review L-UX4-D §3.1, UX4D-18): the browser's own control says "Choose File / No file chosen".
// The native input stays (sr-only, still focusable; it posts the file, and accept, required and capture keep working); a label
// styled as an outline button opens it, takes its focus ring and is a full touch target, and a line names the chosen file.
// React resets a form after its action, which empties a file input unless the form stops the reset (the import sheet does), so the
// line is read from the input again once a reset has run.
import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { buttonVariants } from "./button";

export const NO_FILE = "Belum ada berkas dipilih";
export const fileNames = (files: ArrayLike<{ name: string }> | null | undefined) => Array.from(files ?? [], (f) => f.name).join(", ");

export function FileInput({ id, className, onChange, ...props }: Omit<React.ComponentProps<"input">, "type" | "ref"> & { id: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [names, setNames] = useState("");
  useEffect(() => {
    const input = ref.current;
    const form = input?.form;
    if (!input || !form) return;
    const onReset = () => setTimeout(() => setNames(fileNames(input.files)));
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);
  return (
    <div className="relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <input {...props} ref={ref} id={id} type="file" className="peer sr-only"
        onChange={(e) => {
          setNames(fileNames(e.currentTarget.files));
          onChange?.(e);
        }} />
      <label htmlFor={id} className={cn(buttonVariants({ variant: "outline" }),
        "h-auto min-h-[var(--target)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:pointer-events-none peer-disabled:text-[var(--label-3)] peer-aria-invalid:border-destructive",
        className)}>
        Pilih Berkas
      </label>
      <span className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{names || NO_FILE}</span>
    </div>
  );
}
