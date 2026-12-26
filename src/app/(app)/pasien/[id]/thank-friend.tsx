"use client";
// Thank-you for bringing a friend (VF-5, 0528): one press gives the standard voucher (SET-52) and hands over the text to copy, or the paper where the
// patient did not agree to promo messages. Used by the task in Tindak Lanjut and by the patient's Voucher part. The row stays until the page is opened
// again, so the text is not lost.
import { Gift, Printer } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { ReadyText } from "../../../../components/ui/ready-text";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type ThankState, thankFriendAction } from "./voucher-actions";

export function ThankFriend({ ctx, referral, inviter, value, phone }: { ctx: RenderedContext; referral: string; inviter: string; value: string; phone?: string | null }) {
  const [s, act, pending] = useActionState<ThankState, FormData>(thankFriendAction, {});
  if (s.given) {
    return (
      <div className="grid w-full max-w-xl min-w-0 gap-2">
        <FormNotice answer={{ ok: `Voucher ${s.given.code} diberikan. Kasir melihatnya sendiri saat ${inviter} membayar.` }} />
        {s.given.text ? <ReadyText name={`Pesan untuk ${inviter}`} text={s.given.text} phone={phone ?? undefined} />
          : <p className="m-0 max-w-[70ch] text-sm text-muted-foreground">Pasien ini belum setuju menerima pesan promo. Cetak vouchernya dan berikan saat ia datang.</p>}
        <Button asChild variant="outline" className="justify-self-start"><Link href={s.given.print} prefetch={false} className="no-underline"><Printer aria-hidden="true" />Cetak Voucher<span className="sr-only">{` ${s.given.code}`}</span></Link></Button>
      </div>
    );
  }
  return (
    <form action={act} aria-label={`Beri voucher ${inviter}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="referral" value={referral} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start"><Gift aria-hidden="true" />{`Beri Voucher ${value}`}<span className="sr-only">{` untuk ${inviter}`}</span></Button>
      {s.error && <FormNotice answer={s} />}
    </form>
  );
}
