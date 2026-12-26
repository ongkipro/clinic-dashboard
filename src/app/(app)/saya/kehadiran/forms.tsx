"use client";
// Datang and Pulang in one form: the code of the screen, then the button for what comes next. Scanning the QR of the screen fills the code; one press records it.
import { LogIn, LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { time } from "../../jadwal/labels";
import { useTyped } from "../../keluhan/typed";
import { markAction, type MarkState } from "./actions";

/** The clock of the server, running on: the hour that will be written, whatever the phone says. */
export function ServerClock({ now, tz, zone }: { now: number; tz: string; zone: string }) {
  const [at, setAt] = useState(now);
  useEffect(() => {
    const from = performance.now();
    const t = setInterval(() => setAt(now + performance.now() - from), 1000);
    return () => clearInterval(t);
  }, [now]);
  return <span className="tabular-nums" suppressHydrationWarning>{`${time(new Date(at), tz)} ${zone}`}</span>;
}

type Step = "in" | "out";
const LABEL: Record<Step, string> = { in: "Datang", out: "Pulang" };
/** `main`: what comes next; `also`: the other one, after a Pulang (back again, or the Pulang was too early). */
export function MarkForm({ ctx, main, also, alsoLabel, code }: { ctx: RenderedContext; main: Step; also?: Step; alsoLabel?: string; code: string }) {
  const { s, act, pending, typed } = useTyped<MarkState>(markAction);
  const Icon = main === "in" ? LogIn : LogOut;
  return (
    <form action={act} aria-label="Catat kehadiran" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <Field label="Kode di layar cabang" help="6 angka yang berganti setiap menit. Pindai kode QR di layar supaya terisi sendiri." error={s.fields?.code}>{(c) => (
        <FormInput {...c} key={s.ok ?? ""} lock="digitCode" name="code" required maxLength={7} inputMode="numeric" autoComplete="off" defaultValue={s.ok ? "" : typed("code", code)} placeholder="000000" className="tabular text-center text-2xl! font-semibold tracking-[0.25em] placeholder:font-normal h-14!" />
      )}</Field>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" name="kind" value={main} size="lg" aria-disabled={pending} className="min-h-12 flex-[1_1_10rem]"><Icon aria-hidden="true" />{LABEL[main]}</Button>
        {also && <Button type="submit" name="kind" value={also} size="lg" variant="outline" aria-disabled={pending} className="min-h-12 flex-[1_1_10rem]">{alsoLabel ?? LABEL[also]}</Button>}
      </div>
      <FormNotice answer={s} />
    </form>
  );
}
