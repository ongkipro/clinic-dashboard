// Titik dan dosis in Ruang Tindakan: the points the doctor planned and signed (read only), then the points really done, with the total per product beside
// the material counted. A difference is said, never blocked, and never moves stock. Only injected treatments and treatments with a plan show this part.
import "server-only";
import { Disclosure } from "../../../components/ui/disclosure";
import type { RenderedContext } from "../../../modules/org/context/context";
import { materialGaps } from "../../../modules/treatment/point-sums";
import { treatmentPoints } from "../../../modules/treatment/points";
import { doseText, PointsView } from "../pemeriksaan/point-map";
import { ROOM_BUTTONS } from "./labels";
import { own } from "./own";
import { PointsForm } from "./points-form";
import { moment } from "./record-text";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
export const loadPoints = (visit: string) => own("points", (db) => treatmentPoints(db, visit));
type Data = Awaited<ReturnType<typeof loadPoints>>;

export function TreatmentPoints({ ctx, data, item, name, factor }: { ctx: RenderedContext; data: Data; item: string; name: string; factor: boolean }) {
  if (!data) return <p className={muted}>Titik dan dosis belum dapat ditampilkan. Muat ulang halaman.</p>;
  const p = data.items.find((x) => x.plan_item_id === item);
  if (!p || (!p.plan && !p.done && !(p.injected && p.may))) return null;
  const tz = data.timezone;
  const done = p.done && p.done.points.length > 0 ? p.done : null;
  const gaps = done && p.used ? materialGaps(done.points, p.used) : [];
  const plan = p.plan && (
    <>
      <PointsView points={p.plan.points} label="Titik rencana" />
      <p className={muted}>{`Rencana ${p.plan.doctor}, ditandatangani ${moment(p.plan.signed_at, tz)}.`}</p>
    </>
  );
  return (
    <section aria-label={`Titik dan dosis ${name}`} className={`grid min-w-0 gap-3 ${ROOM_BUTTONS}`}>
      <h3 className="m-0 text-sm font-semibold">{done ? "Titik dan dosis yang dikerjakan" : p.plan ? "Titik dan dosis rencana" : "Titik dan dosis"}</h3>
      {done ? (
        <>
          <PointsView points={done.points} label="Titik yang dikerjakan" />
          {gaps.map((g) => (
            <p key={`${g.item_id}:${g.unit}`} role="note" className="m-0 text-sm text-warning [overflow-wrap:anywhere]">
              {`${g.name ?? p.products.find((x) => x.id === g.item_id)?.name ?? "Bahan"}: jumlah di titik ${doseText(g.micro, g.unit)}, bahan yang dicatat ${doseText(g.used, g.unit)}. Periksa mana yang benar. Stok tidak berubah dari catatan titik.`}
            </p>
          ))}
          <p className={muted}>{done.reason ? `Dikoreksi ${done.saved_by} ${moment(done.saved_at, tz)}. Alasan: ${done.reason}` : `Dicatat ${done.saved_by} ${moment(done.saved_at, tz)}.`}</p>
          {plan && <Disclosure summary="Lihat titik rencana"><div className="grid min-w-0 gap-3 pt-2">{plan}</div></Disclosure>}
        </>
      ) : (
        <>
          {plan}
          {p.execution_id && <p className={muted}>{p.done ? "Catatan titik dikosongkan. Belum ada titik yang dikerjakan." : "Titik yang dikerjakan belum dicatat."}</p>}
        </>
      )}
      {p.may && p.execution_id && <PointsForm ctx={ctx} execution={p.execution_id} name={name} may={p.may} factor={factor} seen={p.done?.version ?? 0} products={p.products} first={p.done?.points ?? p.plan?.points ?? []} planned={!p.done && !!p.plan} />}
    </section>
  );
}
