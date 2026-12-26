// Figures of the goods pages that contradicted each other to an outside reader (24 Dec 2026): what a depot shows first, how near a date is, and
// the first answer to a lead that is older than the lead itself.
import { expect, it } from "vitest";
import { answered } from "../../src/app/(app)/lead/labels";
import { inOrder } from "../../src/app/(app)/stok/depot/model";
import { nearTone } from "../../src/app/(app)/stok/labels";

const h = (batch_id: string, expiry: string, quantity = 1, unfit: string | null = null) => ({ item_id: batch_id, name: batch_id, unit: "pcs", batch_id, batch_no: batch_id, expiry, quantity, unfit });

it("a depot shows what may not be used first, then the nearest date, and marks a date inside the branch's warning", () => {
  const rows = inOrder([h("far", "2027-12-01"), h("empty", "2026-12-25", 0), h("near", "2027-01-11"), h("held", "2027-12-31", 2, "recalled")], "2026-12-24", 90);
  expect(rows.map((r) => [r.batch_id, r.near])).toEqual([["held", null], ["near", 18], ["far", null]]);
});
it("a near date is amber, red is only for what may no longer be used", () => {
  expect([0, 1, 30, 90, 91, 150].map(nearTone)).toEqual(["danger", "warning", "warning", "warning", "neutral", "neutral"]);
});
it("an answer older than the lead has no speed", () => {
  const at = (first_response_at: string | null, response_minutes: number | null) => answered({ created_at: "2026-12-24T01:45:00Z", first_response_at, response_minutes });
  expect(at(null, null)).toBeNull();
  expect(at("2026-12-24T00:33:00Z", 0)).toBe("Sudah dibalas di Pesan sebelum menjadi lead");
  expect(at("2026-12-24T01:45:30Z", 0)).toBe("Dibalas dalam < 1 menit");
  expect(at("2026-12-24T01:52:00Z", 7)).toBe("Dibalas dalam 7 menit");
  expect(at("2026-12-24T08:52:00Z", 427)).toBe("Dibalas dalam 7 jam"); // as "Belum dibalas 7 jam", not 427 minutes
});
