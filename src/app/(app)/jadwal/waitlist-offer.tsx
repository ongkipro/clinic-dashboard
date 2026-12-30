"use client";
// Waitlist form alone, so Antrean doesn't bundle the booking, rescheduling and cancellation forms of janji-forms.tsx.
import Link from "next/link";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import { waitlistAddAction } from "./actions";
import type { Patient } from "./forms";
import { Wishes } from "./tunggu/wishes";
import { useSend } from "./use-send";

const link = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";

// Masukkan ke Daftar Tunggu (PR-81): only the button adds the patient; nothing is sent.
export function WaitlistOffer({ ctx, branch, patient, item, performers = [] }: { ctx: RenderedContext; branch: string; patient: Patient; item: string; performers?: { id: string; name: string }[] }) {
  const { s, pending, n, act, onSubmit } = useSend(waitlistAddAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`Daftar tunggu ${patient.fullName}`} className="grid min-w-0 gap-1">
      <ContextFields ctx={ctx} /><Key key={n} />
      <input type="hidden" name="branch" value={branch} /><input type="hidden" name="patient" value={patient.id} /><input type="hidden" name="item" value={item} />
      {s.ok
        ? <p role="status" className="m-0">{s.ok} <Link href={`/jadwal/tunggu?cabang=${branch}`} className={link}>Buka Daftar Tunggu</Link></p>
        : <><Disclosure summary="Hari dan jam yang diinginkan"><Wishes performers={performers} /></Disclosure><FormNotice answer={s} /><div><Button type="submit" variant="outline" aria-disabled={pending}>Masukkan ke Daftar Tunggu</Button></div></>}
    </form>
  );
}
