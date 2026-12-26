// One open prescription as a row, for the list of Resep Berlanjut and for what its search finds.
import { WorkRow } from "../../../../components/templates/rows";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { PickupRow } from "../../../../modules/pharmacy/pickups";
import { RowLink } from "../../pemeriksaan/row-link";
import { amount } from "../../ruang/sisa/labels";
import { date } from "../labels";
import { roundText } from "../rx-model";

export const href = (x: PickupRow) => `/apotek/resep/${x.item_id}`;
/** Nothing may be taken while the doctor has to write a new prescription. */
export const what = (x: PickupRow) => x.pickup?.state === "doctor" ? "Menunggu resep baru dari dokter" : `${roundText(x)}: ${amount(Number(x.left), x.item.unit)}`;
export const status = (x: PickupRow) => x.pickup?.state === "doctor" ? <StatusBadge tone="warning">Kembali ke dokter</StatusBadge>
  : x.pickup ? <StatusBadge tone="warning">Menunggu kasir</StatusBadge>
  : x.blocker === "refund_first" ? <StatusBadge tone="warning">Uang dikembalikan dulu</StatusBadge>
  : x.early ? <StatusBadge tone="neutral">{`Biasanya mulai ${date(x.normal_from!)}`}</StatusBadge> 
  : x.held ? <StatusBadge tone="warning">Pernah dihentikan apoteker</StatusBadge> : <StatusBadge tone="success">Boleh diambil</StatusBadge>;
export const next = (x: PickupRow) => <RowLink href={href(x)} name={`${x.item.name}, ${x.patient.name}`} step={x.pickup?.state === "doctor" ? undefined : "Buka"} />;
export const PickupLine = ({ x }: { x: PickupRow }) => <WorkRow person name={x.patient.name} href={href(x)} badge={status(x)} detail={`${x.item.name} · ${what(x)}`} next={next(x)} />;
