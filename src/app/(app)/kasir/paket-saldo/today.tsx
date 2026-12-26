// Paket & Saldo: who is in the clinic now with a package that can be used, so the desk opens the record without searching. The same facts as the
// badge "Paket aktif" of Hari Ini and Antrean (visit_arrival_facts); absent when nobody has one, or without an active branch.
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { arrivalFactsOrNull, today } from "../../../../modules/visits/visits";
import { ListCard } from "../frame";
import { READERS } from "./data";

const HERE = ["owner", "manager", "fo_cashier"]; // the board roles that also read packages

export async function TodayPackages() {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  const c = rc.active.context;
  const branch = c.activeBranchId;
  if (!branch || !HERE.includes(c.actingRole) || !READERS.has(c.actingRole as never)) return null;
  const rows = await withTenantContext(await appPool(), c, async (db) => {
    const facts = await arrivalFactsOrNull(db, branch);
    return facts ? (await today(db, branch)).visits.filter((v) => v.closedAt === null && facts.visits[v.id]?.package).map((v) => ({ v, reserved: facts.visits[v.id]!.package === "reserved" })) : [];
  });
  if (rows.length === 0) return null;
  const open = rows.filter((r) => !r.reserved).length;
  return (
    <ListCard title="Kunjungan terbuka, punya paket aktif" note={open > 0 ? `${rows.length} pasien, ${open} belum dipesan sesinya. Tekan namanya untuk Pesan Sesi.` : `${rows.length} pasien, semua sesinya sudah dipesan.`}>
      <RowList label="Kunjungan terbuka dengan paket aktif">
        {rows.map(({ v, reserved }) => (
          <WorkRow key={v.id} person name={v.patientName} href={`/kasir/paket-saldo/${v.patientId}`} detail={v.patientMrn}
            badge={<StatusBadge tone={reserved ? "success" : "neutral"}>{reserved ? "Sesi paket dipesan" : "Sesi belum dipesan"}</StatusBadge>} />
        ))}
      </RowList>
    </ListCard>
  );
}
