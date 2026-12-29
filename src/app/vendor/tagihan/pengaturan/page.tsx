// Konsol Vendor › Tagihan Server › Pajak & Rekening (0331; DECIDED-q-vendor V2–V5; UX-43). Each value the server bills use is asked by vendor
// finance or a platform owner and put in force by another platform owner; the auditor reads. The page rule is Tagihan Server's own.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CardNote, SectionCard } from "../../../../components/dashboard/section-card";
import { Facts } from "../../../../components/templates/facts";
import { buttonVariants } from "../../../../components/ui/button";
import { Notice } from "../../../../components/ui/notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { billingSettings, type DecisionKind } from "../../../../modules/vendor/billing/console";
import { consoleGate, vendorPool } from "../../_lib/server";
import { Attention, ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen } from "../../_lib/shell";
import { MUTED, RECORD, ROW_HEAD, ROW_NAME, ROWS } from "../../tenant/parts";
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
    <PageHead href={HREF} title={TITLE} lead="Nilai yang dipakai semua tagihan server. Diajukan satu orang, dipakai setelah Pemilik Platform lain menyetujui." />
  );
  if (kind && asks && !waiting.some((d) => d.kind === kind)) {
    return shell(
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {head}
        {/* What is in force is read before the form, on a phone too. */}
        <div className={RECORD.first}>
          <div className={RECORD.side}>
            <SectionCard id="sekarang" title="Yang berlaku sekarang"><p className={MUTED}>{inForce(kind, current) ?? KIND[kind].held}</p></SectionCard>
          </div>
          <div className={RECORD.main}><DecisionForm key={kind} kind={kind} today={today} person={user.name} current={current} /></div>
        </div>
      </div>,
    );
  }
  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {head}
      {done && <Notice tone="success">{done}</Notice>}
      {waiting.length > 0 && <Attention href="#menunggu" goes="Lihat pengajuan">{`${waiting.length} pengajuan menunggu persetujuan Pemilik Platform.`}</Attention>}
      {nearPkpLimit(billed, current.tax_status?.is_pkp ?? null) && (
        <Notice tone="warning">
          {`Tagihan server tahun ini sudah ${rupiah(billed)}, mendekati batas omzet Rp4,8 miliar setahun. Lewat dari batas itu KlinikMu wajib mendaftar PKP paling lambat akhir tahun. Aplikasi hanya tahu tagihan di sini; pendapatan lain belum terhitung.`}
        </Notice>
      )}
      <div className={RECORD.between}>
        <div className={RECORD.main}>
          <SectionCard id="berlaku" title="Yang berlaku sekarang" description={`Tagihan server yang terbit tahun ini: ${rupiah(billed)}, tanpa PPN.`}>
            <ul className={ROWS}>
              {KINDS.map((k) => {
                const value = inForce(k, current);
                const open = waiting.some((d) => d.kind === k);
                return (
                  <li key={k} className={ROW_HEAD} data-decision={k} data-done={value !== null}>
                    <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
                      <p className={ROW_NAME}>{KIND[k].title}</p>
                      <p className={MUTED}>{value ?? KIND[k].held}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      {open ? <StatusBadge tone="warning">Menunggu persetujuan</StatusBadge> : value === null && <StatusBadge tone="warning">Belum diisi</StatusBadge>}
                      {asks && !open && <Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href={`${SETTINGS_HREF}?ubah=${k}`} aria-label={`${value === null ? "Ajukan" : "Ubah"} ${KIND[k].title}`}>{value === null ? "Ajukan" : "Ubah"}</Link>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </SectionCard>
          {waiting.length > 0 && (
            <SectionCard id="menunggu" title="Menunggu persetujuan">
              <ul className={ROWS}>
                {waiting.map((d) => (
                  <li key={d.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" data-pending={d.kind}>
                    <p className={ROW_NAME}>{KIND[d.kind].title}</p>
                    <Facts rows={[
                      ["Diusulkan", said(d.kind, d.payload)],
                      ["Bukti", d.evidence_ref],
                      d.responsible_name && d.responsible_on && ["Penanggung jawab pajak", `${d.responsible_name}, ${day(d.responsible_on)}`],
                      ["Alasan", d.reason],
                      ["Diajukan", `${d.requested_by ?? "Tim KlinikMu"}, ${when(d.requested_at)}`],
                    ]} />
                    {d.mine && <p className={MUTED}>Anda yang mengajukan. Pemilik Platform lain yang memutuskan.</p>}
                    <DecisionActions id={d.id} summary={`${KIND[d.kind].title}: ${said(d.kind, d.payload)}`} canDecide={po && !d.mine} canCancel={d.mine} />
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
        </div>
        <div className={RECORD.side}>
          <SectionCard id="riwayat" title="Riwayat">
            {closed.length === 0 ? <CardNote>Belum ada keputusan.</CardNote> : (
              <ul className={ROWS}>
                {closed.map((d) => (
                  <li key={d.id} className={ROW_HEAD}>
                    <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
                      <p className={ROW_NAME}>{`${KIND[d.kind].title}: ${said(d.kind, d.payload)}`}</p>
                      <p className={MUTED}>
                        {[`Bukti: ${d.evidence_ref}`, d.responsible_name && d.responsible_on && `Diperiksa ${d.responsible_name}, ${day(d.responsible_on)}`, `Diajukan ${d.requested_by ?? "tim KlinikMu"}, ${day(d.requested_at)}`,
                          d.decided_by && d.decided_at && `Diputuskan ${d.decided_by}, ${day(d.decided_at)}`, d.decision_reason && `Alasan: ${d.decision_reason}`].filter(Boolean).join(". ")}.
                      </p>
                    </div>
                    <StatusBadge tone={DECISION_STATE[d.state].tone}>{DECISION_STATE[d.state].label}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      </div>
    </div>,
  );
}
