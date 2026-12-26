// FF-4: a line above the start of a treatment when a room is booked for somebody else before this treatment would be over. A warning, never a block.
import { type Room, roomsBookedSoon } from "../../../modules/visits/walk-in/walk-in";
import { ownRead } from "../pemeriksaan/own-read";
import { time } from "./labels";

export async function RoomSoon({ visit, item, rooms, tz }: { visit: string; item: string; rooms: Room[]; tz: string }) {
  const soon = await ownRead("rooms-booked-soon", (db) => roomsBookedSoon(db, visit, item));
  const hit = rooms.filter((r) => soon?.[r.id]);
  if (hit.length === 0) return null;
  return <p role="note" className="m-0 rounded-lg border border-warning/30 bg-warning-soft/55 p-3 text-sm [overflow-wrap:anywhere]">{`Sudah dipesan untuk pasien lain sebelum tindakan ini selesai: ${hit.map((r) => `${r.name} mulai ${time(soon![r.id], tz)}`).join(", ")}. Pilih ruang lain bila bisa.`}</p>;
}
