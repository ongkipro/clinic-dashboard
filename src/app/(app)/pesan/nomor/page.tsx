// Nomor WhatsApp, "WhatsApp" under Pengaturan in the Admin Pusat menu and the Nomor tab of Pesan (UX-17, 19:223; T-090 over T-089's module): the WABA's onboarding state, Meta business verification, the portfolio limit
// and the daily outbound budget (SET-21), and each number with its branch, display name and quality. Read-only here for every reader;
// onboarding commands stay in the WABA module (Embedded Signup needs the live adapter, DEC-082). No token or PIN is ever shown.
import { FileText } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { PesanSepiScene } from "../../../../components/art/scenes";
import { FormRow, FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { formatPhone } from "../../../../lib/phone";
import { activeZone } from "../../active-zone";
import { loadNumbers, NUMBER_READERS } from "../data";
import { CATEGORY, NUMBER_STATE, restrictionText, sections, WABA_STATE } from "../labels";

export const metadata: Metadata = { title: "Nomor WhatsApp" };
const TITLE = "Nomor WhatsApp";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const value = "m-0 text-sm tabular-nums [overflow-wrap:anywhere]";
const ABOUT = "Akun dan nomor WhatsApp yang dipakai klinik.";
const QUALITY: Record<string, string> = { green: "Baik", yellow: "Sedang", red: "Rendah" };
const VERIFY: Record<string, string> = { unverified: "Belum diverifikasi", pending: "Sedang diverifikasi", verified: "Terverifikasi" };

async function Body() {
  const d = await loadNumbers();
  if (d.kind === "redirect") redirect(d.to);
  // no `page`: the menu gives this page to fewer roles than may read it, so a list of roles from there would be wrong
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "nomor WhatsApp", roles: [...NUMBER_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Nomor WhatsApp belum bisa dimuat.", retryHref: "/pesan/nomor" }} />;
  const w = d.d.waba;
  const { tabs, tabsLabel, secondary } = sections(d.role, "nomor");
  const head = { as: "section", title: TITLE, subtitle: ABOUT, tabs, tabsLabel, secondary: secondary?.map((x) => ({ ...x, icon: <FileText aria-hidden="true" /> })) } as const;
  // Owner and Admin Pusat arrange the connection with the KlinikMu team; every other reader asks them.
  const arranges = d.role === "owner" || d.role === "admin_pusat";
  // Onboarding (Embedded Signup) is not in the clinic UI (DEC-082): the connection is set up with the KlinikMu team, never by a role here.
  if (!w) {
    return <ListPage {...head} state={{ kind: "empty", art: <PesanSepiScene />,
      message: `WhatsApp klinik belum terhubung. ${arranges ? "Hubungi tim KlinikMu" : "Minta Owner atau Admin Pusat"} untuk menghubungkan nomor WhatsApp klinik. Saat menghubungkan, pilih penyimpanan pesan di Indonesia.` }} />;
  }
  const restricted = restrictionText(w, await activeZone());
  type N = (typeof d.d.numbers)[number];
  type C = (typeof d.counts)[number];
  const month = (c: C) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${c.month}-01T00:00:00Z`));
  const kind = (c: C) => CATEGORY[c.category] ?? "Balasan chat";
  const num = (v: number) => v.toLocaleString("id-ID");
  const stateOf = (n: N) => { const [label, tone] = NUMBER_STATE[n.state] ?? NUMBER_STATE.number_registered; return <StatusBadge tone={tone}>{label}</StatusBadge>; };
  const purpose = (n: N) => n.branch_id ? "Nomor cabang" : "Nomor brand (semua cabang)";
  const quality = (n: N) => QUALITY[n.quality_rating ?? ""] ?? "Belum dinilai";
  const also = "Tetap dipakai di aplikasi WhatsApp Business";
  return (
    <ListPage {...head} state={{ kind: "rows" }}>
      {restricted && <BlockedState reason={restricted} unblock={arranges ? "Buka akun Meta klinik untuk melihat alasannya dan mengajukan peninjauan." : "Minta Owner atau Admin Pusat membuka akun Meta klinik."} />}
      <FormSection title="Akun WhatsApp Business" action={<StatusBadge tone={w.state === "active" ? "success" : w.state === "revoked" ? "locked" : "warning"}>{WABA_STATE[w.state] ?? w.state}</StatusBadge>}
        description={w.onboarding_channel === "bsp_fallback" ? "Terhubung lewat mitra WhatsApp. Nanti dipindahkan ke sambungan langsung dengan Meta." : undefined}>
        <FormRow label="Verifikasi bisnis Meta" help={w.state === "verification_required" ? `Sekarang klinik hanya bisa memakai 2 nomor WhatsApp. Untuk menambah nomor, ${arranges ? "selesaikan verifikasi bisnis di akun Meta klinik." : "minta Owner atau Admin Pusat menyelesaikan verifikasi bisnis Meta."}` : undefined}>
          <p className={value}>{VERIFY[w.business_verification_status] ?? w.business_verification_status}</p>
        </FormRow>
        <FormRow label="Penyimpanan pesan di Meta" help={`Dipasang saat nomor dihubungkan. Sulit diubah setelahnya.${w.onboarding_channel === "bsp_fallback" ? " Pastikan ke tim KlinikMu." : ""}`}><p className={value}>Indonesia</p></FormRow>
        <FormRow label="Batas pesan Meta"><p className={value}>{`${w.portfolio_messaging_limit.toLocaleString("id-ID")} kontak per 24 jam`}</p></FormRow>
        <FormRow label="Batas kirim harian klinik"><p className={value}>{`${w.daily_outbound_budget.toLocaleString("id-ID")} pesan`}</p></FormRow>
      </FormSection>
      <FormSection stacked title="Nomor yang terdaftar">
        {d.d.numbers.length === 0 ? <p className={muted}>Belum ada nomor terdaftar.</p> : (
          <>
          {d.d.numbers.some((n) => n.state === "display_name_pending") && <p className={muted}>Nama tampil yang ditinjau sedang diperiksa Meta. Tidak ada yang perlu Anda lakukan sekarang. Bila sudah lama, tanyakan ke tim KlinikMu.</p>}
          <TableOrRows<N> label="Nomor" rows={d.d.numbers} rowKey={(n) => n.id}
            columns={[
              { id: "nama", label: "Nama tampil", cell: (n) => <ItemCell name={n.display_name} code={formatPhone(n.phone_number)} /> },
              { id: "pakai", label: "Dipakai untuk", cell: (n) => <span className="grid"><span>{purpose(n)}</span>{n.is_coexistence && <span className="text-xs text-muted-foreground">{also}</span>}</span> },
              { id: "kualitas", label: "Kualitas", cell: quality },
              { id: "status", label: "Status", cell: stateOf },
            ]}
            row={(n) => <WorkRow key={n.id} name={n.display_name} badge={stateOf(n)} detail={[formatPhone(n.phone_number), purpose(n), n.is_coexistence ? also : null, `Kualitas ${quality(n).toLowerCase()}`].filter(Boolean).join(" · ")} />} />
          </>
        )}
      </FormSection>
      <FormSection stacked title="Pesan terkirim per bulan" description="Untuk dicocokkan dengan tagihan Meta: enam bulan terakhir, per jenis pesan. Harga ada di tagihan Meta. Pesan dari aplikasi WhatsApp Business dan kode OTP tidak ikut dihitung.">
        {d.counts.length === 0 ? <p className={muted}>Belum ada pesan terkirim dalam enam bulan terakhir.</p> : (
          <TableOrRows<C> label="Pesan terkirim per bulan" rows={d.counts} rowKey={(c) => `${c.month}-${c.category}`}
            columns={[
              { id: "bulan", label: "Bulan", cell: month },
              { id: "jenis", label: "Jenis pesan", cell: kind },
              { id: "terkirim", label: "Terkirim", numeric: true, cell: (c) => num(c.sent) },
              { id: "sampai", label: "Sampai di HP", numeric: true, cell: (c) => num(c.delivered) },
            ]}
            row={(c) => <WorkRow key={`${c.month}-${c.category}`} name={`${month(c)}, ${kind(c)}`} detail={`${num(c.sent)} terkirim, ${num(c.delivered)} sampai di HP`} />} />
        )}
      </FormSection>
    </ListPage>
  );
}

export default function NomorPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} subtitle={ABOUT} tabs={{ label: "", items: [], place: true }} /><LoadingList rows={3} label="Memuat nomor" /></>}>
        <Body />
      </Suspense>
    </main>
  );
}
