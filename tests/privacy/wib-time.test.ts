// The typed time of a data leak, a notice or a request (outside review 25 Dec, packet 059): JavaScript moves 30 February to March, the clinic's record must not.
import { expect, it } from "vitest";
import { wibTime } from "../../src/lib/form";

it("reads the clinic's time in WIB and refuses a day or an hour that does not exist", () => {
  expect(wibTime("2026-12-20T09:30")).toEqual(new Date("2026-12-20T02:30:00Z"));
  for (const v of ["2026-02-30T10:00", "2026-04-31T09:00", "2026-13-01T10:00", "2026-12-20T25:00", "2026-12-20", "", "+010000-01-01T00", "-271821-04-20T00"]) expect(wibTime(v), v).toBeNull();
});
