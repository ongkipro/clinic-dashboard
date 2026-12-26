// What the list and the card of a device say the same way: its state, its next due date and its warranty.
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { type DeviceCard, nextDue, warranty } from "../../../../modules/safety/devices";
import type { Head, LifeRow } from "../../../../modules/safety/device-life";
import { dayAt } from "../../branch-time";
import { date, KIND_LABEL } from "../labels";

export const deviceState = (d: DeviceCard): { tone: StatusTone; label: string } =>
  !d.active ? { tone: "neutral", label: "Nonaktif" } : d.down ? { tone: "danger", label: "Tidak bisa dipakai" } : d.open > 0 ? { tone: "warning", label: "Ada masalah, masih dipakai" } : { tone: "success", label: "Bisa dipakai" };
export const DeviceState = ({ d }: { d: DeviceCard }) => <StatusBadge tone={deviceState(d).tone}>{deviceState(d).label}</StatusBadge>;
export function DueText({ d }: { d: DeviceCard }) {
  if (!d.active) return <span className="text-muted-foreground">Tidak dijadwalkan</span>; // nobody is reminded of a device that is switched off
  const s = nextDue(d);
  if (!s) return <span className="text-muted-foreground">Belum ada jadwal</span>;
  return (
    <span className="grid min-w-0 justify-items-start gap-1">
      <span>{`${KIND_LABEL[s.kind]} ${date(s.next_due_on)}`}</span>
      {s.overdue && <StatusBadge tone="danger">Lewat jatuh tempo</StatusBadge>}
    </span>
  );
}
export function WarrantyText({ d, today }: { d: DeviceCard; today: string }) {
  const w = warranty(d, today);
  if (!w) return <span className="text-muted-foreground">Belum diisi</span>;
  return (
    <span className="grid min-w-0 justify-items-start gap-1">
      <span>{w.state === "ended" ? `Berakhir ${date(w.until)}` : `Sampai ${date(w.until)}`}</span>
      {w.state === "soon" && d.active && <StatusBadge tone="warning">{w.days === 0 ? "Berakhir hari ini" : `${w.days} hari lagi`}</StatusBadge>}
    </span>
  );
}
/** What stands under a head or cartridge. The day it was put on is the day at the branch (0515 keeps a moment: an earlier day begins at 00.00 there). */
export const headFacts = (h: Head, tz: string) => [h.size_mm && `${String(h.size_mm).replace(".", ",")} mm`, h.serial_no && `seri ${h.serial_no}`, h.batch_no && `batch ${h.batch_no}`, `dipasang ${dayAt(h.installed_at, tz)} oleh ${h.installed_by}`].filter(Boolean).join(" · ");
/** Away for service, or a head that is nearly used up (GF-6). */
export function LifeNote({ x }: { x?: LifeRow }) {
  if (!x) return null;
  return <>{x.out && <StatusBadge tone="danger">{x.back ? `Dibawa servis, kembali ${date(new Date(x.back).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }))}` : "Dibawa servis"}</StatusBadge>}{x.low && <StatusBadge tone="warning">{x.left === 0 ? "Kepala habis" : `Kepala tinggal ${new Intl.NumberFormat("id-ID").format(x.left ?? 0)}`}</StatusBadge>}</>;
}
