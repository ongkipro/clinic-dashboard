// A package whose sessions do not fit in its validity (rulebook 116): (sessions - 1) x the days between. A warning; the package can be sold as it is.
import { BlockedState } from "../../../../components/ui/states";
import { packageTooShort } from "../../../../modules/treatment/intervals";

export function TooShort({ rows, gaps, validity }: { rows: readonly { seq: number; service_item_id: string; service: string | null; count: number }[]; gaps: Record<string, number>; validity: number | null }) {
  if (validity === null) return null;
  return rows.map((r) => {
    const needs = packageTooShort(r.count, gaps[r.service_item_id], validity);
    return needs && <BlockedState key={r.seq} reason={`${r.service ?? "Layanan"}: butuh minimal ${needs} hari, masa berlaku ${validity}`} unblock="Perpanjang masa berlaku atau kurangi sesinya. Paket tetap bisa dijual" />;
  });
}
