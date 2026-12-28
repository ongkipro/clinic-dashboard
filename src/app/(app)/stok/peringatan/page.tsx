// Peringatan Stok (PR-89, RES3B-04; PLAN rank 26): what needs attention now, at the active branch or over all branches: items below their
// minimum, batches near or past their expiry, opened vials past their use-by, registration numbers that end within 90 days (0388). The limits are the clinic's settings; the bell tells each once.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { Wallet } from "lucide-react";
import { Suspense } from "react";
import { DashboardCell, DashboardGrid, fillRows } from "../../../../components/dashboard/page";
import { CardNote } from "../../../../components/dashboard/section-card";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { ListPage, Row, RowList } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { StockAlert, StockAlertKind } from "../../../../modules/inventory/alerts/alerts";
import { isTab, NotOkState, Section, UntilBadge } from "../frame";
import { date, nearTone, ORDERERS, orderedText, qty, when } from "../labels";
import { ROOM_STOCK } from "../../ruang/stok/link";
import { ASKERS } from "../permintaan/data";
import { loadAlerts } from "./data";

export const metadata: Metadata = { title: "Peringatan Stok" };
const TITLE = "Peringatan Stok";
const ASK = "/stok/permintaan/baru?dari=menipis";
const SECTIONS: [kind: StockAlertKind | "registration" | "tester", title: string, note: string, none: string][] = [
  ["low", "Di bawah minimum", "Batas minimum diatur per item di Master Item.", "Semua item di atas minimum."],
  ["near_expiry", "Mendekati atau lewat kedaluwarsa", "Batch yang perlu dipakai dulu atau dimusnahkan.", "Tidak ada batch yang mendekati kedaluwarsa."],
  ["registration", "Izin edar hampir habis atau berakhir", "Diingatkan 90 dan 30 hari sebelumnya. Bila sudah diperpanjang, isi tanggal barunya di Master Item. Bila tidak, Apoteker memutuskan apakah barangnya masih dipakai atau dijual.", "Tidak ada izin edar yang berakhir dalam 90 hari."],
  ["vial_lapsed", "Vial terbuka lewat batas pakai", "Sisa vial ini tidak boleh dipakai lagi.", "Tidak ada vial yang lewat batas pakai."],
  ["tester", "Tester perlu diganti", "Tester yang batas pakainya tinggal 7 hari atau sudah lewat.", "Tidak ada tester yang perlu diganti."],
];
const left = (d: number) => (d < 0 ? `lewat ${-d} hari` : d === 0 ? "hari ini" : `${d} hari lagi`);

