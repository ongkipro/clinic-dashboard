// What a stored receipt shows: no empty patient or tax line, and a cancelled one no longer asks to be kept as proof of payment.
import { expect, it } from "vitest";
import { receiptLines } from "../../src/app/(app)/kasir/struk/body";

const body = "NPWP -\nStruk KW-1\n25-12-2026 13:47\nPasien - · -\nTunai Rp275.000\nSimpan struk ini sebagai bukti pembayaran.";
it("a sale without a patient has no patient line; a patient keeps hers", () => {
  expect(receiptLines(body)).toEqual(["Struk KW-1", "25 Des 2026, 13.47 WIB", "Tunai Rp275.000", "Simpan struk ini sebagai bukti pembayaran."]);
  expect(receiptLines("Pasien Dewi · RM-1")).toEqual(["Pasien Dewi · RM-1"]);
});
it("a cancelled receipt leaves the proof sentence out and keeps every amount", () => {
  expect(receiptLines(body, true)).toEqual(["Struk KW-1", "25 Des 2026, 13.47 WIB", "Tunai Rp275.000"]);
});
