// What the checklist shows beside each treatment (0231): the written delegation and the supervising doctors on leave before the start (CLINICAL-31), and the
// device lines after it (CLINICAL-22). Read apart from the treatment itself: when it cannot be read the checklist still works, and says so.
import "server-only";
import Link from "next/link";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { roomNotes, type RoomNotes } from "../../../modules/safety/delegation";
import { ADVICE, ADVICE_HEAD, adviceKind, ISOTRETINOIN, isotretinoinMatters, isotretinoinUntil, saidConditions } from "../../../modules/treatment/advice";
import type { Execution } from "../../../modules/treatment/treatment";
import { isNegated } from "../pemeriksaan/labels";
import { isNotKnown } from "../pemeriksaan/safety";
import { todayAt } from "../branch-time";
import { when } from "../pelimpahan/labels";
import { date } from "../pelimpahan/labels";
import { DeviceForm } from "./device-form";
import type { Letters } from "./forms";
import { logFailure } from "../../../lib/log";

export async function loadNotes(visit: string): Promise<RoomNotes | null> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  return withTenantContext(await appPool(), rc.active.context, (db) => roomNotes(db, visit)).catch((e) => {
    if (!(e instanceof CommandError)) logFailure("ruang: reader failed", e, { reader: "notes" });
    return null;
  });
}

const CHECK = { calibration: "Kalibrasi", maintenance: "Perawatan" } as const;
// A service that names no device: the kinds its sort can use (HIFU and RF stand under laser without a wound). A facial machine never warns before a laser.
const LIGHT = ["laser", "laser_ablative", "laser_non_ablative", "ipl", "rf", "hifu"];
const FITS: Record<string, string[]> = { laser_ablative: LIGHT, laser_non_ablative: LIGHT, microneedling: ["microneedling_device", "rf"] };
// Before the start (GAPS N04 (4)): a device reported as unusable (0367), and one past its check, with the date. Only the kinds the service names, else the kinds that fit its sort. It warns
// and never holds the start.
export function DeviceDue({ notes, item }: { notes: RoomNotes | null; item: string }) {
  const i = notes?.items.find((x) => x.plan_item_id === item);
  const types = i?.device_types?.length ? i.device_types : FITS[i?.category ?? ""] ?? [];
  const mine = !notes || !i?.uses_device ? [] : notes.devices.filter((d) => types.length === 0 || types.includes(d.type ?? ""));
  const [down, due] = [mine.filter((d) => d.down), mine.filter((d) => d.due?.length && !d.down)];
  if (down.length + due.length === 0) return null;
  // Is another device of a fitting kind here? Without a known kind the list says nothing about this treatment.
  const none = down.length > 0 && types.length > 0 && down.length === mine.length;
  return (
    <section aria-label={down.length > 0 ? "Alat yang tidak bisa dipakai atau lewat jatuh tempo" : "Alat lewat jatuh tempo"} className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-warning/40 bg-warning-soft px-4 py-3 text-sm [overflow-wrap:anywhere]">
      {down.map((d) => <p key={d.id} className="m-0"><strong>{d.label}</strong>{` dilaporkan tidak bisa dipakai. ${none ? "Bila sudah diperbaiki, buka" : "Pakai alat lain, atau buka"} `}<Link href={`/logbook/alat/${d.id}`} className="font-medium text-primary underline underline-offset-2">kartu alatnya</Link>{none ? "." : " bila sudah diperbaiki."}</p>)}
      {due.map((d) => <p key={d.id} className="m-0">{`${d.label}: ${d.due!.map((x) => `${CHECK[x.kind]} seharusnya ${date(x.on)}`).join(", ")}.`}</p>)}
      <p className="m-0">{due.length > 0 ? "Tindakan tetap bisa dimulai. Tanyakan manajer sebelum memakai alat yang lewat jatuh tempo."
        : none ? "Cabang ini tidak punya alat lain yang cocok untuk tindakan ini. Minta front office menjadwalkan ulang bila alatnya belum bisa dipakai hari ini." : "Tindakan tetap bisa dimulai dengan alat lain."}</p>
    </section>
  );
}

