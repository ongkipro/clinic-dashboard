// Konsol Pengelola › Penyiapan Klinik (UX-41, PR-59): every clinic between contract and opening, in the order somebody has to act: ready to
// open, still for days, waiting for KlinikMu, waiting for the clinic. Step, count, turn and age come from vendor_clinic_stage (0402); never
// patient, staff or clinical data (PR-60). Tenant names are React text (SEC-21).
// The page rule is the menu rule (19 §3, PR-87): onboarding and platform owner only; another vendor role gets the permission state
// before any reader runs.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SectionCard } from "../../../components/dashboard/section-card";
import type { DataColumn } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { buttonVariants } from "../../../components/ui/button";
import { Notice } from "../../../components/ui/notice";
import { PintuKhususScene } from "../_lib/scene";
import { call, consoleGate } from "../_lib/server";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type ClinicStage, stageView, STILL_DAYS } from "../../../modules/vendor/tenants/health";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen } from "../_lib/shell";
import { NO_NAME } from "../../../modules/vendor/home/labels";
import { type TenantRow, wibDay } from "../tenant/tenant-list";
import { Progress } from "../tenant/[id]/next-step";
import { MUTED, TEXT } from "../tenant/parts";

export const metadata: Metadata = { title: "Penyiapan Klinik" };

const HREF = "/vendor/onboarding";
const TITLE = "Penyiapan Klinik";
const count = new Intl.NumberFormat("id-ID");

type Prep = TenantRow & { stage: ClinicStage };
const GROUPS: { key: string; title: string; lead: string; of: (t: Prep) => boolean }[] = [
  { key: "siap", title: "Siap dibuka", lead: "Semua syarat selesai. Pemilik Platform menandai mulai beroperasi.", of: (t) => t.stage.step === "ready_to_open" },
  { key: "kami", title: "Menunggu KlinikMu", lead: "Langkah berikutnya ada di tim KlinikMu.", of: (t) => t.stage.step !== "ready_to_open" && stageView(t.stage).turn === "KlinikMu" },
  { key: "klinik", title: "Menunggu klinik", lead: "Langkah berikutnya ada di Owner klinik. Hubungi bila lama tidak berubah.", of: (t) => stageView(t.stage).turn === "Klinik" },
];
const longestFirst = (a: Prep, b: Prep) => b.stage.still_days - a.stage.still_days || a.created_at.localeCompare(b.created_at);

// Before the preparation starts the work is on the clinic's record (invitation, agreement, start); after that on the checklist.
const hrefOf = (t: Prep) => (t.state === "onboarding" ? `${HREF}/${t.id}` : `/vendor/tenant/${t.id}`);
const aboutOf = (t: Prep) => `${t.branch_code ? `Kode ${t.branch_code} · ` : ""}${count.format(t.branches)} cabang · ditambahkan ${wibDay(t.created_at)}`;
// Whoever has to talk to the clinic finds its contact and notes on the record.
function Next({ t }: { t: Prep }) {
  const theirs = stageView(t.stage).turn === "Klinik";
  const word = theirs ? "Lihat Kontak" : "Lanjutkan";
  return <Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href={theirs ? `/vendor/tenant/${t.id}` : hrefOf(t)} aria-label={`${word} ${t.name ?? NO_NAME}`}>{word}</Link>;
}

const COLUMNS: [DataColumn<Prep>, ...DataColumn<Prep>[]] = [
  { id: "klinik", label: "Klinik", cell: (t) => <ItemCell name={t.name ?? NO_NAME} href={hrefOf(t)} code={aboutOf(t)} /> },
  { id: "berikutnya", label: "Berikutnya", fill: true, cell: (t) => {
    const v = stageView(t.stage);
    return <>{v.next}{v.total !== null && v.done !== null && <span className="block text-xs text-muted-foreground">{`${count.format(v.done)} dari ${count.format(v.total)} selesai`}</span>}</>;
  } },
  { id: "berubah", label: "Terakhir berubah", cell: (t) => (
    <>{t.stage.still_days === 0 ? "Hari ini" : `${count.format(t.stage.still_days)} hari lalu`}{t.stage.still_days > STILL_DAYS && <span className="mt-1 block"><StatusBadge tone="warning">Lama diam</StatusBadge></span>}</>
  ) },
  { id: "aksi", label: "Aksi", cell: (t) => <Next t={t} /> },
];

/** The same clinic where the page is narrow. */
function Narrow({ t }: { t: Prep }) {
  const v = stageView(t.stage);
  const days = t.stage.still_days;
  return (
    <WorkRow name={t.name ?? NO_NAME} href={hrefOf(t)} badge={<StatusBadge tone={v.tone}>{v.word}</StatusBadge>} detail={aboutOf(t)} next={<Next t={t} />}>
      <p className={TEXT}><strong>Berikutnya:</strong> {v.next}</p>
      {v.total !== null && v.done !== null && <Progress done={v.done} total={v.total} label={`Kemajuan penyiapan ${t.name ?? NO_NAME}`} />}
      {days > STILL_DAYS
        ? <Notice tone="warning">{`Tidak ada perubahan ${count.format(days)} hari`}</Notice>
        : <p className={MUTED}>{days === 0 ? "Ada perubahan hari ini" : `Perubahan terakhir ${count.format(days)} hari lalu`}</p>}
    </WorkRow>
  );
}

export default async function OnboardingPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} art={<PintuKhususScene />} />);
  const r = await call<{ rows: TenantRow[] }>("vendor_console_tenants", gate.caller);
  if (!r.ok) throw new Error("vendor_console_tenants refused");
  const rows = r.data.rows.filter((t): t is Prep => t.stage !== null).sort(longestFirst);
  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead
        href={HREF}
        lead="Klinik dari kontrak sampai mulai beroperasi: sudah sejauh mana, apa berikutnya, dan siapa yang ditunggu."
        actions={<Link prefetch={false} className={`${buttonVariants()} no-underline`} href="/vendor/tenant/baru">Tambah Klinik</Link>}
      />
      {rows.length === 0 ? (
        <ListEmpty title="Tidak ada klinik yang sedang disiapkan." action={<Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href="/vendor/tenant">Buka Klinik</Link>}>
          Klinik tampil di sini sejak ditambahkan sampai mulai beroperasi.
        </ListEmpty>
      ) : (
        GROUPS.map((g) => ({ ...g, rows: rows.filter(g.of) })).filter((g) => g.rows.length > 0).map((g) => (
          <SectionCard key={g.key} id={`tahap-${g.key}`} title={`${g.title} (${count.format(g.rows.length)})`} description={g.lead}>
            <TableOrRows label={g.title} columns={COLUMNS} rows={g.rows} rowKey={(t) => t.id} from="48em" row={(t) => <Narrow key={t.id} t={t} />} />
          </SectionCard>
        ))
      )}
    </div>,
  );
}
