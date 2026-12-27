// The outline of face and body, and points with their doses on it: read only, for the room, the treatment record and the earlier sessions of the
// examination sheet. The drawing with the layers of an examination, where points are placed, is FaceMap (forms.tsx).
import { pointTotals, type Point, type Total } from "../../../modules/treatment/point-sums";
import { formatDose, MAP_LABEL, UNIT_LABEL } from "./labels";

// In-house outline drawings on a 1000 × 1000 viewBox (no third-party art).
export const OUTLINE: Record<string, string> = {
  face_front: "M500 80 C300 80 220 240 230 420 C240 600 330 800 500 900 C670 800 760 600 770 420 C780 240 700 80 500 80 Z M380 420 h70 M550 420 h70 M500 470 v110 M430 690 Q500 730 570 690",
  face_left: "M560 80 C380 80 280 240 290 420 C300 520 250 560 220 600 L300 640 C320 760 420 860 560 900 C700 820 760 600 740 400 C730 220 680 80 560 80 Z M330 430 h60 M260 600 L300 600 M360 710 Q400 730 440 700",
  face_right: "M440 80 C620 80 720 240 710 420 C700 520 750 560 780 600 L700 640 C680 760 580 860 440 900 C300 820 240 600 260 400 C270 220 320 80 440 80 Z M610 430 h60 M740 600 L700 600 M640 710 Q600 730 560 700",
  neck: "M330 80 C330 240 400 330 500 330 C600 330 670 240 670 80 M385 290 V560 C385 660 300 720 120 780 M615 290 V560 C615 660 700 720 880 780 M455 800 Q500 830 545 800 M500 400 v220",
  body_back: "M500 40 a70 70 0 1 0 0.1 0 Z M420 190 h160 l60 300 h-50 l-30 -180 v280 l30 360 h-70 l-40 -330 l-40 330 h-70 l30 -360 v-280 l-30 180 h-50 Z M500 210 v240 M455 500 Q478 530 500 500 Q522 530 545 500",
  body: "M500 40 a70 70 0 1 0 0.1 0 Z M420 190 h160 l60 300 h-50 l-30 -180 v280 l30 360 h-70 l-40 -330 l-40 330 h-70 l30 -360 v-280 l-30 180 h-50 Z",
};

// Lighter lines that help to find the place: hair line, brows, eyes, sides of the nose, lips, ears. The outline above never moves: stored points are measured on it.
const FEATURES: Record<string, string> = {
  face_front: "M262 300 C330 190 420 170 500 170 C580 170 670 190 738 300 M365 372 Q415 340 462 366 M538 366 Q585 340 635 372 M380 420 Q415 392 450 420 Q415 446 380 420 M550 420 Q585 392 620 420 Q585 446 550 420 M462 572 Q480 600 500 590 Q520 600 538 572 M430 690 Q465 668 500 680 Q535 668 570 690 M232 400 C196 390 196 500 244 520 M768 400 C804 390 804 500 756 520 M455 800 Q500 816 545 800",
  face_left: "M322 300 C400 190 560 170 700 250 M318 380 Q360 352 408 378 M330 430 Q362 404 392 430 M600 430 C660 400 680 520 620 560 M352 706 Q392 684 440 700",
  face_right: "M678 300 C600 190 440 170 300 250 M682 380 Q640 352 592 378 M670 430 Q638 404 608 430 M400 430 C340 400 320 520 380 560 M648 706 Q608 684 560 700",
};

export const DRAWING = "aspect-square w-full rounded-[var(--radius-group)] border border-border bg-muted/40";
/** Seen from the front the patient's right stands at the viewer's left, from behind at the right: the drawing says so, a wrong side is a wrong injection. */
export function Outline({ template }: { template: string }) {
  return (
    <>
      {FEATURES[template] && <path d={FEATURES[template]} fill="none" stroke="var(--label-3)" strokeOpacity="0.55" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />}
      <path d={OUTLINE[template]} fill="none" stroke="var(--label-3)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      {["face_front", "body", "neck", "body_back"].includes(template) && (
        <g fontSize="46" fill="var(--muted-foreground)">
          <text x="24" y="968">{template === "body_back" ? "Kiri pasien" : "Kanan pasien"}</text><text x="976" y="968" textAnchor="end">{template === "body_back" ? "Kanan pasien" : "Kiri pasien"}</text>
        </g>
      )}
    </>
  );
}
export function Dot({ x, y, n, picked }: { x: number; y: number; n: number; picked?: boolean }) {
  return (
    <g className="map-point">
      <circle cx={x} cy={y} r="26" fill="var(--tint)" stroke={picked ? "var(--label-1)" : "var(--tint)"} strokeWidth={picked ? 10 : 6} />
      <text x={x} y={y + 11} textAnchor="middle" fontSize="32" fontWeight="700" fill="var(--on-tint)">{n}</text>
    </g>
  );
}
export const doseText = (micro: number, unit: string) => `${formatDose(micro)} ${UNIT_LABEL[unit] ?? unit}`;
export const totalText = (t: Total) => `${t.name ?? "Tanpa nama produk"}: ${doseText(t.micro, t.unit)} di ${t.points} titik`;

/** Every drawing that has points, the list beside it, and the total per product and unit. `label` names the parts for a screen reader. */
export function PointsView({ points, label }: { points: Point[]; label: string }) {
  const all = points.map((p, i) => ({ ...p, n: i + 1 }));
  const maps = Object.keys(MAP_LABEL).filter((t) => all.some((p) => p.template === t));
  return (
    <div className="@container grid min-w-0 gap-3">
      <div className="grid min-w-0 items-start gap-4 @min-[40rem]:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <div className={maps.length > 1 ? "grid min-w-0 grid-cols-2 gap-2 @min-[40rem]:grid-cols-1" : "grid min-w-0 max-w-64 gap-2"}>
          {maps.map((t) => (
            <figure key={t} className="m-0 grid min-w-0 gap-1">
              <svg viewBox="0 0 1000 1000" role="img" aria-label={`${label}, ${MAP_LABEL[t]}: ${all.filter((p) => p.template === t).length} titik`} className={DRAWING}>
                <Outline template={t} />
                {all.filter((p) => p.template === t).map((p) => <Dot key={p.n} x={p.x} y={p.y} n={p.n} />)}
              </svg>
              <figcaption className="text-sm text-muted-foreground">{MAP_LABEL[t]}</figcaption>
            </figure>
          ))}
        </div>
        <ol aria-label={label} className="m-0 grid min-w-0 list-none divide-y divide-border rounded-lg border border-border p-0 text-sm">
          {all.map((p) => (
            <li key={p.n} className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)_auto] items-baseline gap-2 px-3 py-2">
              <span className="tabular-nums text-muted-foreground">{p.n}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{p.label}{p.name && <span className="block text-muted-foreground">{p.name}</span>}</span>
              <span className="whitespace-nowrap font-medium tabular-nums">{doseText(p.dose_micro, p.dose_unit)}</span>
            </li>
          ))}
        </ol>
      </div>
      <ul aria-label={`Jumlah ${label.toLowerCase()}`} className="m-0 grid min-w-0 list-none gap-0.5 p-0 text-sm font-medium [overflow-wrap:anywhere]">
        {pointTotals(points).map((t) => <li key={`${t.item_id}:${t.unit}`}>{totalText(t)}</li>)}
      </ul>
    </div>
  );
}
