// The owner's approval of a PO at or above SET-43 "PO perlu owner mulai" (0196) on the PO detail: what is missing before it can be sent,
// Minta Persetujuan Owner, the waiting request and the decision.
import Link from "next/link";
import { buttonVariants } from "../../../../../components/ui/button";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { cn } from "cn";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import type { PoApproval, PoDetail } from "../../../../../modules/purchasing/payables/payables";
import { card, muted } from "../../frame";
import { date, poApprovalBadge, rp } from "../../labels";
import { RequestForm } from "./approval-form";

// The page offers Kirim for a "draft" only: a draft still waiting for the owner keeps Batalkan and Ubah PO.
export const poActionState = (state: string, a: PoApproval) => (state === "draft" && a.needed && a.request?.state !== "approved" ? "waiting" : state);

export function PoApprovalPanel({ ctx, po, a, role }: { ctx: RenderedContext; po: PoDetail; a: PoApproval; role: string }) {
  const r = a.request;
  if (po.state !== "draft") {
    if (r?.state !== "approved") return null;
    return <p className={muted}>{`Disetujui${r.decided_by ? ` oleh ${r.decided_by}` : " Owner"}${r.decided_at ? ` pada ${date(r.decided_at)}` : ""}.`}</p>;
  }
  const badge = poApprovalBadge(a);
  if (!badge) return null;
  const waiting = r?.state === "pending";
  const approved = r?.state === "approved";
  return (
    <section aria-label="Persetujuan Owner" className={card}>
      <h2 className="m-0 flex min-w-0 flex-wrap items-center gap-2 text-base font-semibold text-foreground">Persetujuan Owner <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge></h2>
      {approved ? (
        <p className={muted}>{`Disetujui${r.decided_by ? ` oleh ${r.decided_by}` : ""}${r.decided_at ? ` pada ${date(r.decided_at)}` : ""}${r.decision_reason ? `: ${r.decision_reason}` : ""}. PO ini boleh dikirim ke pemasok. Bila isinya diubah, minta persetujuan lagi.`}</p>
      ) : waiting ? (
        <p className={muted}>{`Diminta${r.requested_by ? ` oleh ${r.requested_by}` : ""} pada ${date(r.requested_at)}. PO ini belum dapat dikirim. Bila isinya diubah, permintaan ini batal dan perlu diminta lagi.`}</p>
      ) : (
        <>
          {r?.state === "rejected" && <p className="m-0 text-sm text-foreground [overflow-wrap:anywhere]">{`Alasan Owner: ${r.decision_reason ?? "tidak ditulis"}`}</p>}
          {r?.state === "superseded" && <p className={muted}>PO ini diubah setelah disetujui, jadi persetujuannya tidak berlaku lagi.</p>}
          {r?.state === "cancelled" && <p className={muted}>PO ini diubah saat menunggu, jadi permintaan sebelumnya batal.</p>}
          <p className={muted}>{`PO${a.owner_from != null ? ` mulai ${rp(a.owner_from)}` : " sebesar ini"} perlu disetujui Owner sebelum dikirim ke pemasok.`}</p>
          {a.can_request ? <RequestForm ctx={ctx} po={po.id} />
            : <p className={muted}>{role === "owner" ? "Bagian Pembelian, Admin Pusat, atau Manajer mengajukan PO ini, lalu Anda memutuskannya di Persetujuan." : "Bagian Pembelian, Admin Pusat, atau Manajer yang mengajukannya."}</p>}
        </>
      )}
      {/* the requester never decides (19 §5): one person who is Owner and Pembelian is told who can, instead of a link to a refusal */}
      {waiting && role === "owner" && r.own && <p className="m-0 text-sm text-foreground">Anda yang meminta persetujuan ini, jadi Owner lain yang memutuskannya. Bila tidak ada Owner lain, ubah catatan PO ini supaya permintaannya batal, lalu minta Admin Pusat atau Manajer yang mengajukannya.</p>}
      {waiting && role === "owner" && !r.own && <Link href={`/persetujuan/${r.approval_id}`} className={cn(buttonVariants(), "justify-self-start no-underline")}>Putuskan di Persetujuan</Link>}
    </section>
  );
}
