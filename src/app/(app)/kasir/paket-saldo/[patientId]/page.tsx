// Paket & Saldo of a patient (UX-13; T-076, T-082, T-083, T-077): active packages (paid, used, reserved, remaining, expiry) with
// Pesan Sesi ("Perlu bayar RpX lagi" when the paid value does not cover the next session), Penerima Manfaat when the package
// may be shared, the reminder schedule, Bayar Cicilan (the package tagihan) and Batalkan Paket (owner/manager); packages shared
// with this patient; the balance with its entries and Isi Saldo; the patient's booking deposits. Closed packages below. No clinical
// content. HYG-AUDIT-2 R3: Jual Paket (E1-01, with the closing BC, E1-17), Terima DP for a scheduled booking and Refund DP (klinik) for
// a held one (E1-10).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DetailPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { StatusBadge, type StatusTone } from "../../../../../components/ui/status-badge";
import type { PackageRow } from "../../../../../modules/packages/packages";
import { DepositReceiveForm, DepositRefundForm, PackageSaleForm } from "../../forms";
import { Main, muted, NotOkState } from "../../frame";
import { day, DP_REFUNDERS, PAYERS, rp, when } from "../../labels";
import { loadPatient } from "../data";
import { AddBeneficiaryForm, CancelForm, InterruptedForm, ReleaseForm, RemoveBeneficiaryForm, ReserveForm, ScheduleBlock, SubstitutionBillForm, SubstitutionForm, TopUpForm } from "../forms";

export const metadata: Metadata = { title: "Paket & Saldo — Kasir — Clinic Dashboard" };

