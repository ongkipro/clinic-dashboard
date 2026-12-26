// "Seperti Catatan Terakhir" on Catat Sterilisasi (AU-goods-17): method, sterilizer, room and set come from the last entry; date, cycle number and result never do.
import { describe, expect, it, vi } from "vitest";
vi.mock("../../src/app/(app)/logbook/actions", () => ({ entryAction: vi.fn(), scheduleAction: vi.fn() }));
import { repeatOf } from "../../src/app/(app)/logbook/forms";

const last = { id: "e", kind: "sterilization", method: "steam", device_id: "d1", device_label: "Autoklaf 1", room_name: "Ruang Steril", items: "Set ekstraksi", cycle_no: "S-07", passed: true, performed_on: "2026-12-24", corrected: false } as never;
const devices = [{ id: "d1", name: "Autoklaf 1" }], rooms = [{ id: "r1", name: "Ruang Steril" }];
describe("Seperti Catatan Terakhir", () => {
  it("takes the four fields that repeat and nothing that says what happened this time", () => {
    expect(repeatOf(last, devices, rooms)).toEqual({ method: "steam", device: "d1", room: "r1", items: "Set ekstraksi" });
  });
  it("leaves out a sterilizer and a room out of use, and has nothing without an entry", () => {
    expect(repeatOf(last, [], [])).toEqual({ method: "steam", device: "", room: "", items: "Set ekstraksi" });
    expect(repeatOf(undefined, devices, rooms)).toBeUndefined();
  });
});
