// Laporan (19 §2.13; PLAN section 2): the reports the acting role has, in menu order, one card each. The cards are the nav pages under
// "laporan" (nav.ts), so the cards, the menu and each report's own guard name the same roles. It reads no tenant data.
import { BookOpen, Boxes, CalendarClock, ChartColumn, Clock, FlaskConical, Gift, IdCard, type LucideIcon, Megaphone, Package, ReceiptText, Route, Scale, SearchCheck, Sparkles, UserRoundX, Users } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { listedUnder } from "../../../components/shell/nav";
import { LinkCards } from "../../../components/templates/rows";
import { PageTitle } from "../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { requestContext } from "../../../modules/org/context/store";
import { REPORT_NOTE } from "./notes";

export const metadata: Metadata = { title: "Laporan" };

// By nav page id, as REPORT_NOTE.
const ICON: Record<string, LucideIcon> = {
  "laporan-penjualan": ReceiptText, "laba-cabang": Scale, "laporan-perawatan": Sparkles, "laporan-pasien": Users, "pasien-hilang": UserRoundX, "laporan-paket": Package, "laporan-staf": IdCard, "laporan-operasional": CalendarClock,
  "laporan-stok": Boxes, "laporan-pemakaian": FlaskConical, "laporan-marketing": Megaphone, "laporan-audit": SearchCheck, "laporan-gratis": Gift, atribusi: Route, "laporan-terjadwal": Clock, "kamus-kpi": BookOpen,
};

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const reports = rc.kind === "ok" ? listedUnder(rc.active.context.actingRole, "laporan") : [];
  if (reports.length === 0) return <PermissionState object="laporan" page="/laporan" />;
  return (
    <LinkCards label="Daftar laporan" items={reports.map((p) => {
      const Icon = ICON[p.id] ?? ChartColumn;
      return { href: p.href, title: p.label, note: REPORT_NOTE[p.id], icon: <Icon aria-hidden="true" /> };
    })} />
  );
}

export default function LaporanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Laporan" subtitle="Pilih laporan yang ingin dilihat. Periode dan cabang dipilih di dalamnya." />
      <Suspense fallback={<LoadingList rows={6} label="Memuat daftar laporan" />}>
        <Body />
      </Suspense>
    </main>
  );
}
