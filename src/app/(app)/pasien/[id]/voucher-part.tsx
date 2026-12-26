// Voucher and Diajak oleh sections of the profile (q-market-5, q-market-7), each read on its own when its tab is open.
import { Printer } from "lucide-react";
import Link from "next/link";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { CopyText } from "../../../../components/ui/copy-text";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { referralOf, REFERRAL_WRITERS } from "../../../../modules/crm/referrals/referrals";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { requestContext } from "../../../../modules/org/context/store";
import { patientVouchers, type Voucher, voucherTerms, voucherText } from "../../../../modules/promo/vouchers";
import { ownRead } from "../../pemeriksaan/own-read";
import { ThankFriend } from "./thank-friend";
import { EditReferral, GiveVoucher, WithdrawVoucher } from "./voucher-forms";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";
const at = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(d));
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
const STATE: Record<Voucher["state"], { tone: "success" | "neutral"; label: string }> = {
  active: { tone: "success", label: "Bisa dipakai" }, used: { tone: "neutral", label: "Sudah dipakai" }, expired: { tone: "neutral", label: "Lewat masa berlaku" }, withdrawn: { tone: "neutral", label: "Ditarik" },
};

export async function VoucherPart({ ctx, patient }: { ctx: RenderedContext; patient: string }) {
  const [d, rc] = [await ownRead("patient-vouchers", (db) => patientVouchers(db, patient)), await requestContext()];
  if (!d) return <p className={muted}>Voucher belum bisa dimuat. Pastikan Anda sudah memilih cabang di Saya › Ganti Cabang.</p>;
  const clinic = rc.kind === "ok" ? rc.active.clinic.name : "";
  return (
    <div className="grid min-w-0 gap-4">
      {d.vouchers.length === 0 ? <p className={muted}>{`Belum ada voucher untuk pasien ini.${d.can_give ? "" : " Voucher diberikan oleh Owner atau manajer cabang."}`}</p> : (
        <RowList label="Voucher pasien">
          {d.vouchers.map((v) => (
            <WorkRow key={v.id} name={v.code} badge={<StatusBadge tone={STATE[v.state].tone}>{STATE[v.state].label}</StatusBadge>}
              detail={[...voucherTerms(v).slice(0, v.min_spend ? 4 : 3), v.reason, `Diberikan ${v.given_by}, ${at(v.given_at)}`].join(" · ")}
              next={(v.state === "active" || v.can_withdraw) && (
                <div className="flex min-w-0 flex-wrap items-start gap-2">
                  {v.state === "active" && d.may_send && <CopyText text={voucherText(clinic, v)} name={`voucher ${v.code}`} />}
                  {v.state === "active" && <Button asChild variant="outline"><Link href={`/pasien/${patient}/voucher/${v.id}`} prefetch={false} className="no-underline"><Printer aria-hidden="true" />Cetak<span className="sr-only">{` voucher ${v.code}`}</span></Link></Button>}
                  {v.can_withdraw && <WithdrawVoucher ctx={ctx} patient={patient} voucher={v.id} code={v.code} />}
                </div>
              )} />
          ))}
        </RowList>
      )}
      {!d.may_send && d.vouchers.some((v) => v.state === "active") && <p className={muted}>Pasien ini belum setuju menerima pesan promo, jadi voucher dicetak di kasir dan tidak dikirim lewat WhatsApp.</p>}
      {d.can_give && d.standard && d.friends.map((x) => (
        <div key={x.referral_id} className="grid min-w-0 gap-2 rounded-lg border border-border p-3">
          <p className={muted}>{`Pasien ini mengajak ${x.name} (${x.mrn}), yang sudah datang dan membayar. Voucher terima kasih berlaku ${d.standard!.hari} hari.`}</p>
          <ThankFriend ctx={ctx} referral={x.referral_id} inviter="pasien ini" value={rp(d.standard!.rupiah)} />
        </div>
      ))}
      {d.can_give && <GiveVoucher ctx={ctx} patient={patient} d={{ today: d.today, limit: d.limit, branches: d.branches, friends: d.friends }} />}
    </div>
  );
}

export async function ReferralPart({ ctx, patient }: { ctx: RenderedContext; patient: string }) {
  const r = await ownRead("patient-referral", (db) => referralOf(db, { patientId: patient }).then((x) => ({ x })));
  if (!r || r.x === undefined) return <p className={muted}>Belum bisa dimuat. Muat ulang halaman.</p>;
  return (
    <div className="grid min-w-0 justify-items-start gap-3">
      {r.x ? (
        <div className="grid min-w-0 gap-0.5 text-sm">
          <Link href={`/pasien/${r.x.inviter_id}`} prefetch={false} className="font-medium [overflow-wrap:anywhere]">{r.x.name}</Link>
          <span className="text-muted-foreground">{`${r.x.mrn} · ${r.x.may_know ? "boleh diberi tahu" : "jangan diberi tahu, pasien ini belum setuju"}`}</span>
        </div>
      ) : <p className={muted}>Tidak dicatat.</p>}
      {REFERRAL_WRITERS.includes(ctx.r) && <EditReferral ctx={ctx} patient={patient} current={r.x} />}
    </div>
  );
}
