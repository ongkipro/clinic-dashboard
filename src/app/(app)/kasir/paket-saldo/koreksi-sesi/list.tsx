// The corrections of a counted session that wait for this person (P18), as one card on the page where that person already works: Permintaan
// Klinis (room), Persetujuan (owner), Paket & Saldo (cashier, manager). Nothing is drawn when nothing waits.
import { activeZone } from "../../../active-zone";
import { WorkRow } from "../../../../../components/templates/rows";
import { RowList } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { ListCard } from "../../frame";
import { when } from "../../labels";
import { loadReversals, ROOM } from "./data";
import { REVERSAL_STATE } from "./view";

export async function ReversalsWaiting() {
  const d = await loadReversals();
  const tz = await activeZone();
  if (!d || d.rows.length === 0) return null;
  const base = ROOM.has(d.role) ? "/permintaan/koreksi-sesi" : "/kasir/paket-saldo/koreksi-sesi";
  return (
    <ListCard title="Koreksi Sesi Paket" note="Sesi yang mungkin terpotong dari paket pasien yang salah.">
      <RowList label="Koreksi sesi paket yang menunggu">
        {d.rows.map((r) => (
          <WorkRow key={r.id} person name={r.patient?.name ?? "Pasien"} href={`${base}/${r.session_id}`} badge={<StatusBadge tone={REVERSAL_STATE[r.state].tone}>{REVERSAL_STATE[r.state].label}</StatusBadge>}
            detail={[r.service, r.package, r.branch, r.redeemed_at && `tercatat ${when(r.redeemed_at, tz)}`].filter(Boolean).join(" · ")} />
        ))}
      </RowList>
    </ListCard>
  );
}
