// Konsol Pengelola › Penyiapan Klinik (UX-41, PR-59): every clinic between contract and opening, in the order somebody has to act: ready to
// open, still for days, waiting for KlinikMu, waiting for the clinic. Step, count, turn and age come from vendor_clinic_stage (0402); never
// patient, staff or clinical data (PR-60). Tenant names are React text (SEC-21).
// The page rule is the menu rule (19 §3, PR-87): onboarding and platform owner only; another vendor role gets the permission state
// before any reader runs.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { call, consoleGate } from "../_lib/server";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type ClinicStage, stageView, STILL_DAYS } from "../../../modules/vendor/tenants/health";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen } from "../_lib/shell";
import { NO_NAME, type TenantRow, wibDay } from "../tenant/tenant-list";
import { Progress } from "../tenant/[id]/next-step";
import s from "../_lib/console.module.css";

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
  return <Link prefetch={false} className={`${s.plain} whitespace-nowrap`} href={theirs ? `/vendor/tenant/${t.id}` : hrefOf(t)} aria-label={`${word} ${t.name ?? NO_NAME}`}>{word}</Link>;
}

function Row({ t }: { t: Prep }) {
  const v = stageView(t.stage);
  const days = t.stage.still_days;
  return (
    <tr>
      <th scope="row"><Link prefetch={false} className={s.rowLink} href={hrefOf(t)}>{t.name ?? NO_NAME}</Link><p className={s.help}>{aboutOf(t)}</p></th>
      <td>
        {v.next}
        {v.total !== null && v.done !== null && <p className={s.help}>{`${count.format(v.done)} dari ${count.format(v.total)} selesai`}</p>}
      </td>
      <td>{days === 0 ? "Hari ini" : `${count.format(days)} hari lalu`}{days > STILL_DAYS && <p className="m-0"><StatusBadge tone="warning">Lama diam</StatusBadge></p>}</td>
      <td><Next t={t} /></td>
    </tr>
  );
}

function Card({ t }: { t: Prep }) {
  const v = stageView(t.stage);
  const href = hrefOf(t);
  return (
    <li className={s.card}>
      <div className={`${s.rowHead} items-center!`}>
        <Link prefetch={false} className={s.cardLink} href={href}>{t.name ?? NO_NAME}</Link>
        <div className="shrink-0"><StatusBadge tone={v.tone}>{v.word}</StatusBadge></div>
      </div>
      <p className={s.boxMuted}>{aboutOf(t)}</p>
      {v.total !== null && v.done !== null && <Progress done={v.done} total={v.total} label={`Kemajuan penyiapan ${t.name ?? NO_NAME}`} />}
      <p className={s.boxText}><strong>Berikutnya:</strong> {v.next}</p>
      <p className={t.stage.still_days > STILL_DAYS ? s.warnNotice : s.boxMuted}>
        {t.stage.still_days === 0 ? "Ada perubahan hari ini" : t.stage.still_days > STILL_DAYS ? `Tidak ada perubahan ${count.format(t.stage.still_days)} hari` : `Perubahan terakhir ${count.format(t.stage.still_days)} hari lalu`}
      </p>
      <div className={s.actions}><Next t={t} /></div>
    </li>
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
    <div className={s.page}>
      <PageHead
        href={HREF}
        lead="Klinik dari kontrak sampai mulai beroperasi: sudah sejauh mana, apa berikutnya, dan siapa yang ditunggu."
        actions={<Link prefetch={false} className={s.primary} href="/vendor/tenant/baru">Tambah Klinik</Link>}
      />
      {rows.length === 0 ? (
        <ListEmpty title="Tidak ada klinik yang sedang disiapkan." action={<Link prefetch={false} className={s.plain} href="/vendor/tenant">Buka Klinik</Link>}>
          Klinik tampil di sini sejak ditambahkan sampai mulai beroperasi.
        </ListEmpty>
      ) : (
        GROUPS.map((g) => ({ ...g, rows: rows.filter(g.of) })).filter((g) => g.rows.length > 0).map((g) => (
          <section key={g.key} className={s.section} aria-labelledby={`tahap-${g.key}`}>
            <div className={s.head}>
              <h2 id={`tahap-${g.key}`} className={s.sectionTitle}>{g.title} ({count.format(g.rows.length)})</h2>
              <p className={s.help}>{g.lead}</p>
            </div>
            <div className={s.tableWrap} role="region" aria-label={g.title} tabIndex={0}>
              <table className={`${s.table} table-fixed`}>
                <caption className="sr-only">{g.title}</caption>
                <thead><tr><th scope="col" className="w-[32%]">Klinik</th><th scope="col">Berikutnya</th><th scope="col" className="w-[19%]">Terakhir berubah</th><th scope="col" className="w-36">Aksi</th></tr></thead>
                <tbody>{g.rows.map((t) => <Row key={t.id} t={t} />)}</tbody>
              </table>
            </div>
            <ul className={`${s.cards} ${s.cardsAlways} ${s.cardsFill} @min-[50rem]/console:hidden!`} aria-label={g.title}>
              {g.rows.map((t) => <Card key={t.id} t={t} />)}
            </ul>
          </section>
        ))
      )}
    </div>,
  );
}
