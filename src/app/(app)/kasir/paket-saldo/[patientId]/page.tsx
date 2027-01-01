// Paket & Saldo of a patient (UX-13; T-076, T-082, T-083, T-077): what the patient owns first, then Jual Paket; active packages (paid, used, reserved, remaining, expiry) with
// Pesan Sesi ("Perlu bayar RpX lagi" when the paid value does not cover the next session), Penerima Manfaat when the package
// may be shared, the reminder schedule, Bayar Cicilan (the package tagihan) and Batalkan Paket (owner/manager); packages shared
// with this patient; the balance with its entries and Isi Saldo; the patient's booking deposits. Closed packages below. No clinical
// content. HYG-AUDIT-2 R3: Jual Paket (E1-01, with the closing BC, E1-17), Terima DP for a scheduled booking and Refund DP (klinik) for
// a held one (E1-10).
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { activeZone } from "../../../active-zone";
import type { Role } from "../../../../../auth/policy";
import { Pager } from "../../../../../components/templates/data-table";
import { PersonCell } from "../../../../../components/templates/person";
import { DetailPage } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import { Disclosure } from "../../../../../components/ui/disclosure";
import { EmptyState, LoadingList } from "../../../../../components/ui/states";
import { StatusBadge, type StatusTone } from "../../../../../components/ui/status-badge";
import type { PackageRow } from "../../../../../modules/packages/packages";
import { DepositReceiveForm, DepositRefundForm, PackageSaleForm } from "../../forms";
import { card, link, Main, muted, NotOkState } from "../../frame";
import { day, DP_REFUNDERS, PAYERS, rp, when } from "../../labels";
import { READERS, EXTENDERS, loadPatient } from "../data";
import { MemberLine } from "../member-line";
import { CorrectionLink } from "../koreksi-sesi/link";
import { AddBeneficiaryForm, CancelForm, InterruptedForm, ReleaseForm, RemoveBeneficiaryForm, ReserveForm, ScheduleBlock, SubstitutionBillForm, SubstitutionForm, TopUpForm } from "../forms";
import { ToBalance } from "../../dp/forms";
import { WRITERS as BOOKERS } from "../../../jadwal/data";
import { OpeningDepositForm } from "../opening-deposit";

export const metadata: Metadata = { title: "Paket & Saldo · Kasir" };

const PKG: Record<string, { label: string; tone: StatusTone }> = {
  active: { label: "Aktif", tone: "success" }, expired: { label: "Kedaluwarsa", tone: "locked" }, cancelled: { label: "Dibatalkan", tone: "neutral" },
};
// Glossary (10:119): Sesi Paket — Siap Dipakai, Terkunci, Dipesan, Terpakai.
const SESSION: Record<string, { label: string; tone: StatusTone }> = {
  ready: { label: "Siap Dipakai", tone: "success" }, locked: { label: "Terkunci", tone: "neutral" }, available: { label: "Tersedia", tone: "success" },
  reserved: { label: "Dipesan", tone: "warning" }, redeemed: { label: "Terpakai", tone: "locked" }, closed: { label: "Ditutup", tone: "neutral" }, reversed: { label: "Dikoreksi", tone: "neutral" },
};
const KIND: Record<string, string> = {
  top_up: "Isi saldo", use: "Dipakai bayar", from_expiry: "Paket kedaluwarsa", from_cancel: "Paket dibatalkan", from_interrupted_treatment: "Tindakan dihentikan",
  from_substitution: "Selisih tukar sesi", from_refund: "Refund", dp_transfer: "Pindahan DP", cash_refund: "Refund dibayar", opening_balance: "Saldo awal",
  to_package_restore: "Dipakai memulihkan sesi", from_session_reversal: "Koreksi sesi paket",
  merge_undo_out: "Data pasien dipisah, saldo keluar", merge_undo_in: "Data pasien dipisah, saldo kembali", merge_restore: "Diganti klinik", dp_correction_undo: "Koreksi DP hangus dibatalkan",
};
// 0249: a payout of the balance has no refund entry before it; the money of a refund has one with the same source.
const kindOf = (e: { kind: string; source_id: string | null }, all: { kind: string; source_id: string | null }[]) =>
  e.kind === "cash_refund" && !all.some((x) => x.kind === "from_refund" && x.source_id === e.source_id) ? "Dicairkan" : KIND[e.kind] ?? e.kind;
