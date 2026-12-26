"use client";
// "Salin Teks": plain text for a chat. The button says that it is copied; a browser that refuses shows the text itself, to copy by hand.
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./button";

export function CopyText({ text, name, label = "Salin Teks", size }: { text: string; name: string; label?: string; size?: "sm" | "icon" }) // icon: in a crowded row of buttons; the words are then its name and its tooltip; name: what is copied, for the accessible name
{
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
      timer.current = setTimeout(() => setState("idle"), 2000);
    } catch { // refused by the browser, or no clipboard outside https
      setState("failed");
    }
  };
  const icon = size === "icon";
  const Icon = state === "done" ? Check : Copy;
  return (
    <div className="grid min-w-0 justify-items-start gap-2 has-[textarea]:basis-full has-[textarea]:justify-items-stretch">
      <Button type="button" variant={icon ? "ghost" : "outline"} size={icon ? "icon-sm" : size === "sm" ? "sm" : undefined} title={icon ? label : undefined} aria-label={icon ? `${label} ${name}` : undefined} onClick={copy} className="justify-self-start">
        <Icon aria-hidden="true" />
        {/* both words share one place, so the button keeps its width */}
        {!icon && <span className="grid"><span className={state === "done" ? "invisible [grid-area:1/1]" : "[grid-area:1/1]"}>{label}<span className="sr-only">{` ${name}`}</span></span>{state === "done" && <span aria-hidden="true" className="[grid-area:1/1]">Tersalin</span>}</span>}
      </Button>
      <p role="status" className="m-0 text-xs text-muted-foreground empty:hidden data-[done]:sr-only" data-done={state === "done" || undefined}>
        {state === "done" ? `${name} tersalin.` : state === "failed" ? "Tidak bisa menyalin sendiri di perangkat ini. Pilih teks di bawah, lalu salin." : ""}
      </p>
      {state === "failed" && <textarea readOnly value={text} rows={8} aria-label={`Teks ${name}`} onFocus={(e) => e.currentTarget.select()} className="w-full min-w-0 rounded-md border border-input bg-background p-3 text-base text-foreground md:text-sm" />}
    </div>
  );
}
