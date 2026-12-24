// Konsol Vendor › Tagihan Server › Pajak & Rekening (0331; DECIDED-q-vendor V2–V5; UX-43). Each value the server bills use is asked by vendor
// finance or a platform owner and put in force by another platform owner; the auditor reads. The page rule is Tagihan Server's own.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { billingSettings, type DecisionKind } from "../../../../modules/vendor/billing/console";
import { consoleGate, vendorPool } from "../../_lib/server";
import { Attention, ConsoleShell, ListEmpty, mayOpen, PermissionState, RefusedScreen } from "../../_lib/shell";
import s from "../../_lib/console.module.css";
import { day, rupiah, when } from "../labels";
import { DECISION_STATE, inForce, KIND, KINDS, nearPkpLimit, said, SETTINGS_HREF } from "./labels";
import { DecisionActions, DecisionForm } from "./settings-forms";

export const metadata: Metadata = { title: "Pajak & Rekening" };
const HREF = "/vendor/tagihan";
const TITLE = "Pajak & Rekening";
const DONE: Record<string, string> = { diajukan: "Pengajuan dikirim. Menunggu persetujuan Pemilik Platform lain.", disetujui: "Pengajuan disetujui dan langsung dipakai.",
  ditolak: "Pengajuan ditolak.", dibatalkan: "Pengajuan dibatalkan." };
type SP = Record<string, string | string[] | undefined>;

