// One counted session and its correction (P18; RULEBOOK no. 37), the same page for the cashier side and the treatment room: what was counted,
// the steps so far, and the form of the person whose turn it is.
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Role } from "../../../../../auth/policy";
import { activeZone } from "../../../active-zone";
import { ROLE_LABEL } from "../../../../../components/shell/nav";
import { DetailPage, ListPage } from "../../../../../components/templates/templates";
import { PermissionState } from "../../../../../components/ui/states";
import type { StatusTone } from "../../../../../components/ui/status-badge";
import type { ReversalState } from "../../../../../modules/packages/reversal";
import { link, muted } from "../../frame";
import { rp, when } from "../../labels";
import { CASHIER, loadReversal, ROOM } from "./data";
import { ReversalForms } from "./forms";

export const REVERSAL_STATE: Record<ReversalState, { label: string; tone: StatusTone }> = {
  requested: { label: "Menunggu yang mengerjakan", tone: "warning" }, denied: { label: "Tidak dikoreksi", tone: "neutral" },
  confirmed: { label: "Menunggu owner", tone: "warning" }, rejected: { label: "Ditolak owner", tone: "neutral" }, approved: { label: "Sudah dikoreksi", tone: "success" },
};
const TITLE = "Koreksi Sesi Paket";
const BLOCKED = {
  not_counted: "Sesi ini tidak tercatat terpakai, jadi tidak ada yang perlu dikoreksi.",
  taxed: "Sesi ini kena PPN, jadi belum dapat dikoreksi di sini. Hubungi bagian keuangan.",
  merge_settled: "Nilai sesi ini sudah dihitung saat data pasien dipisahkan, jadi tidak dikoreksi lagi di sini.",
  difference: "Sesi ini hasil tukar dengan selisih yang sudah ditagih, jadi belum dapat dikoreksi di sini. Hubungi bagian keuangan.",
};
const who = (name: string | null, role: string | null) => `${name ?? "Staf"}${role ? ` (${ROLE_LABEL[role as keyof typeof ROLE_LABEL] ?? role})` : ""}`;

export async function ReversalView({ side, session, back: home }: { side: "kasir" | "ruang"; session: string; back: { label: string; href: string } }) {
  const d = await loadReversal(side, session);
  const tz = await activeZone();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="koreksi sesi" roles={[...(side === "ruang" ? ROOM : CASHIER)] as Role[]} role={d.role} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (d.kind === "not-found") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Sesi tidak ditemukan.", action: home.label, actionHref: home.href }} />;
  const { x } = d;
  const r = x.request;
  const steps = r ? [
    { id: "minta", title: "Diminta", by: who(r.by, r.by_role), at: r.at, text: r.reason },
    ...(r.answered_at ? [{ id: "jawab", title: r.state === "denied" ? "Dijawab: benar pasien ini" : "Dijawab: bukan pasien ini", by: who(r.answered_by, r.answered_as), at: r.answered_at, text: r.answer }] : []),
    ...(r.decided_at ? [{ id: "putus", title: r.state === "approved" ? "Disetujui" : "Ditolak", by: who(r.decided_by, "owner"), at: r.decided_at, text: r.decision }] : []),
  ] : [];
  const waits = r?.state === "requested" && !x.can_answer ? `Menunggu jawaban ${x.performer ?? "yang mengerjakan"}, dokter penanggung jawab, atau penanggung jawab klinik.`
    : r?.state === "confirmed" && !x.can_decide ? "Menunggu keputusan Owner." : null;
  return (
    <DetailPage as="section" title={TITLE} back={side === "ruang" ? home : { label: "Paket pasien", href: `/kasir/paket-saldo/${x.owner_patient_id}` }}
      subtitle={[x.patient?.name, x.patient?.mrn].filter(Boolean).join(" · ")} status={r ? REVERSAL_STATE[r.state] : undefined}
      facts={[["Sesi", `${x.seq}. ${x.service ?? "Layanan"}`], ["Paket", x.package.name], ["Tercatat", x.redeemed_at ? when(x.redeemed_at, tz) : "Belum terpakai"], ["Dikerjakan", x.performer ?? "Tidak tercatat"], ["Cabang", x.branch ?? "Belum ada"], ...(x.value === null ? [] : [["Nilai", rp(x.value)] as [string, string]])]}
      sections={[
        { id: "tindakan", label: "Koreksi", bare: x.can_request || x.can_answer || x.can_decide, content: (
          <div className="grid min-w-0 gap-4">
            <ReversalForms ctx={d.ctx} x={x} />
            {waits && <p role="status" className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{waits}</p>}
            {!r && !x.can_request && <p role="status" className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{x.blocked ? BLOCKED[x.blocked] : "Koreksi diminta oleh kasir atau manajer cabang tempat sesi dikerjakan."}</p>}
            {r?.state === "approved" && (
              <p role="status" className="m-0 text-sm [overflow-wrap:anywhere]">
                {`${r.to === "balance" ? "Nilai sesi sudah masuk saldo pasien." : "Satu sesi pengganti sudah kembali ke paket pasien."} Pasien yang sebenarnya dirawat perlu dicatat dan ditagih pada kunjungannya sendiri. Dokter menambahkan adendum di rekam medis yang keliru.`}
              </p>
            )}
          </div>
        ) },
        steps.length ? { id: "riwayat", label: "Riwayat", side: true, content: (
          <ol aria-label="Riwayat koreksi" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {steps.map((s) => (
              <li key={s.id} className="grid min-w-0 gap-0.5 py-3 text-sm first:pt-0 last:pb-0">
                <span className="font-medium">{s.title}</span>
                {s.text && <span className="[overflow-wrap:anywhere]">{s.text}</span>}
                <span className={muted}>{`${s.by} · ${when(s.at, tz)}`}</span>
              </li>
            ))}
          </ol>
        ) } : { id: "alur", label: "Alur koreksi", side: true, content: (
          <ol className="m-0 grid min-w-0 list-decimal gap-2 pl-5 text-sm [overflow-wrap:anywhere]">
            <li>Kasir atau manajer cabang meminta koreksi.</li>
            <li>Yang mengerjakan menjawab apakah pasiennya benar.</li>
            <li>Owner memutuskan. Paket baru berubah setelah disetujui.</li>
          </ol>
        ) },
      ]}>
      {side === "ruang" && x.visit_id && r?.state === "approved" && d.role === "doctor" && <Link href={`/pemeriksaan/${x.visit_id}`} className={`${link} text-sm`}>Buka rekam medis kunjungan</Link>}
    </DetailPage>
  );
}
