// Ruang Saya (UX-60, 19 §2.1; T-107): the nurse/therapist home, wired to existing readers (data.ts). Rendered by ../page.tsx
// (/ringkasan/peran) when the acting role is nurse or therapist; not a route of its own.
// Jadwal ruang hari ini = today's room visits grouped by room, as in Ruang (UX-9) → the visit in Ruang.
// Pasien berikutnya = a checked-in patient, who can start now first, then the longest waiting (next.ts), name, MRN, arrival and service → the visit in Ruang. Janji berikutnya
// = the next booking, who has not arrived → that day in Jadwal. The page refreshes itself (rank 7).
// Komisi saya bulan ini = target_mine's commission_net for this month (gross + adjustments; K17 earned, Panel 2 slice 4).
import { FILLED_LATER } from "../../../../../components/shell/filled-later";
import { WhenOpen } from "../../../../../components/shell/not-open";
import { PageTitle } from "../../../../../components/templates/templates";
import { EmptyState } from "../../../../../components/ui/states";
import { WorklistRefresh } from "../../../../../components/ui/worklist-refresh";
import type { ActingContext } from "../../../../../modules/org/identity";
import type { RoomList, RoomVisit, Waits } from "../../../../../modules/treatment/treatment";
import { waitMinutes, waitText } from "../../../pemeriksaan/worklist";
import { STATE_LABEL } from "../../../ruang/labels";
import { withChoice } from "../../../ruang/record-text";
import { type RoomGroup, type RoomSlot, RuangSayaView, type Widget } from "../ruang-saya-view";
import { loadRuangSaya, type Read } from "./data";
import { finished, isReady, nextPatient, roomOrder, waitWords } from "./next";

const SELF = "/ringkasan/peran";

function widget<T, U>(r: Read<T>, object: string, map: (d: T) => U): Widget<U> {
  if (r.kind === "ok") return { kind: "ok", data: map(r.data) };
  if (r.kind === "permission") return { kind: "permission", object };
  return { kind: "error", message: `${object[0].toUpperCase()}${object.slice(1)} belum dapat ditampilkan. Tidak ada yang berubah.`, retryHref: SELF };
}

// A visit's operational status, from the same execution states Ruang shows. Not started: whether it can start, or the step it still waits for in a
// word; no clinical text.
export function status(v: RoomVisit, now: string, waits: Waits | null): RoomSlot["status"] {
  // a finished visit is "done" (success); the locked tone is reserved for signed records and locked periods (DESIGN.md)
  if (v.closed) return { tone: "success", label: "Kunjungan selesai" };
  const ex = v.items.map((i) => i.execution);
  if (finished(v, waits)) return { tone: "success", label: STATE_LABEL.finished };
  const live = ex.find((e) => e && e.state !== "finished");
  if (live) return { tone: "warning", label: STATE_LABEL[live.state] };
  if (ex.some((e) => e?.state === "finished")) return { tone: "warning", label: "Sebagian selesai" };
  const since = waitText(waitMinutes(v.checked_in_at, now));
  if (isReady(v, waits)) return { tone: "success", label: `Siap dimulai · ${since}` };
  const still = waitWords(withChoice(waits?.get(v.visit_id) ?? [], v.steps));
  return { tone: "neutral", label: `${still ? `Belum siap: ${still}` : "Belum dimulai"} · ${since}` };
}

// "Facial Glow, Facial Glow" read as a duplicate: the same service twice is "Facial Glow × 2"
function services(names: string[]): string {
  const n = new Map<string, number>();
  for (const x of names) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n.entries()].map(([x, c]) => (c > 1 ? `${x} ×\u00a0${c}` : x)).join(", ") || "Tindakan";
}

const slotOf = (v: RoomVisit, now: string, waits: Waits | null): RoomSlot => ({
  id: v.visit_id, href: `/ruang/${v.visit_id}`, at: v.checked_in_at, atLabel: "Datang",
  patientName: v.patient_name, patientMrn: v.patient_mrn, serviceName: services(v.items.map((i) => i.name)), mine: v.mine, status: status(v, now, waits), done: v.closed || finished(v, waits),
});

function groups({ visits, now }: RoomList, waits: Waits | null): RoomGroup[] {
  const m = new Map<string, RoomGroup>();
  for (const v of roomOrder(visits, waits)) {
    const key = v.room?.id ?? "";
    const g = m.get(key) ?? { key: key || "none", roomName: v.room?.name ?? "Ruang belum ditentukan", slots: [] };
    g.slots.push(slotOf(v, now, waits));
    m.set(key, g);
  }
  // Same order as Ruang: rooms by name, "belum ditentukan" last.
  return [...m.entries()].sort(([a, x], [b, y]) => (a === "" ? 1 : b === "" ? -1 : x.roomName.localeCompare(y.roomName, "id"))).map(([, g]) => g);
}

export async function RuangSayaHome({ context }: { context: ActingContext }) {
  const d = await loadRuangSaya(context);
  if (d.kind === "no-branch") return <><PageTitle title="Ruang Saya" /><EmptyState message="Pilih cabang aktif di Saya › Ganti Cabang." /></>;
  return (
    <WhenOpen before={<><PageTitle title="Ruang Saya" /><EmptyState message={FILLED_LATER} /></>}>
    <RuangSayaView
      branchName={d.branchName}
      today={d.today}
      timeZone={d.timeZone}
      schedule={widget(d.rooms, "jadwal ruang", (l) => groups(l, d.waits))}
      nextPatient={widget(d.rooms, "jadwal ruang", (l) => {
        const v = nextPatient(l.visits, d.waits);
        return v && slotOf(v, l.now, d.waits);
      })}
      // The established Jadwal day link (jadwal/page.tsx "Kelola"); today is the appointment's branch-local day.
      booking={widget(d.booking, "janji berikutnya", (a) => a && {
        at: a.startsAt.toISOString(), patientName: a.patientName, serviceName: a.serviceName, href: `/jadwal?cabang=${d.branchId}&tampilan=hari&tanggal=${d.today}`,
      })}
      commission={widget(d.commission, "komisi saya", (t) => ({
        month: t.period,
        amount: t.scorecard.commission_net,
        basis: "Perkiraan komisi bulan ini setelah penyesuaian; dibayar setelah batch disetujui",
        // F1-20: Komisi Saya (nav OWN incl. N T) reads ?bulan=YYYY-MM and lists the lines behind this figure (a quarterly target period has no
        // single month to open, so it opens the current month)
        href: /^\d{4}-\d{2}$/.test(t.period) ? `/saya/komisi?bulan=${t.period}` : "/saya/komisi",
      }))}
    />
    <WorklistRefresh />
    </WhenOpen>
  );
}