const SHOWN = 20; // balance entries
const FIRST = 5; // of them in sight, the rest behind one press
const DEPOSIT: Record<string, { label: string; tone: StatusTone }> = {
  held: { label: "Ditahan", tone: "warning" }, applied: { label: "Dipakai di tagihan", tone: "success" }, moved_to_balance: { label: "Pindah ke saldo", tone: "neutral" },
  forfeited: { label: "Hangus", tone: "danger" }, refunded: { label: "Dikembalikan", tone: "neutral" }, opening_reversed: { label: "Impor dibatalkan", tone: "neutral" },
};

// BILL-8: a session is redeemable only when the paid value covers it. Single-treatment package: walk the available sessions in
// order while their value fits in the unlocked value (paid − taken) → Siap Dipakai, the rest Terkunci. A mixed package (the patient
// chooses within the paid value) gets one line instead (null here).
function readiness(x: PackageRow): Map<string, "ready" | "locked"> | null {
  if (new Set(x.sessions.map((s) => s.service_item_id)).size > 1) return null;
  const out = new Map<string, "ready" | "locked">();
  let room = x.unlocked_value;
  for (const s of [...x.sessions].filter((s) => s.state === "available").sort((a, b) => a.seq - b.seq)) {
    if (s.value <= room) { out.set(s.id, "ready"); room -= s.value; } else out.set(s.id, "locked");
  }
  return out;
}

// Sold and nothing received yet: its sessions are all locked, so they are not counted as sessions the patient has.
const owes = (x: PackageRow) => x.invoice_id !== null && x.paid === 0;

