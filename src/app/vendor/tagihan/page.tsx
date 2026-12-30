// Konsol Vendor › Tagihan Server (UX-43; Hybrid shadcn/ui Admin Console).
// The page rule is the menu rule (19 §3): vendor finance, platform owner and vendor auditor. Another vendor role gets the permission
// state inside the console, before the reader runs; RefusedScreen stays for gate-level refusals (network, inactive, 2FA).
import type { Metadata } from "next";
import { Building2, CalendarClock, Receipt, Wallet } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CopyText } from "../../../components/ui/copy-text";
import { KpiCard, KpiGrid } from "../../../components/dashboard/kpi-card";
import { SectionCard } from "../../../components/dashboard/section-card";
import { type DataColumn } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { TablePart } from "../../../components/templates/table-part";
import { RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { StatusBadge } from "../../../components/ui/status-badge";
import { NO_NAME } from "../../../modules/vendor/home/labels";
import { billingList, type BillingGates, type BillingTenantRow, type DecisionKind } from "../../../modules/vendor/billing/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { Attentions, ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen } from "../_lib/shell";
import { IN_TEXT, LINK, MUTED, ROW_HEAD, ROW_NAME, ROWS } from "../tenant/parts";
import { byDue, day, lateMessage, rupiah } from "./labels";
import { KIND, nearPkpLimit, SETTINGS_HREF } from "./pengaturan/labels";

export const metadata: Metadata = { title: "Tagihan Server" };

const HREF = "/vendor/tagihan";
const TITLE = "Tagihan Server";
const count = new Intl.NumberFormat("id-ID");

// The values that hold billing while they are empty (Q-13, Q-16, BILL-33; 0331): asked and approved on Pajak & Rekening.
const decisions = (g: BillingGates): { kind: DecisionKind; done: boolean }[] => [
  { kind: "tax_status", done: g.vendor_tax_status_set },
  { kind: "tax_treatment", done: g.tax_treatment_set },
  { kind: "bank_account", done: g.bank_account_set },
  { kind: "income_tax", done: g.income_tax_set },
  { kind: "settlement_rule", done: g.settlement_confirmed },
  { kind: "fee_bearer", done: g.fee_bearer !== null },
];

function Late({ t }: { t: BillingTenantRow }) {
  return t.oldest && t.oldest.late_days > 0 ? <StatusBadge tone="danger">{`Lewat ${count.format(t.oldest.late_days)} hari`}</StatusBadge> : null;
}
function Tell({ t }: { t: BillingTenantRow }) {
  if (!t.oldest || t.oldest.late_days === 0) return null;
  const to = t.contact ? [t.contact.name, t.contact.whatsapp ?? t.contact.email].filter(Boolean).join(", ") : null;
  return (
    <div className="grid min-w-0 justify-items-start">
      <CopyText text={lateMessage(t)!} name={`Pesan untuk ${t.name ?? "klinik ini"}`} label="Salin Pesan" size="sm" />
      {to ? <span className={MUTED}>{to}</span> : <Link prefetch={false} className={LINK} href={`/vendor/tenant/${t.id}`}>Isi kontak klinik</Link>}
    </div>
  );
}

export default async function TagihanPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);
  const r = await billingList(await vendorPool(), gate.caller);
  if (!r.ok && r.reason === "role_not_held") return shell(<PermissionState title={TITLE} href={HREF} />);
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const { gates } = r.data;
  const tenants = byDue(r.data.tenants);
  const totalOpen = tenants.reduce((acc, t) => acc + t.issued, 0);
  const totalOutstanding = tenants.reduce((acc, t) => acc + t.outstanding, 0);
  const totalReviews = tenants.reduce((acc, t) => acc + t.reviews, 0);
  const reviewing = tenants.filter((t) => t.reviews > 0);
  const asking = tenants.filter((t) => t.pending_requests > 0);
  const totalRequests = tenants.reduce((acc, t) => acc + t.pending_requests, 0);
  const late = tenants.reduce((acc, t) => acc + t.late_bills, 0);
  const lateClinics = tenants.filter((t) => t.late_bills > 0).length;
  const rows = decisions(gates);
  const waiting = rows.filter((c) => !c.done).length;
  const first = tenants.filter((t) => t.first_bill !== null);
  const transfers = tenants.filter((t) => t.transfers_waiting > 0);
  const slips = tenants.filter((t) => t.slips_waiting > 0);
  const missing = rows.filter((d) => !d.done);
  const filled = rows.filter((d) => d.done);
  const open = (t: BillingTenantRow) => `/vendor/tagihan/${t.id}`;
  const work = (t: BillingTenantRow) => [t.transfers_waiting > 0 && `${t.transfers_waiting} transfer menunggu konfirmasi`, t.slips_waiting > 0 && `${t.slips_waiting} bukti potong perlu diperiksa`]
    .filter(Boolean).join(", ");
  const decision = (d: (typeof rows)[number]) => (
    <li key={d.kind} className={ROW_HEAD} data-decision={d.kind} data-done={d.done}>
      <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
        <p className={ROW_NAME}>{KIND[d.kind].title}</p>
        {!d.done && <p className={MUTED}>{KIND[d.kind].held}</p>}
      </div>
      <StatusBadge tone={d.done ? "success" : "warning"}>{d.done ? "Sudah berlaku" : "Belum diisi"}</StatusBadge>
    </li>
  );
  const columns: [DataColumn<BillingTenantRow>, ...DataColumn<BillingTenantRow>[]] = [
    { id: "klinik", label: "Klinik", cell: (t) => <ItemCell name={t.name ?? NO_NAME} href={open(t)} /> },
    { id: "tempo", label: "Jatuh tempo", cell: (t) => (t.oldest ? <span className="flex flex-wrap items-center gap-2">{day(t.oldest.due_date)}<Late t={t} /></span> : "-") },
    { id: "terbuka", label: "Tagihan terbuka", numeric: true, cell: (t) => count.format(t.issued) },
    { id: "sisa", label: "Sisa tagihan", numeric: true, cell: (t) => rupiah(t.outstanding) },
    ...(totalReviews > 0 ? [{ id: "tinjauan", label: "Tinjauan", numeric: true, cell: (t: BillingTenantRow) => count.format(t.reviews) }] : []),
    ...(totalRequests > 0 ? [{ id: "pengajuan", label: "Pengajuan", numeric: true, cell: (t: BillingTenantRow) => count.format(t.pending_requests) }] : []),
    ...(late > 0 ? [{ id: "hubungi", label: "Hubungi", cell: (t: BillingTenantRow) => <Tell t={t} /> }] : []),
  ];
  // The row of a phone says the same in two lines: the money first, then the date and what waits.
  const line = (t: BillingTenantRow) => [t.oldest && `Jatuh tempo ${day(t.oldest.due_date)}`, t.reviews > 0 && `${count.format(t.reviews)} tinjauan`, t.pending_requests > 0 && `${count.format(t.pending_requests)} pengajuan`].filter(Boolean).join(", ");

  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead href={HREF} lead="Biaya server bulanan tiap klinik, tagihan, dan pengajuan perubahannya."
        actions={<Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`} href={SETTINGS_HREF}>Pajak & Rekening</Link>} />
      <Attentions items={[
        waiting > 0 && { href: SETTINGS_HREF, goes: "Buka Pajak & Rekening", text: `${waiting} nilai penagihan belum lengkap.` },
        gates.pending_decisions > 0 && { href: `${SETTINGS_HREF}#menunggu`, goes: "Lihat pengajuan", text: `${gates.pending_decisions} pengajuan nilai penagihan menunggu persetujuan.` },
        totalRequests > 0 && { href: asking.length === 1 ? `/vendor/tagihan/${asking[0].id}#pengajuan` : "#klinik", goes: "Lihat pengajuan", text: `${totalRequests} pengajuan perubahan biaya atau pembebasan menunggu persetujuan.` },
        nearPkpLimit(r.data.billed_this_year, r.data.is_pkp) && { href: SETTINGS_HREF, goes: "Buka Pajak & Rekening", text: `Tagihan tahun ini ${rupiah(r.data.billed_this_year)}, mendekati batas wajib PKP Rp4,8 miliar.` },
      ]} />
      {tenants.length > 0 && (
        <div className="@container min-w-0">
          <KpiGrid label="Ringkasan tagihan server" cols={4}>
            <KpiCard id="klinik-ditagih" icon={Building2} subject="main" label="Klinik ditagih" value={count.format(tenants.length)} note="Kena biaya bulanan" />
            <KpiCard id="tagihan-terbuka" icon={Receipt} subject="goods" label="Tagihan terbuka" value={count.format(totalOpen)} note="Belum lunas" />
            <KpiCard id="sisa-tagihan" icon={Wallet} subject="goods" label="Total sisa tagihan" value={rupiah(totalOutstanding)} note={`Dari ${count.format(totalOpen)} tagihan terbuka`} />
            <KpiCard id="lewat-tempo" icon={CalendarClock} subject="office" label="Lewat jatuh tempo" value={count.format(late)} note={lateClinics === 0 ? "Tidak ada yang terlambat" : `Dari ${count.format(lateClinics)} klinik`} />
          </KpiGrid>
        </div>
      )}
      {first.length > 0 && (
        <TablePart id="pertama" title="Menunggu tagihan pertama">
          <div data-rows=""><RowList label="Menunggu tagihan pertama">
            {first.map((t) => (
              <WorkRow key={t.id} mark={{ "data-first-bill": "true" }} name={t.name ?? NO_NAME} href={open(t)}
                detail={`Beroperasi sejak ${day(t.first_bill!.since)}. Biaya ${rupiah(t.first_bill!.fee)} sebulan${t.first_bill!.fee_default ? ", biaya standar" : ""}. ${t.first_bill!.bills} tagihan siap terbit.`}
                next={t.first_bill!.held ? <StatusBadge tone="warning">Tertahan: pajak belum lengkap</StatusBadge>
                  : <Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href={open(t)}>Periksa dan Terbitkan</Link>} />
            ))}
          </RowList></div>
        </TablePart>
      )}
      {(transfers.length > 0 || slips.length > 0) && (
        <TablePart id="diperiksa" title="Perlu diperiksa">
          <div data-rows=""><RowList label="Perlu diperiksa">
            {tenants.filter((t) => t.transfers_waiting > 0 || t.slips_waiting > 0).map((t) => <WorkRow key={t.id} name={t.name ?? NO_NAME} href={open(t)} detail={work(t)} />)}
          </RowList></div>
        </TablePart>
      )}
      {tenants.length === 0 ? (
        <ListEmpty title="Belum ada klinik yang ditagih.">Klinik muncul di sini setelah statusnya Aktif.</ListEmpty>
      ) : (
        // Open reviews only (0660): Keuangan closes one on the page of its clinic.
        <TablePart id="klinik" title="Klinik" description={totalReviews > 0 && <>{`${count.format(totalReviews)} hal perlu ditinjau di `}{reviewing.length === 1
          ? <Link prefetch={false} className={IN_TEXT} href={open(reviewing[0])}>{reviewing[0].name ?? "klinik tanpa nama"}</Link>
          : `${count.format(reviewing.length)} klinik, lihat Tinjauan di daftar ini`}.</>}>
          <TableOrRows label="Tagihan per klinik" columns={columns} rows={tenants} rowKey={(t) => t.id} from="48em" row={(t) => (
            <WorkRow key={t.id} name={t.name ?? NO_NAME} href={open(t)} badge={<Late t={t} />}
              detail={<><span className="block font-medium text-foreground tabular-nums">{t.issued > 0 ? `${count.format(t.issued)} tagihan terbuka, sisa ${rupiah(t.outstanding)}` : "Tidak ada tagihan terbuka"}</span>{line(t) && <span className="block">{line(t)}</span>}</>}>
              {t.oldest && t.oldest.late_days > 0 && <Tell t={t} />}
            </WorkRow>
          )} />
        </TablePart>
      )}
      <SectionCard id="keputusan" title="Nilai penagihan">
        {/* What is missing holds bills, so it stays in sight; what is in force is one line. */}
        {missing.length > 0 && <ul className={ROWS}>{missing.map(decision)}</ul>}
        {filled.length > 0 && <Disclosure summary={`${filled.length} nilai sudah berlaku`}><ul className={`${ROWS} pt-2`}>{filled.map(decision)}</ul></Disclosure>}
        <p className={MUTED}>Diajukan Keuangan atau Pemilik Platform, lalu disetujui Pemilik Platform lain di <Link prefetch={false} className={IN_TEXT} href={SETTINGS_HREF}>Pajak & Rekening</Link>.</p>
      </SectionCard>
    </div>,
  );
}
