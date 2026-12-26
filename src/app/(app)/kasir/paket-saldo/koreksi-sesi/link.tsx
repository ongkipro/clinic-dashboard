// The way from one counted session to its correction (P18): the cashier side may ask; everyone who reads the package sees a running or done one.
import Link from "next/link";
import { buttonVariants } from "../../../../../components/ui/button";
import type { PackageRow } from "../../../../../modules/packages/packages";

const ASKERS = new Set(["fo_cashier", "manager"]);
export function CorrectionLink({ s, role }: { s: PackageRow["sessions"][number]; role: string }) {
  const running = s.reversal === "requested" || s.reversal === "confirmed";
  if (s.state !== "reversed" && !(s.state === "redeemed" && (running || ASKERS.has(role)))) return null;
  return (
    <Link href={`/kasir/paket-saldo/koreksi-sesi/${s.id}`} aria-label={`${running || s.state === "reversed" ? "Lihat Koreksi" : "Salah Pasien"} sesi ${s.seq}`}
      className={`${buttonVariants({ variant: "ghost", size: "sm" })} no-underline`}>{running || s.state === "reversed" ? "Lihat Koreksi" : "Salah Pasien"}</Link>
  );
}
