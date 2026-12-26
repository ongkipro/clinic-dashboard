// Kartu Sisa Paket (MW-13): what the patient still has, on the paper of the cashier or as text. Pure, so the words are tested. What another patient shares is
// shown without money and without its owner: package_patient_get gives a beneficiary no more than that.
import type { PatientPackages } from "../../../../modules/packages/packages";
import type { PackageLeft } from "../../../../lib/ready-messages";

type Data = Pick<PatientPackages, "packages" | "shared_packages" | "balance"> & { patient: { name: string | null; mrn: string } | null };
const count = (s: { state: string }[]) => ({
  left: s.filter((x) => x.state === "available" || x.state === "reserved").length, reserved: s.filter((x) => x.state === "reserved").length, of: s.filter((x) => x.state !== "reversed").length });
/** Packages that can still be used; one whose last day is over is named on the paper, never offered in the text. */
const own = (p: Data) => p.packages.filter((x) => x.state === "active" && count(x.sessions).left > 0);

export function leftOf(p: Data, day: (d: string) => string): PackageLeft[] {
  return [...own(p).filter((x) => !x.ended).map((x) => ({ ...count(x.sessions), until: day(x.last_day), owed: x.outstanding })),
    ...p.shared_packages.filter((x) => !x.ended && count(x.sessions).left > 0).map((x) => ({ ...count(x.sessions), until: day(x.last_day), owed: 0 }))];
}

export function cardLines(p: Data, o: { clinic: string; branch: string | null; at: string; day: (d: string) => string; rp: (n: number) => string }): string[] {
  const block = (x: { name: string; ended: boolean; last_day: string; sessions: { state: string; service: string | null }[] }, tail: string[]) => {
    const by = new Map<string, { state: string }[]>();
    for (const s of x.sessions) by.set(s.service ?? "Layanan", [...(by.get(s.service ?? "Layanan") ?? []), s]);
    return ["", x.name, ...[...by].map(([service, s]) => { const c = count(s); return `${service}: sisa ${c.left} dari ${c.of} sesi${c.reserved > 0 ? `, ${c.reserved} sudah dipesan` : ""}`; }),
      `${x.ended ? "Sudah lewat masa berlaku" : "Berlaku sampai"} ${o.day(x.last_day)}`, ...tail];
  };
  const shared = p.shared_packages.filter((x) => count(x.sessions).left > 0);
  return [o.clinic, ...(o.branch ? [o.branch] : []), "", "Kartu Sisa Paket", [p.patient?.name, p.patient?.mrn].filter(Boolean).join(" · "), `Per ${o.at}`,
    ...(own(p).length + shared.length === 0 ? ["", "Tidak ada sesi paket yang tersisa."] : []),
    ...own(p).flatMap((x) => block(x, x.outstanding > 0 ? [`Belum dibayar  ${o.rp(x.outstanding)}`] : [])),
    ...shared.flatMap((x) => block(x, ["Dibagi oleh pemilik paket"])),
    ...(p.balance > 0 ? ["", `Saldo  ${o.rp(p.balance)}`] : []), "", "Kartu ini bukan bukti pembayaran."];
}