function text(a: StockAlert): string {
  if (a.kind === "low") return `Layak pakai ${qty(a.quantity, a.unit)}, minimum ${qty(a.min_qty, a.unit)}`;
  if (a.kind === "near_expiry") return `${qty(a.quantity, a.unit)}, batch ${a.batch_no}, kedaluwarsa ${date(a.expiry!)}`;
  return `Sisa ${qty(a.quantity, a.unit)}, batch ${a.batch_no}${a.depot ? `, ${a.depot}` : ""}, batas pakai ${when(a.use_by!)}`;
}
function Badge({ a, ordered }: { a: StockAlert; ordered: boolean }) {
  if (a.kind === "low") return a.quantity <= 0 ? <StatusBadge tone="danger">Habis</StatusBadge> : <StatusBadge tone={ordered ? "neutral" : "warning"}>{ordered ? "Rendah, sudah dipesan" : "Rendah"}</StatusBadge>;
  if (a.kind === "near_expiry") return a.days_left! <= 0 ? <StatusBadge tone="danger">{a.days_left === 0 ? "Kedaluwarsa hari ini" : "Kedaluwarsa"}</StatusBadge> : <StatusBadge tone={nearTone(a.days_left!)}>{left(a.days_left!)}</StatusBadge>;
  return <StatusBadge tone="danger">Lewat batas pakai</StatusBadge>;
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const x = await loadAlerts(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (x.kind !== "ok") return <NotOkState d={x} title={TITLE} page="/stok/peringatan" />;
  const d = x.data;
  const branch = new Map(d.branches.map((b) => [b.id, b]));
  const wide = !["manager", "pharmacist"].includes(d.role);
  const shown = d.chosen ? [branch.get(d.chosen)!] : d.branches;
  const terms = [...new Set(shown.map((b) => b.near_expiry_days))];
  const term = terms.length === 1 ? `${terms[0]} hari` : shown.map((b) => `${b.near_expiry_days} hari di ${b.name}`).join(", ");
  // the card with something that is out or may no longer be used comes first
  const urgent = (kind: string) => (kind === "tester" ? d.testers.some((t) => t.days_left < 0) : kind === "registration" ? d.registrations.some((r) => r.days_left < 0) : d.alerts.some((a) => a.kind === kind && (kind === "low" ? a.quantity <= 0 : kind === "vial_lapsed" || a.days_left! <= 0)));
  const count = (kind: string) => (kind === "tester" ? d.testers.length : kind === "registration" ? d.registrations.length : d.alerts.filter((a) => a.kind === kind).length);
  const orders = ORDERERS.has(d.role), ask = ASKERS.has(d.role);
  // a kind with nothing in it is a sentence under the cards, not a card
  const calm = SECTIONS.filter(([kind]) => count(kind) === 0).map(([, , , none]) => none).join(" ");
  const sections = SECTIONS.filter(([kind]) => count(kind) > 0).sort(([a], [b]) => Number(urgent(b)) - Number(urgent(a)));
  return (
    <ListPage as="section" title={TITLE} subtitle="Stok yang perlu dipesan, didahulukan, atau dibuang."
      secondary={[...(ASKERS.has(d.role) ? [ROOM_STOCK] : []), ...(d.role !== "pharmacist" && !isTab(d.role, "peringatan-stok", "nilai-stok") ? [{ label: "Nilai Stok", href: "/stok/nilai", icon: <Wallet /> }] : [])]}
      branch={wide && <BranchSelect all ctx={{ b: "" }} branches={d.branches} active={d.chosen ?? ""} path="/stok/peringatan" />}
      state={sections.length > 0 ? { kind: "rows" } : { kind: "empty", message: calm }}>
      <DashboardGrid>
      {fillRows(sections.map(([kind, title, note]) => ({ kind, title, note, span: { t2: 6, t3: 6, t4: 6 } as const }))).map(({ kind, title, note, span }) => {
        const rows = d.alerts.filter((a) => a.kind === kind);
        return (
          <DashboardCell key={kind} span={span}>
          <Section id={kind} title={`${title} (${count(kind)})`} description={kind === "near_expiry" && term ? `Diperingatkan ${term} sebelum kedaluwarsa.` : note} link={kind === "low" && ask && !orders ? { href: ASK, label: "Minta Barang" } : undefined}>
            {kind !== "low" && d.role === "pharmacist" && rows.some((a) => a.kind === "vial_lapsed" || (a.days_left ?? 1) <= 0) && (
              <Link href={kind === "near_expiry" ? "/stok/pemusnahan" : `/stok/item/${rows[0].item_id}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "self-start justify-self-start no-underline")}>{kind === "near_expiry" ? "Buka Pemusnahan" : "Buka Itemnya"}</Link>
            )}
            {/* N09: who may order fills a PO from this list, per branch: each item up to its target. GF-3: or ask another branch or Pembelian for them */}
            {kind === "low" && orders && (
              <div className="flex min-w-0 flex-wrap gap-2">
                {shown.filter((b) => rows.some((a) => a.branch_id === b.id)).map((b) => (
                  <Link key={b.id} href={`/pembelian/po/baru?dari=menipis${wide ? `&cabang=${b.id}` : ""}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>{shown.length > 1 ? `Buat PO ${b.name}` : "Buat PO"}</Link>
                ))}
                {ask && <Link href={ASK} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Minta Barang</Link>}
              </div>
            )}
            {kind === "tester" ? (
              <RowList label={title}>
                {d.testers.map((t) => <Row key={t.id} href={["pharmacist", "owner", "manager", "auditor"].includes(d.role) ? `/stok/sampel${wide ? `?cabang=${t.branch_id}` : ""}` : `/stok/item/${t.item_id}`} title={t.item.name} badge={<StatusBadge tone={t.days_left < 0 ? "danger" : "warning"}>{t.days_left < 0 ? "Lewat batas pakai" : left(t.days_left)}</StatusBadge>}
                  subtitle={[`Dibuka ${date(t.opened_on)}, pakai sampai ${date(t.use_before)}`, t.note, wide && !d.chosen && branch.get(t.branch_id)?.name].filter(Boolean).join(" · ")} />)}
              </RowList>
            ) : kind === "registration" ? (
              <RowList label={title}>
                {d.registrations.map((r) => (
                  <Row key={r.item_id} href={`/stok/item/${r.item_id}${d.chosen && wide ? `?cabang=${d.chosen}` : ""}`} title={r.name} badge={<UntilBadge days={r.days_left} />}
                    subtitle={[`${r.registration_no}, ${r.days_left < 0 ? "berakhir" : "berlaku sampai"} ${date(r.until)}`, r.quantity > 0 ? `Sisa ${qty(r.quantity, r.unit)}` : "Stok kosong", r.checked_on && `Dicek ${date(r.checked_on)}`].filter(Boolean).join(" · ")} />
                ))}
              </RowList>
            ) : (
              <RowList label={title}>
                {rows.map((a) => (
                  <Row key={a.vial_id ?? a.batch_id ?? `${a.branch_id}${a.item_id}`} href={`/stok/item/${a.item_id}${wide ? `?cabang=${a.branch_id}` : ""}`} title={a.name} badge={<Badge a={a} ordered={d.onOrder.some((o) => o.item_id === a.item_id && o.branch_id === a.branch_id)} />}
                    subtitle={[text(a), kind === "low" && orderedText(d.onOrder.filter((o) => o.item_id === a.item_id && o.branch_id === a.branch_id), a.unit), wide && !d.chosen && branch.get(a.branch_id)?.name, a.alerted_at && `Diberitahukan ${when(a.alerted_at)}`].filter(Boolean).join(" · ")} />
                ))}
              </RowList>
            )}
          </Section>
          </DashboardCell>
        );
      })}
      </DashboardGrid>
      {calm && <CardNote>{calm}</CardNote>}
    </ListPage>
  );
}

export default function PeringatanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
