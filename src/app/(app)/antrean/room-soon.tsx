// FF-4, ALT-3: a line above the start of a treatment when a room is in use now, or kept or booked for somebody else before this treatment would be over. A warning,
// never a block and never a name: two beds in one room are normal in many clinics.
import { Notice } from "../../../components/ui/notice";
import { type Room, roomsBookedSoon, roomsInUse } from "../../../modules/visits/walk-in/walk-in";
import { ownRead } from "../pemeriksaan/own-read";
import { time } from "./labels";

export async function RoomSoon({ visit, item, rooms, tz }: { visit: string; item: string; rooms: Room[]; tz: string }) {
  const [soon, use] = await Promise.all([ownRead("rooms-booked-soon", (db) => roomsBookedSoon(db, visit, item)), ownRead("rooms-in-use", (db) => roomsInUse(db, visit, item))]);
  const busy = rooms.filter((r) => use?.[r.id]?.since);
  // the earliest of who has arrived and who comes later
  const from = (id: string) => [soon?.[id]?.getTime(), use?.[id]?.held_from && Date.parse(use[id].held_from)].filter((x): x is number => typeof x === "number").sort((a, b) => a - b)[0];
  const kept = rooms.filter((r) => from(r.id) !== undefined);
  if (busy.length + kept.length === 0) return null;
  return (
    <Notice tone="note">{[
      busy.length > 0 && `${busy.map((r) => `${r.name} sedang dipakai sejak ${time(new Date(use![r.id].since!), tz)}`).join(", ")}. Pilih ruang lain bila bisa.`,
      kept.length > 0 && `Sudah dipesan untuk pasien lain sebelum tindakan ini selesai: ${kept.map((r) => `${r.name} mulai ${time(new Date(from(r.id)), tz)}`).join(", ")}. Pilih ruang lain bila bisa.`,
    ].filter(Boolean).join(" ")}</Notice>
  );
}
