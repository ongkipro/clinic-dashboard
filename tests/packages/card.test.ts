// MW-13: Kartu Sisa Paket: the paper names the treatments, the text to copy does not (W-10); what is shared with the patient carries no money.
import { describe, expect, it } from "vitest";
import { cardLines, leftOf } from "../../src/app/(app)/kasir/paket-saldo/card";
import { packageLeftText } from "../../src/lib/ready-messages";

const s = (service: string, ...states: string[]) => states.map((state) => ({ service, state }));
const pack = (x: object) => ({ name: "Paket Glow", state: "active", ended: false, last_day: "2027-01-24", outstanding: 0, sessions: s("Laser Toning", "redeemed", "redeemed", "reversed", "reserved", "available"), ...x });
const data = (packages: object[], shared: object[] = [], balance = 0) => ({ patient: { name: "Sari Uji", mrn: "RM-1" }, packages, shared_packages: shared, balance }) as unknown as Parameters<typeof cardLines>[0];
const rp = (n: number) => `Rp${n}`;
const paper = (d: ReturnType<typeof data>) => cardLines(d, { clinic: "Klinik Uji", branch: "Kemang", at: "25 Des 2026, 10.00 WIB", day: (x) => x, rp }).join("\n");
const text = (d: ReturnType<typeof data>) => packageLeftText({ clinic: "Klinik Uji", contact: "WhatsApp 0812" }, { name: "Sari Uji", branch: "Kemang", booking: null }, "25 Des 2026", leftOf(d, (x) => x), d.balance);

describe("Kartu Sisa Paket", () => {
  it("counts used and left per treatment, says the last day, what is owed and the balance", () => {
    const d = data([pack({ outstanding: 500_000, sessions: [...s("Laser Toning", "redeemed", "reserved", "available"), ...s("Facial", "available")] })], [], 150_000);
    expect(paper(d)).toContain("Paket Glow\nLaser Toning: sisa 2 dari 3 sesi, 1 sudah dipesan\nFacial: sisa 1 dari 1 sesi\nBerlaku sampai 2027-01-24\nBelum dibayar  Rp500000\n\nSaldo  Rp150000");
    expect(paper(d)).toContain("Per 25 Des 2026, 10.00 WIB");
    expect(text(d)).toBe("Halo Sari Uji, ini Klinik Uji Kemang. Paket Anda per 25 Des 2026: sisa 3 dari 4 sesi (1 sudah dipesan), berlaku sampai 2027-01-24, belum dibayar Rp500.000. Saldo Anda Rp150.000. Pertanyaan: WhatsApp 0812.");
  });
  it("a corrected session is no session; an ended package is marked on the paper and left out of the text; two packages are numbered without names", () => {
    const d = data([pack({}), pack({ name: "Paket Lama", ended: true, last_day: "2026-12-01" }), pack({ name: "Paket Acne", sessions: s("Peeling", "available") }), pack({ name: "Habis", sessions: s("Facial", "redeemed") })]);
    expect(paper(d)).toContain("Laser Toning: sisa 2 dari 4 sesi");
    expect(paper(d)).toContain("Sudah lewat masa berlaku 2026-12-01");
    expect(paper(d)).not.toContain("Habis");
    expect(text(d)).toContain("1. sisa 2 dari 4 sesi (1 sudah dipesan), berlaku sampai 2027-01-24\n2. sisa 1 dari 1 sesi");
    for (const word of ["Laser", "Peeling", "Acne", "Glow"]) expect(text(d)).not.toContain(word);
  });
  it("what another patient shares has no money and no name; nothing left says so", () => {
    const d = data([], [{ ...pack({ name: "Paket Ibu", outstanding: undefined }), shared_from: { name: "Ibu Rahma" } }]);
    expect(paper(d)).toContain("Paket Ibu");
    expect(paper(d)).toContain("Dibagi oleh pemilik paket");
    expect(paper(d)).not.toMatch(/Rahma|Belum dibayar/);
    expect(paper(data([]))).toContain("Tidak ada sesi paket yang tersisa.");
    expect(text(data([]))).toContain("tidak ada sesi paket yang tersisa");
  });
});