export default async function PajakRekeningPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const { user } = gate;
  const shell = (body: React.ReactNode) => <ConsoleShell user={user} current={HREF} leaf={TITLE}>{body}</ConsoleShell>;
  if (!mayOpen(user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);
  const r = await billingSettings(await vendorPool(), gate.caller);
  if (!r.ok && r.reason === "role_not_held") return shell(<PermissionState title={TITLE} href={HREF} />);
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const { current, decisions, billed_this_year: billed } = r.data;
  const po = user.roles.includes("platform_owner");
  const asks = po || user.roles.includes("vendor_finance");
  const waiting = decisions.filter((d) => d.state === "pending");
  const closed = decisions.filter((d) => d.state !== "pending");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const done = typeof sp.ok === "string" && Object.hasOwn(DONE, sp.ok) ? DONE[sp.ok] : undefined;
  const edit = typeof sp.ubah === "string" ? sp.ubah : undefined;
  if (edit !== undefined && !(KINDS as readonly string[]).includes(edit)) notFound();
  const kind = edit as DecisionKind | undefined;
  const head = (
    <div className={s.head}>
      <h1 className={s.title}>{TITLE}</h1>
      <p className={s.lead}>Nilai yang dipakai semua tagihan server. Diajukan satu orang, dipakai setelah Pemilik Platform lain menyetujui.</p>
    </div>
  );
  if (kind && asks && !waiting.some((d) => d.kind === kind)) {
    return shell(
      <div className={s.page}>
        {head}
        <div className={s.columns}>
          <div className={s.stack}><DecisionForm key={kind} kind={kind} today={today} person={user.name} account={current.bank_account} /></div>
          <div className={s.side}>
            <section className={`${s.box} ${s.guide}`} aria-labelledby="sekarang">
              <h2 id="sekarang" className={s.sectionTitle}>Yang berlaku sekarang</h2>
              <p className={s.boxMuted}>{inForce(kind, current) ?? KIND[kind].held}</p>
            </section>
          </div>
        </div>
      </div>,
    );
  }
  return shell(
    <div className={s.page}>
      {head}
      {done && <p className={s.notice} role="status">{done}</p>}
      {waiting.length > 0 && <Attention href="#menunggu" goes="Lihat pengajuan">{`${waiting.length} pengajuan menunggu persetujuan Pemilik Platform.`}</Attention>}
      {nearPkpLimit(billed, current.tax_status?.is_pkp ?? null) && (
        <p className={s.warnNotice} role="status">
          {`Tagihan server tahun ini sudah ${rupiah(billed)}, mendekati batas omzet Rp4,8 miliar setahun. Lewat dari batas itu KlinikMu wajib mendaftar PKP paling lambat akhir tahun. Aplikasi hanya tahu tagihan di sini; pendapatan lain belum terhitung.`}
        </p>
      )}
      <div className={s.columns}>
      <div className={s.stack}>
      <section className={s.section} aria-labelledby="berlaku">
        <h2 id="berlaku" className={s.sectionTitle}>Yang Berlaku Sekarang</h2>
        <ul className={`${s.facts} list-none`}>
          {KINDS.map((k) => {
            const value = inForce(k, current);
            const open = waiting.some((d) => d.kind === k);
            return (
              <li key={k} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2" data-decision={k} data-done={value !== null}>
                <div className="min-w-0 flex-[1_1_16rem]">
                  <p className={s.cardTitle}>{KIND[k].title}</p>
                  <p className={s.boxMuted}>{value ?? KIND[k].held}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {open ? <StatusBadge tone="warning">Menunggu persetujuan</StatusBadge> : value === null && <StatusBadge tone="warning">Belum diisi</StatusBadge>}
                  {asks && !open && <Link prefetch={false} className={s.plain} href={`${SETTINGS_HREF}?ubah=${k}`} aria-label={`${value === null ? "Ajukan" : "Ubah"} ${KIND[k].title}`}>{value === null ? "Ajukan" : "Ubah"}</Link>}
                </div>
              </li>
            );
          })}
        </ul>
        <p className={s.boxMuted}>{`Tagihan server yang terbit tahun ini: ${rupiah(billed)}, tanpa PPN.`}</p>
      </section>
      {waiting.length > 0 && (
        <section className={s.section} aria-labelledby="menunggu">
          <h2 id="menunggu" className={`${s.sectionTitle} scroll-mt-20`}>Menunggu Persetujuan</h2>
          <ul className={`${s.cards} ${s.cardsAlways}`}>
            {waiting.map((d) => (
              <li key={d.id} className={s.card} data-pending={d.kind}>
                <p className={s.cardTitle}>{KIND[d.kind].title}</p>
                <dl className={s.pairs}>
                  <div><dt>Diusulkan</dt><dd>{said(d.kind, d.payload)}</dd></div>
                  <div><dt>Bukti</dt><dd>{d.evidence_ref}</dd></div>
                  {d.responsible_name && d.responsible_on && <div><dt>Penanggung jawab pajak</dt><dd>{`${d.responsible_name}, ${day(d.responsible_on)}`}</dd></div>}
                  <div><dt>Alasan</dt><dd>{d.reason}</dd></div>
                  <div><dt>Diajukan</dt><dd>{`${d.requested_by ?? "Tim KlinikMu"}, ${when(d.requested_at)}`}</dd></div>
                </dl>
                {d.mine && <p className={s.boxMuted}>Anda yang mengajukan. Pemilik Platform lain yang memutuskan.</p>}
                <DecisionActions id={d.id} summary={`${KIND[d.kind].title}: ${said(d.kind, d.payload)}`} canDecide={po && !d.mine} canCancel={d.mine} />
              </li>
            ))}
          </ul>
        </section>
      )}
      </div>
      <div className={s.side}>
      <section className={s.section} aria-labelledby="riwayat">
        <h2 id="riwayat" className={s.sectionTitle}>Riwayat</h2>
        {closed.length === 0 ? <ListEmpty title="Belum ada keputusan." /> : (
          <ul className={`${s.facts} list-none`}>
            {closed.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="min-w-0 flex-[1_1_16rem]">
                  <p className={s.cardTitle}>{`${KIND[d.kind].title}: ${said(d.kind, d.payload)}`}</p>
                  <p className={s.boxMuted}>
                    {[`Bukti: ${d.evidence_ref}`, d.responsible_name && d.responsible_on && `Diperiksa ${d.responsible_name}, ${day(d.responsible_on)}`, `Diajukan ${d.requested_by ?? "tim KlinikMu"}, ${day(d.requested_at)}`,
                      d.decided_by && d.decided_at && `Diputuskan ${d.decided_by}, ${day(d.decided_at)}`, d.decision_reason && `Alasan: ${d.decision_reason}`].filter(Boolean).join(". ")}.
                  </p>
                </div>
                <StatusBadge tone={DECISION_STATE[d.state].tone}>{DECISION_STATE[d.state].label}</StatusBadge>
              </li>
            ))}
          </ul>
        )}
      </section>
      </div>
      </div>
    </div>,
  );
}