const PKG: Record<string, { label: string; tone: StatusTone }> = {
  active: { label: "Aktif", tone: "success" }, expired: { label: "Kedaluwarsa", tone: "locked" }, cancelled: { label: "Dibatalkan", tone: "neutral" },
};
// Glossary (10:119): Sesi Paket — Siap Dipakai, Terkunci, Dipesan, Terpakai.
const SESSION: Record<string, { label: string; tone: StatusTone }> = {
  ready: { label: "Siap Dipakai", tone: "success" }, locked: { label: "Terkunci", tone: "neutral" }, available: { label: "Tersedia", tone: "success" },
  reserved: { label: "Dipesan", tone: "warning" }, redeemed: { label: "Terpakai", tone: "locked" }, closed: { label: "Ditutup", tone: "neutral" },
};
const KIND: Record<string, string> = {
  top_up: "Isi saldo", use: "Dipakai bayar", from_expiry: "Paket kedaluwarsa", from_cancel: "Paket dibatalkan", from_interrupted_treatment: "Tindakan dihentikan",
  from_substitution: "Selisih tukar sesi", from_refund: "Refund", dp_transfer: "Pindahan DP", cash_refund: "Refund tunai", opening_balance: "Saldo awal",
};
const DEPOSIT: Record<string, { label: string; tone: StatusTone }> = {
  held: { label: "Ditahan", tone: "warning" }, applied: { label: "Dipakai di tagihan", tone: "success" }, moved_to_balance: { label: "Pindah ke saldo", tone: "neutral" },
  forfeited: { label: "Hangus", tone: "danger" }, refunded: { label: "Dikembalikan", tone: "neutral" },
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

async function Body({ params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  const d = await loadPatient(patientId);
  if (d.kind !== "ok") return <NotOkState d={d.kind === "not-found" ? { kind: "not-found" } : d} title="Paket & Saldo" />;
  const { p, b } = d;
  const active = p.packages.filter((x) => x.state === "active");
  const closed = p.packages.filter((x) => x.state !== "active");
  const owner = p.patient?.id ?? patientId;
  const subs = new Map(d.subs.map((u) => [u.session_id, u]));
  const label = p.patient ? `${p.patient.name ?? "Pasien"} · ${p.patient.mrn}` : "Pasien";
  const sell = PAYERS.has(d.role) && p.patient && p.patient.id === patientId;
  // DESIGN.md: one prominent button per view, chosen by the state's main intent. Jual Paket when it shows (its Terbitkan, then
  // Lanjut ke Pembayaran); else the first package that can take Pesan Sesi now (patient here today, next session paid); else Isi Saldo.
  // Every other action on the page is secondary.
  const reservable = p.visits.length > 0 && [...(p.can_reserve ? active : []), ...p.shared_packages.filter((x) => x.can_reserve)]
    .find((x) => x.next_need !== null && x.next_need <= 0);
  const primary = sell && d.ctx.b && d.packages.length ? "sale" : reservable ? reservable.id : "topup";
  const packages = (
    <div className="grid min-w-0 gap-5">
      {sell && (d.ctx.b
        ? (d.packages.length ? <PackageSaleForm ctx={d.ctx} patient={patientId} branch={d.ctx.b} packages={d.packages} bcs={d.bcs} />
          : <p className={muted}>Belum ada paket aktif di katalog.</p>)
        : <p className={muted}>Jual Paket: pilih cabang aktif di Saya › Ganti Cabang.</p>)}
      {active.length === 0 && <p className={muted}>Belum ada paket aktif.</p>}
      {active.map((x, n) => {
        const available = x.sessions.filter((s) => s.state === "available");
        const services = [...new Map(available.map((s) => [s.service_item_id, { id: s.service_item_id, name: s.service ?? "Layanan" }])).values()];
        const blocked = x.next_need === null ? "Semua sesi sudah dipesan atau terpakai." : x.next_need > 0 ? `Perlu bayar ${rp(x.next_need)} lagi untuk sesi berikutnya.` : null;
        const ready = readiness(x);
        const schedule = d.schedules[x.id];
        return (
          // One block per package inside the section card; packages are separated by a hairline, not nested cards.
          <article key={x.id} aria-label={x.name} className={`grid min-w-0 gap-3 ${n > 0 ? "border-t border-[var(--separator)] pt-4" : ""}`}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{x.name}</h3>
              <StatusBadge tone={PKG[x.state].tone}>{PKG[x.state].label}</StatusBadge>
            </div>
            <dl className="m-0 grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 min-[700px]:grid-cols-4">
              <div><dt className={muted}>Sisa sesi</dt><dd className="m-0 font-semibold tabular-nums">{`${available.length} dari ${x.sessions.length} sesi`}</dd></div>
              <div><dt className={muted}>Terpakai · Dipesan</dt><dd className="m-0 font-semibold tabular-nums">{`${x.redeemed} · ${x.reserved} sesi`}</dd></div>
              <div><dt className={muted}>Dibayar</dt><dd className="m-0 font-semibold tabular-nums">{x.paid >= x.price ? `Lunas · ${rp(x.price)}` : `${rp(x.paid)} dari ${rp(x.price)}`}</dd></div>
              <div><dt className={muted}>Berlaku s.d.</dt><dd className="m-0 font-semibold">{day(x.validity_end)}</dd></div>
            </dl>
            <p className={muted}>{`Dijual di ${x.sold_branch.name}. Sesi terbuka sesuai nilai yang sudah dibayar.`}</p>
            {!ready && x.unlocked_value > 0 && <p className={`m-0 text-sm tabular-nums`}>{`Siap dipakai senilai ${rp(x.unlocked_value)} (pasien memilih layanan dalam nilai ini).`}</p>}
            <ol aria-label={`Sesi ${x.name}`} className="m-0 grid min-w-0 list-none gap-1 p-0">
              {x.sessions.map((s) => {
                const st = SESSION[s.state === "available" ? (ready?.get(s.id) ?? "available") : s.state];
                const other = s.patient && s.patient.id !== owner ? s.patient.name ?? s.patient.mrn : null;
                // Tukar Sesi (HYG-AUDIT-22): the session's latest swap request and what it still needs (doctor, or the difference paid).
                const u = subs.get(s.id);
                const swap = u && (u.state === "pending" ? `tukar ke ${d.names[u.new_service_item_id] ?? "layanan lain"} menunggu dokter`
                  : u.state === "declined" ? "tukar ditolak dokter" : u.difference > 0 && !u.billed ? `tukar disetujui · selisih ${rp(u.difference)} belum ditagih` : null);
                const meta = [s.redeemed_at && day(s.redeemed_at), s.redeemed_branch, other && `oleh ${other}`, swap].filter(Boolean).join(" · ");
                const canSwap = p.can_reserve && d.swap.length > 0 && (s.state === "available" || s.state === "reserved") && !s.pending_substitution && !(u?.state === "approved" && u.difference > 0); // review H1: one dearer swap per session (0159)
                return (
                  <li key={s.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--separator)] py-1.5">
                    <span className="grid min-w-0 gap-0.5">
                      <span className="[overflow-wrap:anywhere]">{`${s.seq}. ${s.service ?? "Layanan"}`} <span className="tabular-nums text-muted-foreground">{`· ${rp(s.value)}`}</span></span>
                      {meta && <span className={muted}>{meta}</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                      {s.state === "reserved" && p.can_reserve && <ReleaseForm ctx={d.ctx} session={s.id} />}
                      {u?.state === "approved" && u.difference > 0 && (u.billed
                        ? <Link href={`/kasir/${u.invoice_id}`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Tagihan Selisih</Link>
                        : PAYERS.has(d.role) && d.ctx.b && (s.state === "available" || s.state === "reserved")
                          && <SubstitutionBillForm ctx={d.ctx} substitution={u.id} patient={owner} service={u.new_service_item_id} branch={d.ctx.b} amount={u.difference} />)}
                      {canSwap && <SubstitutionForm ctx={d.ctx} session={s.id} label={`${s.seq}. ${s.service ?? "Layanan"}`} value={s.value} current={s.service_item_id} services={d.swap} />}
                    </span>
                  </li>
                );
              })}
            </ol>
            {p.can_reserve && <ReserveForm ctx={d.ctx} pkg={x.id} visits={p.visits} services={services} blocked={blocked} prominent={primary === x.id} />}
            {x.sharing_allowed && (
              <section aria-label={`Penerima manfaat ${x.name}`} className="grid min-w-0 gap-2">
                <h4 className="m-0 text-sm font-semibold">Penerima Manfaat</h4>
                {x.beneficiaries.length === 0 ? <p className={muted}>Belum ada penerima manfaat.</p> : (
                  <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
                    {x.beneficiaries.map((bn) => (
                      <li key={bn.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--separator)] py-1">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{`${bn.patient.name ?? "Pasien"} · ${bn.patient.mrn}`} <span className={muted}>{`· sejak ${day(bn.granted_at)}`}</span></span>
                        {x.can_share && <RemoveBeneficiaryForm ctx={d.ctx} beneficiary={bn.id} name={bn.patient.name ?? bn.patient.mrn} />}
                      </li>
                    ))}
                  </ul>
                )}
                {x.can_share && <AddBeneficiaryForm ctx={d.ctx} pkg={x.id} />}
              </section>
            )}
            {schedule && (
              <section aria-label={`Jadwal cicilan ${x.name}`} className="grid min-w-0 gap-2">
                <h4 className="m-0 text-sm font-semibold">Jadwal Cicilan</h4>
                <ScheduleBlock ctx={d.ctx} target={{ packageId: x.id }} data={schedule} prominent={false} />
              </section>
            )}
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {x.outstanding > 0 && (
                <Link href={`/kasir/${x.invoice_id}`} className="inline-flex min-h-[var(--target)] items-center rounded-lg border border-border bg-secondary px-4 text-sm font-medium text-secondary-foreground shadow-xs no-underline hover:bg-secondary-pressed">
                  {`Bayar Cicilan · sisa ${rp(x.outstanding)}`}
                </Link>
              )}
            </div>
            {p.can_cancel && <CancelForm ctx={d.ctx} pkg={x.id} />}
          </article>
        );
      })}
      {p.shared_packages.length > 0 && (
        <section aria-label="Paket yang dibagi ke pasien ini" className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-4">
          <h3 className="m-0 text-base font-semibold">Paket yang dibagi ke pasien ini</h3>
          {p.shared_packages.map((x) => (
            <article key={x.id} aria-label={x.name} className="grid min-w-0 gap-2">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="font-semibold [overflow-wrap:anywhere]">{x.name}</span>
                <span className={muted}>{`Milik ${x.shared_from.name ?? "Pasien"} · ${x.shared_from.mrn} · berlaku s.d. ${day(x.validity_end)}`}</span>
              </div>
              <p className={`${muted} tabular-nums`}>{`${x.sessions.filter((s) => s.state === "available").length} sesi tersisa · siap dipakai senilai ${rp(x.unlocked_value)}`}</p>
              {x.can_reserve && (
                <ReserveForm ctx={d.ctx} pkg={x.id} visits={p.visits} prominent={primary === x.id}
                  services={[...new Map(x.sessions.filter((s) => s.state === "available").map((s) => [s.service_item_id, { id: s.service_item_id, name: s.service ?? "Layanan" }])).values()]}
                  blocked={x.next_need === null ? "Semua sesi sudah dipesan atau terpakai." : x.next_need > 0 ? `Perlu bayar ${rp(x.next_need)} lagi untuk sesi berikutnya (oleh pemilik paket).` : null} />
              )}
            </article>
          ))}
        </section>
      )}
      {closed.length > 0 && (
        <section aria-label="Paket selesai" className="grid min-w-0 gap-2">
          <h3 className="m-0 text-base font-semibold">Paket selesai</h3>
          <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
            {closed.map((x) => (
              <li key={x.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--separator)] py-1">
                <span className="min-w-0 [overflow-wrap:anywhere]">{x.name}</span>
                <span className={`${muted} tabular-nums`}>{`${PKG[x.state].label} · ke saldo ${rp(x.paid_unused_moved)} · sisa dibatalkan ${rp(x.remainder_cancelled)}`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
  const balance = (
    <div className="grid min-w-0 gap-3">
      <p className="m-0 text-2xl font-bold leading-8 tabular-nums">{rp(b.balance)}</p>
      <p className={muted}>Saldo tidak kedaluwarsa dan bisa dipakai bayar apa pun di Kasir.</p>
      {b.entries.length === 0 ? <p className={muted}>Belum ada mutasi saldo.</p> : (
        <ul aria-label="Mutasi saldo" className="m-0 grid min-w-0 list-none gap-1 p-0">
          {b.entries.slice(0, 20).map((e) => (
            <li key={e.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 border-b border-[var(--separator)] py-1">
              <span className="min-w-0 [overflow-wrap:anywhere]">{KIND[e.kind] ?? e.kind}</span>
              <span className={`text-right font-semibold tabular-nums ${e.amount < 0 ? "text-[var(--label)]" : "text-[var(--success)]"}`}>{`${e.amount < 0 ? "" : "+"}${rp(e.amount)}`}</span>
              <span className={`${muted} col-span-2`}>{`${when(e.created_at)}${e.branch ? ` · ${e.branch.name}` : ""}`}</span>
            </li>
          ))}
        </ul>
      )}
      {(p.interrupted ?? []).length > 0 && (
        <section aria-label="Tindakan terhenti" className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
          <h3 className="m-0 text-base font-semibold">Tindakan terhenti</h3>
          <p className={muted}>Tindakan yang dihentikan klinik atau atas pertimbangan medis: nilai yang sudah dibayar dapat dipindah ke saldo pasien.</p>
          <ul aria-label="Tindakan terhenti" className="m-0 grid min-w-0 list-none gap-2 p-0">
            {p.interrupted.map((x) => (
              <li key={x.id} className="grid min-w-0 gap-1 border-b border-[var(--separator)] pb-2">
                <span className="font-semibold [overflow-wrap:anywhere]">{x.service ?? "Tindakan"}</span>
                <span className={muted}>{`Terhenti ${when(x.finished_at)} · ${x.branch.name}`}</span>
                {p.can_move_interrupted && <InterruptedForm ctx={d.ctx} execution={x.id} service={x.service ?? "tindakan ini"} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      {p.can_top_up && <TopUpForm ctx={d.ctx} patient={patientId} branch={d.ctx.b || null} prominent={primary === "topup"} />}
    </div>
  );
  const deposits = (
    <div className="grid min-w-0 gap-4">
      {d.dpDue.length > 0 && PAYERS.has(d.role) && (
        <section aria-label="Janji menunggu DP" className="grid min-w-0 gap-2">
          <h3 className="m-0 text-base font-semibold">Janji menunggu DP</h3>
          <ul className="m-0 grid min-w-0 list-none gap-3 p-0">
            {d.dpDue.map((a) => (
              <li key={a.id} className="grid min-w-0 gap-2 border-b border-[var(--separator)] pb-3">
                <span className="grid min-w-0 gap-0.5">
                  <span className="font-semibold [overflow-wrap:anywhere]">{a.name}</span>
                  <span className={`${muted} tabular-nums`}>{`Jadwal ${when(a.starts_at)} · DP ${rp(a.amount)}`}</span>
                </span>
                <DepositReceiveForm ctx={d.ctx} appointment={a.id} amount={a.amount} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.deposits.length === 0 ? <p className={muted}>Belum ada DP booking untuk pasien ini.</p> : (
        <ul aria-label="DP booking" className="m-0 grid min-w-0 list-none gap-1 p-0">
          {d.deposits.map((x) => (
            <li key={x.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--separator)] py-1.5">
              <span className="grid min-w-0 gap-0.5">
                <span className="font-semibold tabular-nums">{rp(x.amount)}</span>
                <span className={muted}>{`Diterima ${when(x.received_at)}${x.state === "applied" ? " · dipakai otomatis di tagihan kunjungan" : ""}`}</span>
              </span>
              <StatusBadge tone={DEPOSIT[x.state]?.tone ?? "neutral"}>{DEPOSIT[x.state]?.label ?? x.state}</StatusBadge>
              {x.state === "held" && DP_REFUNDERS.has(d.role) && <DepositRefundForm ctx={d.ctx} deposit={x.id} amount={x.amount} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <DetailPage as="section" title={label} subtitle="Paket & Saldo"
      sections={[{ id: "paket", label: "Paket", content: packages }, { id: "saldo", label: "Saldo", content: balance }, { id: "dp", label: "DP Booking", content: deposits }]} />
  );
}

export default function PatientPaketPage({ params }: { params: Promise<{ patientId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
