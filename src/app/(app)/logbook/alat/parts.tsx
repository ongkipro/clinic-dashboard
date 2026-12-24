// What the list and the card of a device say the same way: its state, its next due date and its warranty.
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type DeviceCard, nextDue, warranty } from "../../../../modules/safety/devices";
import { date, KIND_LABEL } from "../labels";

export function DeviceState({ d }: { d: DeviceCard }) {
  return !d.active ? <StatusBadge tone="neutral">Nonaktif</StatusBadge>
    : d.down ? <StatusBadge tone="danger">Tidak bisa dipakai</StatusBadge>
    : d.open > 0 ? <StatusBadge tone="warning">Ada masalah, masih dipakai</StatusBadge>
    : <StatusBadge tone="success">Bisa dipakai</StatusBadge>;
}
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
