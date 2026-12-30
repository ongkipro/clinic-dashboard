// Where a Cek Kondisi Online is met in the day (VF-4): on Hari Ini, Antrean Dokter and Ruang. A sign of danger that nobody phoned stands out for everyone; what
// waits for an answer is the doctor's. Its own read, and nothing when there is nothing.
import Link from "next/link";
import { Notice } from "../../../components/ui/notice";
import { onlineChecks } from "../../../modules/clinical/online/checks";
import { requestContext } from "../../../modules/org/context/store";
import { ownRead } from "../pemeriksaan/own-read";
import { HREF, READERS } from "./labels";

const link = "inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline";
export async function ChecksToday() {
  const rc = await requestContext();
  const role = rc.kind === "ok" ? rc.active.context.actingRole : "";
  if (!READERS.includes(role)) return null;
  const rows = (await ownRead("online-checks", (db) => onlineChecks(db)))?.rows ?? [];
  const call = rows.filter((r) => r.call).length;
  const wait = role === "doctor" || role === "facility_head" ? rows.filter((r) => !r.call).length : 0;
  const late = rows.filter((r) => !r.call && r.late).length;
  if (!call && !wait) return null;
  return (
    <Notice tone={call > 0 ? "danger" : "todo"} role="region" aria-label="Cek Kondisi Online">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 font-normal text-foreground">
        {call > 0 && <p className="m-0 min-w-0 font-semibold">{`Telepon ${call} pasien sekarang: tanda bahaya dari Cek Kondisi Online`}</p>}
        {wait > 0 && <p className="m-0 min-w-0 font-medium">{`${wait} cek kondisi online menunggu jawaban dokter${late ? `, ${late} lewat batas` : ""}`}</p>}
        <Link href={HREF} className={link}>Buka Cek Kondisi Online</Link>
      </div>
    </Notice>
  );
}