const NOTE = "grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-border bg-muted/35 px-4 py-3 text-sm [overflow-wrap:anywhere]";
// C5, C6 (0344): what the clinic's doctor confirmed for a patient who is pregnant, breast feeding or takes isotretinoin. For the doctor and the room only; it holds nothing.
/** `today`: the day at the branch, YYYY-MM-DD (todayAt), never an instant. */
export function adviceLines(notes: RoomNotes | null, item: string, today: string): string[] {
  const i = notes?.items.find((x) => x.plan_item_id === item);
  const kind = adviceKind(i?.category, i?.device_types ?? []);
  if (!notes?.advice || !kind) return [];
  const said = saidConditions(notes.advice, (x) => isNegated(x) || isNotKnown(x));
  const iso = isotretinoinMatters(kind) ? isotretinoinUntil(notes.advice.answers.isotretinoin, today) : null;
  return [
    ...(said.includes("pregnant") ? [`Hamil: ${ADVICE[kind].pregnant}`] : []), ...(said.includes("nursing") ? [`Menyusui: ${ADVICE[kind].nursing}`] : []),
    ...(iso ? [`Isotretinoin: ${iso.until ? `enam bulan setelah obat terakhir jatuh pada ${date(iso.until)}. ` : ""}${ISOTRETINOIN.join(" ")}`] : []),
  ];
}
export function Advice({ notes, item, now, tz }: { notes: RoomNotes | null; item: string; now: string; tz: string }) {
  const lines = adviceLines(notes, item, todayAt(tz, new Date(now)));
  if (lines.length === 0) return null;
  return <section aria-label="Saran untuk pasien ini" className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-warning/40 bg-warning-soft px-4 py-3 text-sm [overflow-wrap:anywhere]"><p className="m-0 font-medium">{ADVICE_HEAD}</p>{lines.map((x) => <p key={x} className="m-0">{x}</p>)}</section>;
}
// C11 (0344): before a filler the room knows where the patient goes when a vessel is blocked. A clinic that never answered sees that too.
export function FillerRescue({ notes, item }: { notes: RoomNotes | null; item: string }) {
  if (!notes || notes.items.find((x) => x.plan_item_id === item)?.category !== "filler") return null;
  const r = notes.rescue;
  if (r?.kind === "own") return <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Penawar filler ada di klinik ini: ${r.product}, nomor ${r.license_no}.`}</p>;
  if (r?.kind === "hospital") return <p className={NOTE}>{`Klinik ini tidak punya penawar filler. Rujukan: ${r.hospital}, nomor ${r.phone}, ${r.minutes} menit.`}</p>;
  const text = r?.kind === "not_offered" ? "Dokter penanggung jawab mencatat bahwa klinik ini belum mengerjakan filler, karena penawar dan rumah sakit rujukannya belum ada." : "Penawar filler dan rumah sakit rujukannya belum dicatat.";
  return <p className="m-0 rounded-[var(--radius-group)] border border-warning/40 bg-warning-soft px-4 py-3 text-sm [overflow-wrap:anywhere]">{`${text} Tanyakan Penanggung Jawab Klinik sebelum mulai.`}</p>;
}
// C3: light or laser and an injection at the same visit. Information, no reason is asked.
export function SameVisitOrder({ notes, open }: { notes: RoomNotes | null; open: string[] }) {
  if (!notes?.advice) return null;
  const kinds = notes.items.filter((x) => open.includes(x.plan_item_id)).map((x) => ({ c: x.category, d: x.device_types ?? [] }));
  const light = kinds.some((k) => k.c === "laser_ablative" || k.c === "laser_non_ablative" || k.d.includes("ipl"));
  return light && kinds.some((k) => k.c === "toxin" || k.c === "filler" || k.c === "injection") ? <p className={NOTE}>Kerjakan laser atau IPL dulu, suntikan terakhir.</p> : null;
}

/** The letters of one treatment for its StartForm, which speaks of the performer chosen there and of nobody else (AU-clinical-9). */
export function lettersOf(notes: RoomNotes | null, item: string): Letters | null {
  if (!notes) return null;
  const open = notes.items.find((x) => x.plan_item_id === item)?.delegations.flatMap((d) => (d.state === "valid" ? [] : [{ staff_id: d.staff_id, state: d.state }])) ?? [];
  return { open, away: notes.away, hold: notes.hold };
}

// The doctor's confirmation of a treatment done under supervision, read back where the treatment stands.
export function Confirmed({ notes, item, tz }: { notes: RoomNotes | null; item: string; tz?: string }) {
  const c = notes?.items.find((x) => x.plan_item_id === item)?.confirmed;
  return c ? <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Dikonfirmasi ${c.by}, ${when(c.at, tz)}.${c.note ? ` Catatan: ${c.note}` : ""}`}</p> : null;
}

const WEEK = 7 * 86_400_000;
export function DeviceLines({ notes, item, execution, name, ctx, now, tz }: { notes: RoomNotes | null; item: string; execution: Execution; name: string; ctx: RenderedContext; now: string; /** the branch's clock: the day of the last session */ tz: string }) {
  if (!notes) return <p className="m-0 text-sm text-muted-foreground">Catatan alat belum dapat ditampilkan. Muat ulang halaman.</p>;
  const i = notes.items.find((x) => x.plan_item_id === item);
  if (!i || (i.lines.length === 0 && !(i.uses_device && notes.devices.length > 0))) return null;
  const open = Date.parse(now) - Date.parse(execution.started_at) < WEEK;
  const p = { ctx, execution: execution.id, name, devices: notes.devices, previous: i.previous.map((x) => ({ ...x, at: todayAt(tz, new Date(x.at)) })) };
  return (
    <section aria-label="Alat dan setelan" className="grid min-w-0 justify-items-start gap-2 [--target:var(--target-clinical)]">
      <h3 className="m-0 text-sm font-semibold">Alat dan setelan</h3>
      {i.lines.length > 0 && (
        <ul className="m-0 grid w-full min-w-0 list-none gap-2 p-0">
          {i.lines.map((l) => (
            <li key={l.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 [overflow-wrap:anywhere]">{`${l.device}, ${l.area}: ${l.settings}`} <span className="text-muted-foreground">{`(dicatat ${l.by})`}</span></span>
              {open && <DeviceForm {...p} fix={l} />}
            </li>
          ))}
        </ul>
      )}
      {i.lines.length === 0 && execution.outcome !== "clinic_stop" && <p className="m-0 text-sm text-warning">Setelan alat belum dicatat.</p>}
      {open && notes.devices.length > 0 && <DeviceForm {...p} />}
    </section>
  );
}
