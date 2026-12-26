// Cek Kondisi Online under Rekam Medis (VF-4, 0518): records without a visit, so they stand beside the examinations and not among them. Nothing without one.
import "server-only";
import Link from "next/link";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { checkHistory } from "../../../../modules/clinical/online/checks";
import { OUTCOME } from "../../../../modules/clinical/online/words";
import { stamp } from "../../cek-online/labels";
import { ownRead } from "../../pemeriksaan/own-read";

export async function OnlineChecksPart({ patient }: { patient: string }) {
  const rows = await ownRead("online-check-history", (db) => checkHistory(db, patient));
  if (rows === null) return <p className="m-0 text-sm text-muted-foreground">Cek Kondisi Online belum bisa dibaca. Muat ulang halaman.</p>;
  if (rows.length === 0) return null;
  return (
    <section aria-label="Cek Kondisi Online" className="grid min-w-0 gap-2">
      <h3 className="m-0 text-sm font-semibold">Cek Kondisi Online</h3>
      <RowList label="Cek kondisi online">
        {rows.map((r) => (
          <WorkRow key={r.id} name={stamp(r.at, r.timezone)} badge={<StatusBadge tone={r.outcome ? "success" : "warning"}>{r.outcome ? "Ditandatangani" : "Menunggu dokter"}</StatusBadge>}
            detail={[r.branch, r.red && "tanda bahaya", r.outcome && OUTCOME[r.outcome], r.by, r.complaint].filter(Boolean).join(" · ")}
            next={r.here && <Button asChild variant="outline" size="sm"><Link href={`/cek-online/${r.id}`} prefetch={false} className="no-underline">Buka Cek</Link></Button>}>
            {r.reply && <p className="m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{r.reply}</p>}
          </WorkRow>
        ))}
      </RowList>
    </section>
  );
}