type Props = { params: Promise<{ patientId: string }>; searchParams: Promise<{ paket?: string | string[]; bc?: string | string[] }> };
async function Body({ params, searchParams }: Props) {
  const { patientId } = await params;
  const { paket, bc } = await searchParams; // N01: the package and BC named by the row "Paket dipilih" of Kasir
  const named = typeof paket === "string" ? paket : undefined;
  const d = await loadPatient(patientId);
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Paket & Saldo" page="/kasir/paket-saldo" roles={[...READERS] as Role[]} missing="Pasien tidak ditemukan di cabang ini." />;
  const { p, b } = d;
  const active = p.packages.filter((x) => x.state === "active");
  // every session used and nothing owed: kept for a wrong-patient correction, folded away so what can still be used and Jual Paket stand first
  const spent = active.filter((x) => !owes(x) && x.outstanding <= 0 && x.sessions.length > 0 && x.sessions.every((s) => ["redeemed", "reversed", "closed"].includes(s.state)));
  const live = active.filter((x) => !spent.includes(x));
  const unpaid = active.filter(owes).length;
  const closed = p.packages.filter((x) => x.state !== "active");
  const owner = p.patient?.id ?? patientId;
  const subs = new Map(d.subs.map((u) => [u.session_id, u]));
  const sell = PAYERS.has(d.role) && p.patient && p.patient.id === patientId;
  // DESIGN.md: one prominent button per view, chosen by the state's main intent. Jual Paket when it shows (its Terbitkan opens
  // the bill); else the first package that can take Pesan Sesi now (patient here today, next session paid); else Isi Saldo.
  // Every other action on the page is secondary.
  const reservable = p.visits.length > 0 && [...(p.can_reserve ? active : []), ...p.shared_packages.filter((x) => x.can_reserve)]
    .find((x) => x.next_need !== null && x.next_need <= 0);
  const primary = sell && d.ctx.b && d.packages.length ? "sale" : reservable ? reservable.id : "topup";
  // MW-11: owed at another branch, payable here; the next instalment of the schedule is filled in, else all of it
  const due = new Map(d.elsewhere.map((x) => [x.id, x]));
  const nextDue = (x: { id: string; owed: number; least: number }) => {
    const rows = d.schedules[x.id]?.schedules.find((v) => v.state === "active")?.rows.filter((r) => !r.covered) ?? [];
    return Math.min(x.owed, Math.max(x.least, rows[0]?.amount ?? x.owed));
  };
  const elsewhere = (
    <div className="grid min-w-0 divide-y divide-border">
      {d.elsewhere.map((x) => (
        <section key={x.id} aria-label={`${x.name}, ${x.branch}`} className="grid min-w-0 gap-3 py-5 first:pt-0 last:pb-0">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <h3 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{x.kind === "package" ? x.name : `Piutang di ${x.branch}`}</h3>
            <span className="text-sm font-medium tabular-nums">{`Sisa ${rp(x.owed)}`}</span>
          </div>
          <p className={muted}>{`${x.kind === "package" ? `Dijual di ${x.branch}. ` : ""}Uangnya masuk laci cabang ini, sisa di ${x.branch} langsung berkurang. Struknya dari cabang ini.`}</p>
          <TopUpForm ctx={d.ctx} patient={owner} branch={d.ctx.b} prominent={false} due={{ ...x, next: nextDue(x) }} helping={d.helping} />
        </section>
      ))}
    </div>
  );
  const packages = (
    // several packages stand two beside each other from t5; what is shared or closed keeps the whole row
    <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4", live.length > 1 && "@t5/page:grid-cols-2 @t5/page:items-start @t5/page:*:[section]:col-span-full")}>
      {live.length === 0 && <EmptyState message={spent.length > 0 ? "Semua sesi paketnya sudah terpakai." : "Belum ada paket aktif."} />}
      {[...live, ...spent].map((x) => {
        const available = x.sessions.filter((s) => s.state === "available");
        const services = [...new Map(available.map((s) => [s.service_item_id, { id: s.service_item_id, name: s.service ?? "Layanan" }])).values()];
        const blocked = x.next_need === null ? "Semua sesi sudah dipesan atau terpakai." : x.next_need > 0 ? `Perlu bayar ${rp(x.next_need)} lagi untuk sesi berikutnya.` : null;
        const ready = readiness(x);
        const schedule = d.schedules[x.id];
        const done = spent.includes(x);
        const sessions = (
          <ol aria-label={`Sesi ${x.name}`} className="m-0 grid min-w-0 list-none divide-y divide-border border-y border-border p-0 text-sm">
              {x.sessions.map((s) => {
                const st = SESSION[s.state === "available" ? (ready?.get(s.id) ?? "available") : s.state];
                const other = s.patient && s.patient.id !== owner ? s.patient.name ?? s.patient.mrn : null;
                // Tukar Sesi (HYG-AUDIT-22): the session's latest swap request and what it still needs (doctor, or the difference paid).
                const u = subs.get(s.id);
                const swap = u && (u.state === "pending" ? `tukar ke ${d.names[u.new_service_item_id] ?? "layanan lain"} menunggu dokter`
                  : u.state === "declined" ? "tukar ditolak dokter" : u.difference > 0 && !u.billed ? `tukar disetujui · selisih ${rp(u.difference)} belum ditagih` : null);
                const meta = [s.redeemed_at && day(s.redeemed_at, tz), s.redeemed_branch, other && `oleh ${other}`, swap, s.replaces_seq && `pengganti sesi ${s.replaces_seq}`].filter(Boolean).join(" · ");
                const canSwap = p.can_reserve && d.swap.length > 0 && (s.state === "reserved" || (s.state === "available" && s.value <= x.unlocked_value)) && !s.pending_substitution && !(u?.state === "approved" && u.difference > 0); // 0348: an unpaid session is not swapped; review H1: one dearer swap per session (0159)
                return (
                  <li key={s.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="grid min-w-0 gap-0.5">
                      <span className="font-medium [overflow-wrap:anywhere]">{`${s.seq}. ${s.service ?? "Layanan"}`} <span className="font-normal tabular-nums text-muted-foreground">{`· ${rp(s.value)}`}</span></span>
                      {meta && <span className={muted}>{meta}</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                      <CorrectionLink s={s} role={d.role} />
                      {s.state === "reserved" && p.can_reserve && <ReleaseForm ctx={d.ctx} session={s.id} label={`${s.seq}. ${s.service ?? "Layanan"}`} />}
                      {u?.state === "approved" && u.difference > 0 && (u.billed
                        ? <Link href={`/kasir/${u.invoice_id}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Tagihan Selisih</Link>
                        : PAYERS.has(d.role) && d.ctx.b && (s.state === "available" || s.state === "reserved")
                          && <SubstitutionBillForm ctx={d.ctx} substitution={u.id} patient={owner} service={u.new_service_item_id} branch={d.ctx.b} amount={u.difference} />)}
                      {canSwap && <SubstitutionForm ctx={d.ctx} session={s.id} label={`${s.seq}. ${s.service ?? "Layanan"}`} value={s.value} current={s.service_item_id} services={d.swap} />}
                    </span>
                  </li>
                );
              })}
            </ol>
        );
        return (
          <article key={x.id} aria-label={x.name} className={card}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="grid min-w-0 gap-1">
                <h3 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{x.name}</h3>
                <p className={muted}>{`Dijual di ${x.sold_branch.name}. Sesi terbuka sesuai nilai yang sudah dibayar.`}</p>
              </div>
              {owes(x) ? <StatusBadge tone="warning">Belum dibayar</StatusBadge> : <StatusBadge tone={done ? "neutral" : PKG[x.state].tone}>{done ? "Sesi habis" : PKG[x.state].label}</StatusBadge>}
            </div>
            <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-x-4 gap-y-3 text-sm">
              <div><dt className={muted}>Sisa sesi</dt><dd className="m-0 font-medium tabular-nums">{`${available.length} dari ${x.sessions.filter((s) => s.state !== "reversed").length} sesi`}</dd></div>
              <div><dt className={muted}>Terpakai · Dipesan</dt><dd className="m-0 font-medium tabular-nums">{`${x.redeemed} · ${x.reserved} sesi`}</dd></div>
              <div><dt className={muted}>Dibayar</dt><dd className="m-0 font-medium tabular-nums">{x.paid >= x.price ? `Lunas · ${rp(x.price)}` : `${rp(x.paid)} dari ${rp(x.price)}`}</dd></div>
              <div><dt className={muted}>Berlaku sampai</dt><dd className="m-0 font-medium">{day(x.last_day)}</dd></div>
            </dl>
            {!ready && x.unlocked_value > 0 && <p className={`m-0 text-sm tabular-nums`}>{`Siap dipakai senilai ${rp(x.unlocked_value)} (pasien memilih layanan dalam nilai ini).`}</p>}
            {done ? (
              <details className="min-w-0">
                <summary className="inline-flex min-h-[var(--target)] cursor-pointer items-center text-sm font-medium text-primary">{`Lihat ${x.redeemed} sesi yang terpakai`}<span className="sr-only">{`, ${x.name}`}</span></summary>
                {sessions}
              </details>
            ) : sessions}
            {p.can_reserve && !done && <ReserveForm tz={tz} ctx={d.ctx} pkg={x.id} reserved={x.reserved} visits={p.visits} services={services} blocked={blocked} prominent={primary === x.id} />}
            {x.sharing_allowed && (
              <section aria-label={`Penerima manfaat ${x.name}`} className="grid min-w-0 gap-2">
                <h4 className="m-0 text-sm font-medium">Penerima Manfaat</h4>
                {x.beneficiaries.length === 0 ? <p className={muted}>Belum ada penerima manfaat.</p> : (
                  <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                    {x.beneficiaries.map((bn) => (
                      <li key={bn.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                        <PersonCell name={bn.patient.name ?? "Pasien"} detail={`${bn.patient.mrn} · sejak ${day(bn.granted_at, tz)}`} />
                        {x.can_share && <RemoveBeneficiaryForm ctx={d.ctx} beneficiary={bn.id} name={bn.patient.name ?? bn.patient.mrn} />}
                      </li>
                    ))}
                  </ul>
                )}
                {x.can_share && <AddBeneficiaryForm ctx={d.ctx} pkg={x.id} />}
              </section>
            )}
            {schedule && (schedule.open > 0 || schedule.schedules.length > 0) && (
              <section aria-label={`Jadwal cicilan ${x.name}`} className="grid min-w-0 gap-2">
                <h4 className="m-0 text-sm font-medium">Jadwal Cicilan</h4>
                <ScheduleBlock ctx={d.ctx} target={{ packageId: x.id }} data={schedule} prominent={false} />
              </section>
            )}
            {(
              <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border pt-4">
                {/* MW-11: a package of another branch is paid under Bayar untuk cabang lain; its bill does not open here */}
                {x.outstanding > 0 && x.invoice_id && (due.has(x.id) ? (
                  <a href="#cabang-lain" className={`${buttonVariants({ variant: "outline" })} no-underline`}>{owes(x) ? `Bayar Paket · ${rp(x.outstanding)}` : `Bayar Cicilan · sisa ${rp(x.outstanding)}`}</a>
                ) : d.ctx.b && x.sold_branch.id !== d.ctx.b ? <p className={muted}>{`Sisa ${rp(x.outstanding)} belum bisa diterima di sini. Hubungi ${x.sold_branch.name}.`}</p> : (
                  <Link href={`/kasir/${x.invoice_id}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>
                    {!PAYERS.has(d.role) ? `Lihat Tagihan · sisa ${rp(x.outstanding)}` : owes(x) ? `Bayar Paket · ${rp(x.outstanding)}` : `Bayar Cicilan · sisa ${rp(x.outstanding)}`}
                  </Link>
                ))}
                {/* a session is left and the patient is not here: the next step is an appointment */}
                {available.length > 0 && !owes(x) && p.visits.length === 0 && BOOKERS.includes(d.role) && (
                  <Link href={`/jadwal/baru?pasien=${owner}`} prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Buat Janji</Link>
                )}
                {available.length > 1 && !owes(x) && BOOKERS.includes(d.role) && <Link href={`/jadwal/rangkaian?${new URLSearchParams({ pasien: owner, dari: `package_${x.id}` })}`} prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Jadwalkan Rangkaian</Link>}
                <Link href={`/kasir/paket-saldo/${owner}/perpanjang/${x.id}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>{EXTENDERS.has(d.role) ? "Perpanjang" : "Riwayat Masa Berlaku"}</Link>
                {p.can_cancel && <CancelForm ctx={d.ctx} pkg={x.id} vatDrops={d.taxed.includes(x.id)} />}
              </div>
            )}
          </article>
        );
      })}
      {p.shared_packages.length > 0 && (
        <section aria-label="Paket yang dibagi ke pasien ini" className={card}>
          <h3 className="m-0 text-base font-semibold">Paket yang dibagi ke pasien ini</h3>
          {p.shared_packages.map((x) => (
            <article key={x.id} aria-label={x.name} className="grid min-w-0 gap-3 border-t border-border pt-4">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{x.name}</span>
                <span className={muted}>{`Milik ${x.shared_from.name ?? "Pasien"} · ${x.shared_from.mrn} · berlaku sampai ${day(x.last_day)}`}</span>
              </div>
              <p className={`${muted} tabular-nums`}>{`${x.sessions.filter((s) => s.state === "available").length} sesi tersisa · siap dipakai senilai ${rp(x.unlocked_value)}`}</p>
              {x.can_reserve && (
                <ReserveForm tz={tz} ctx={d.ctx} pkg={x.id} reserved={x.reserved} visits={p.visits} prominent={primary === x.id}
                  services={[...new Map(x.sessions.filter((s) => s.state === "available").map((s) => [s.service_item_id, { id: s.service_item_id, name: s.service ?? "Layanan" }])).values()]}
                  blocked={x.next_need === null ? "Semua sesi sudah dipesan atau terpakai." : x.next_need > 0 ? `Perlu bayar ${rp(x.next_need)} lagi untuk sesi berikutnya (oleh pemilik paket).` : null} />
              )}
            </article>
          ))}
        </section>
      )}
      {closed.length > 0 && (
        <section aria-label="Paket selesai" className={card}>
          <h3 className="m-0 text-base font-semibold">Paket selesai</h3>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
            {closed.map((x) => (
              <li key={x.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                <Link href={`/kasir/paket-saldo/${owner}/perpanjang/${x.id}`} className={link}>{x.name}</Link>
                <span className={`${muted} tabular-nums`}>{`${PKG[x.state].label} · ke saldo ${rp(x.paid_unused_moved)} · sisa dibatalkan ${rp(x.remainder_cancelled)}`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
  const entry = (e: (typeof b.entries)[number]) => (
    <li key={e.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 py-2.5">
      <span className="min-w-0 [overflow-wrap:anywhere]">{kindOf(e, b.entries)}</span>
      <span className={`text-right font-medium tabular-nums ${e.amount < 0 ? "text-foreground" : "text-success"}`}>{`${e.amount < 0 ? "" : "+"}${rp(e.amount)}`}</span>
      <span className={`${muted} col-span-2`}>{`${when(e.created_at, tz)}${e.branch ? ` · ${e.branch.name}` : ""}`}</span>
      {e.source_id && d.receipts[e.source_id] && <Link href={`/kasir/struk/${d.receipts[e.source_id]}`} prefetch={false} aria-label={`Lihat Struk isi saldo ${rp(e.amount)}, ${when(e.created_at, tz)}`} className={`${link} col-span-2 justify-self-start text-sm`}>Lihat Struk</Link>}
    </li>
  );
  const balance = (
    <div className="grid min-w-0 gap-3">
      <p className="m-0 text-2xl font-bold leading-8 tabular-nums">{rp(b.balance)}</p>
      <p className={muted}>Saldo tidak kedaluwarsa dan bisa dipakai bayar apa pun di Kasir.</p>
      {d.vatPaid > 0 && <p className={muted}>{`PPN sudah dibayar untuk ${rp(d.vatPaid)}. Bagian ini dipakai lebih dulu untuk layanan dan produk yang kena PPN.`}</p>}
      {d.paylater > 0 && <p className={muted}>{`${rp(d.paylater)} berasal dari paylater atau voucher platform. Kalau dicairkan, bagian ini kembali lewat penyedianya.`}</p>}
      {b.balance > 0 && PAYERS.has(d.role) && <Link href={`/kasir/paket-saldo/${owner}/cairkan`} className={`${buttonVariants({ variant: "outline" })} justify-self-start no-underline`}>Cairkan Saldo</Link>}
      {b.entries.length === 0 ? <p className={muted}>Belum ada saldo yang masuk atau dipakai.</p> : (
        <ul aria-label="Mutasi saldo" className="m-0 grid min-w-0 list-none divide-y divide-border border-t border-border p-0 text-sm">
          {b.entries.slice(0, FIRST).map(entry)}
        </ul>
      )}
      {b.entries.length > FIRST && (
        <Disclosure summary="Mutasi sebelumnya" count={Math.min(b.entries.length, SHOWN) - FIRST}>
          <ul aria-label="Mutasi saldo sebelumnya" className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">{b.entries.slice(FIRST, SHOWN).map(entry)}</ul>
        </Disclosure>
      )}
      {/* balance_get answers at most 50 entries, so 50 is "at least 50" */}
      <Pager shown={SHOWN} total={b.entries.length < 50 ? b.entries.length : "lebih"} noun="mutasi terbaru" />
      {(p.interrupted ?? []).length > 0 && (
        <section aria-label="Tindakan terhenti" className="grid min-w-0 gap-2 border-t border-border pt-4">
          <h3 className="m-0 text-sm font-semibold">Tindakan terhenti</h3>
          <p className={muted}>Tindakan yang dihentikan klinik atau atas pertimbangan medis: nilai yang sudah dibayar dapat dipindah ke saldo pasien.</p>
          <ul aria-label="Tindakan terhenti" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {p.interrupted.map((x) => (
              <li key={x.id} className="grid min-w-0 gap-3 py-3 first:pt-0 last:pb-0">
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{x.service ?? "Tindakan"}</span>
                <span className={muted}>{`Terhenti ${when(x.finished_at, tz)} · ${x.branch.name}`}</span>
                {p.can_move_interrupted && <InterruptedForm ctx={d.ctx} execution={x.id} service={x.service ?? "tindakan ini"} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
  const sale = !d.ctx.b ? <p className={muted}>Pilih cabang dulu untuk menjual paket. <Link href="/saya/cabang" className={link}>Ganti Cabang</Link></p>
    : d.packages.length === 0 ? <p className={muted}>Belum ada paket yang dijual.</p>
    : <div className="grid min-w-0 gap-3">{named && !d.packages.some((x) => x.item_id === named) && <p className="m-0 text-sm">Paket yang dipilih pasien sudah tidak dijual. Pilih paket lain, atau minta Owner, Admin Pusat, atau Manajer menekan Jual Lagi di halaman paketnya.</p>}
      <PackageSaleForm ctx={d.ctx} patient={patientId} branch={d.ctx.b} packages={d.packages} offers={d.offers} bcs={d.bcs} preset={{ ...(named ? { item: named } : {}), ...(typeof bc === "string" ? { bc } : {}) }} /></div>;
  const deposits = (
    <Announcer>
    <div className="grid min-w-0 gap-4">
      <Announcement />
      {d.dpDue.length > 0 && PAYERS.has(d.role) && (
        <section aria-label="Janji menunggu DP" className="grid min-w-0 gap-2">
          <h3 className="m-0 text-sm font-semibold">Janji menunggu DP</h3>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {d.dpDue.map((a) => (
              <li key={a.id} className="grid min-w-0 gap-3 py-3 first:pt-0 last:pb-0">
                <span className="grid min-w-0 gap-0.5">
                  <span className="text-sm font-medium [overflow-wrap:anywhere]">{a.name}</span>
                  <span className={`${muted} tabular-nums`}>{`Jadwal ${when(a.starts_at, tz)} · DP ${rp(a.amount)}`}</span>
                </span>
                <DepositReceiveForm ctx={d.ctx} appointment={a.id} amount={a.amount} balance={b.balance} helping={d.helping} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.opening.length > 0 && (
        <section aria-label="DP awal belum dipasangkan" className="grid min-w-0 gap-2">
          <h3 className="m-0 text-sm font-semibold">DP awal belum dipasangkan</h3>
          <p className={muted}>DP dari data awal klinik dipakai di tagihan kunjungan setelah dipasangkan ke janji pasien.</p>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {d.opening.map((x) => (
              <li key={x.id} className="grid min-w-0 gap-3 py-3 first:pt-0 last:pb-0">
                <span className={`${muted} tabular-nums`}>{x.amount === null ? `DP dari data awal · diterima ${when(x.received_at, tz)}` : `DP ${rp(x.amount)} · diterima ${when(x.received_at, tz)}`}</span>
                <OpeningDepositForm tz={tz} ctx={d.ctx} deposit={x.id} amount={x.amount} appointments={x.appointments} book={BOOKERS.includes(d.role) ? `/jadwal/baru?pasien=${owner}` : null} />
                {DP_REFUNDERS.has(d.role) && <div><ToBalance ctx={d.ctx} deposit={x.id} who="pasien" amount={rp(x.amount)} group="imported" /></div>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.deposits.length === 0 ? d.opening.length === 0 && <p className={muted}>Belum ada DP booking untuk pasien ini. DP diminta saat membuat janji, hanya untuk layanan yang memakai DP.</p> : (
        <ul aria-label="DP booking" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {d.deposits.map((x) => (
            <li key={x.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
              <span className="grid min-w-0 gap-0.5">
                <span className="text-sm font-medium tabular-nums">{rp(x.amount)}</span>
                <span className={muted}>{`Diterima ${when(x.received_at, tz)}${x.state === "applied" ? " · dipakai otomatis di tagihan kunjungan" : ""}`}</span>
              </span>
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <StatusBadge tone={DEPOSIT[x.state]?.tone ?? "neutral"}>{DEPOSIT[x.state]?.label ?? x.state}</StatusBadge>
                {x.receipt_id && <Link href={`/kasir/struk/${x.receipt_id}`} aria-label={`Lihat Struk DP ${rp(x.amount)}, ${when(x.received_at, tz)}`} className={`${link} text-sm`}>Lihat Struk</Link>}
              </span>
              {x.state === "held" && DP_REFUNDERS.has(d.role) && <DepositRefundForm held={x.inDrawer} ctx={d.ctx} deposit={x.id} amount={x.amount} paidBy={x.method} />}
            </li>
          ))}
        </ul>
      )}
    </div>
    </Announcer>
  );
  return (
    <DetailPage as="section" title={p.patient?.name ?? "Pasien"} avatar back={{ label: "Paket & Saldo", href: "/kasir/paket-saldo" }}
      subtitle={["Paket & Saldo", p.patient?.mrn].filter(Boolean).join(" · ")}
      facts={[["Saldo", rp(b.balance)], ["Paket aktif", unpaid === 0 ? String(live.length) : `${live.length} (${unpaid} belum dibayar)`],
        ["Sesi tersisa", String(active.filter((x) => !owes(x)).reduce((t, x) => t + x.sessions.filter((v) => v.state === "available").length, 0))]]}
      actionSlot={active.some((x) => !owes(x)) || p.shared_packages.length > 0 ? <Link href={`/kasir/paket-saldo/${owner}/kartu`} prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Kartu Sisa Paket</Link> : undefined}
      jump={p.packages.length + p.shared_packages.length > 0}
      sections={[
        { id: "paket", label: "Paket", bare: true, content: packages },
        ...(d.elsewhere.length > 0 ? [{ id: "cabang-lain", label: "Bayar untuk cabang lain", content: elsewhere }] : []),
        ...(sell ? [{ id: "jual", label: "Jual Paket", content: sale }] : []),
        { id: "saldo", label: "Saldo", side: true, content: balance },
        ...(d.member && (d.member.periods.length > 0 || p.can_top_up && d.member.levels.length > 0) ? [{ id: "member", label: "Member", side: true, content: <MemberLine d={d.member} patient={patientId} join={p.can_top_up} /> }] : []),
        ...(p.can_top_up ? [{ id: "isi-saldo", label: "Isi Saldo", side: true, content: !d.ctx.b ? <p className={muted}>Pilih cabang dulu: uangnya masuk laci cabang itu. <Link href="/saya/cabang" className={link}>Ganti Cabang</Link></p> : <TopUpForm ctx={d.ctx} patient={patientId} branch={d.ctx.b} prominent={primary === "topup"} paylater={d.takesPaylater} helping={d.helping} /> }] : []),
        // without a package the main column would end long before the side
        { id: "dp", label: "DP Booking", side: p.packages.length + p.shared_packages.length > 0, content: deposits },
      ]} />
  );
}

export default function PatientPaketPage({ params, searchParams }: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} record />}><Body params={params} searchParams={searchParams} /></Suspense></Main>;
}
