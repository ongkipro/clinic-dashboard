// Konsol Pengelola › Pemulihan Akses (IAM-15, 0415): an Owner, an account of several clinics or a person of the team who can no longer sign in. One person
// checks who it is and asks, another Pemilik Platform approves and gets the link, a used one is reviewed. Names only: no address, no token.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CardNote, SectionCard } from "../../../components/dashboard/section-card";
import { type DataColumn, UntilTier } from "../../../components/templates/data-table";
import { Facts } from "../../../components/templates/facts";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { buttonVariants } from "../../../components/ui/button";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type RecoveryRow, STATE } from "../../../modules/vendor/recovery/labels";
import { readRecoveries } from "../../../modules/vendor/recovery/recovery";
import { PintuKhususScene } from "../_lib/scene";
import { consoleGate, vendorPool } from "../_lib/server";
import { Attentions, ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../_lib/shell";
import { ContactLine, WAY } from "./parts";
import { RecoveryCard, ReviewButton } from "./row-actions";

export const metadata: Metadata = { title: "Pemulihan Akses" };
const HREF = "/vendor/pemulihan";
const ONE_APPROVER = "Baru ada satu Pemilik Platform aktif dengan autentikator. Pemulihan akses butuh dua orang, jadi belum bisa disetujui.";

const who = (r: RecoveryRow) => r.person ?? "Nama tidak tersedia";
const where = (r: RecoveryRow) => (r.tenant_id ? `${r.owner ? "Owner" : "Staf"} ${r.clinic ?? "klinik tanpa nama"}` : "Tim KlinikMu");

// While a one-time link stands open, copying it is the step, and the button that starts another recovery is a plain one.
const GIVES_WAY = "group-has-data-one-time-link/page:border-border group-has-data-one-time-link/page:bg-background group-has-data-one-time-link/page:text-foreground group-has-data-one-time-link/page:shadow-xs group-has-data-one-time-link/page:hover:bg-accent group-has-data-one-time-link/page:active:bg-pressed";

function Open({ r, owner, approvers }: { r: RecoveryRow; owner: boolean; approvers: number }) {
  return (
    <RecoveryCard id={r.id} state={r.state} person={who(r)} where={where(r)} vendor={!r.tenant_id} mine={r.mine} self={r.self} owner={owner} approvers={approvers}>
      <div className="min-w-0 text-sm">
        <Facts rows={[
          r.wanted_by && ["Diminta Owner klinik", <>{r.wanted_by}, {whenWib(r.created_at)}. {r.wanted_note}</>],
          r.asked_by && ["Diperiksa oleh", `${r.asked_by}, ${whenWib(r.asked_at!)}`],
          r.asked_by && ["Cara memeriksa", WAY(r.reached_by, r.met_by)],
          r.note && ["Catatan", r.note],
          r.contact && ["Kontak tercatat", <ContactLine key="kontak" c={r.contact} />],
          r.approved_by && ["Disetujui oleh", `${r.approved_by}, ${whenWib(r.approved_at!)}`],
          // The time to wait for an approval says nothing about the link that was just made.
          [r.state === "open" ? "Tautan berlaku sampai" : "Ditunggu sampai", whenWib(r.expires_at), r.state === "checked" ? "group-data-[state=open]/rec:hidden!" : undefined],
        ]} />
      </div>
      {r.contact?.recent && r.state !== "open" && (
        <Notice tone="warning">Kontak klinik ini diubah {whenWib(r.contact.changed_at)}. Cocokkan nomor atau emailnya dengan kontrak yang ditandatangani, bukan dengan konsol.</Notice>
      )}
    </RecoveryCard>
  );
}

export default async function RecoveryPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  if (!mayOpen(gate.user.roles, HREF)) {
    return <ConsoleShell user={gate.user} current={HREF}><PermissionState title="Pemulihan Akses" href={HREF} art={<PintuKhususScene />} /></ConsoleShell>;
  }
  const r = await readRecoveries(await vendorPool(), gate.caller, null);
  if (!r.ok) throw new Error("vendor_console_recovery_list refused");
  const owner = gate.user.roles.includes("platform_owner");
  const open = r.data.rows.filter((x) => !x.closed_at);
  const past = r.data.rows.filter((x) => x.closed_at);
  const review = past.filter((x) => x.state === "used" && !x.reviewed_at && !x.self);
  const mayReview = (x: RecoveryRow) => x.state === "used" && !x.reviewed_by && owner && !x.self;
  const reviewed = (x: RecoveryRow) => x.reviewed_by ? `${x.reviewed_by}, ${whenWib(x.reviewed_at!)}` : x.state !== "used" ? "Tidak perlu" : mayReview(x) ? <ReviewButton id={x.id} person={who(x)} /> : "Menunggu Pemilik Platform";
  const badge = (x: RecoveryRow) => <StatusBadge tone={STATE[x.state].tone}>{STATE[x.state].label}</StatusBadge>;
  const under = (x: React.ReactNode) => <span className={`${FIELD_HINT} block`}>{x}</span>;
  const columns: [DataColumn<RecoveryRow>, ...DataColumn<RecoveryRow>[]] = [
    { id: "orang", label: "Orang", cell: (x) => <PersonCell name={who(x)} detail={<>{where(x)}<UntilTier at="t4">{`Disetujui: ${x.approved_by ?? "Tidak"}`}</UntilTier></>} /> },
    { id: "hasil", label: "Hasil", cell: (x) => <>{badge(x)}{x.close_reason && under(x.close_reason)}</> },
    { id: "diperiksa", label: "Diperiksa", cell: (x) => <>{x.asked_by ?? "Belum"}{x.asked_by && under(WAY(x.reached_by, x.met_by))}</> },
    { id: "disetujui", label: "Disetujui", at: "t4", cell: (x) => x.approved_by ?? "Tidak" },
    { id: "selesai", label: "Selesai", cell: (x) => whenWib(x.closed_at!) },
    { id: "ditinjau", label: "Ditinjau", cell: reviewed },
  ];
  const row = (x: RecoveryRow) => (
    <WorkRow
      key={x.id}
      name={who(x)}
      person
      badge={badge(x)}
      detail={(
        <>
          <span className="block">{where(x)}</span>
          {x.close_reason && <span className="block">Alasan: {x.close_reason}</span>}
          <span className="block">Diperiksa: {x.asked_by ? `${x.asked_by}, ${WAY(x.reached_by, x.met_by)}` : "Belum"}</span>
          <span className="block">{`Disetujui: ${x.approved_by ?? "Tidak"} · Selesai: ${whenWib(x.closed_at!)}`}</span>
          {!mayReview(x) && <span className="block">Ditinjau: {reviewed(x)}</span>}
        </>
      )}
      next={mayReview(x) && reviewed(x)}
    />
  );
  return (
    <ConsoleShell user={gate.user} current={HREF}>
      <div className="group/page grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead
          href={HREF}
          lead="Untuk Owner, akun di beberapa klinik, dan anggota tim yang tidak bisa masuk lagi. Staf satu klinik dipulihkan oleh Owner kliniknya."
          actions={<Link prefetch={false} className={`${buttonVariants()} ${GIVES_WAY} no-underline`} href={`${HREF}/ajukan`}>Ajukan Pemulihan</Link>}
        />
        {r.data.approvers < 2 && (
          <Notice tone="warning" action={owner && <Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href="/vendor/tim">Buka Tim</Link>}>{ONE_APPROVER}</Notice>
        )}
        <Attentions items={[
          owner && review.length > 0 && { href: "#riwayat", text: `${review.length} pemulihan sudah dipakai dan perlu ditinjau.` },
        ]} />
        {open.length === 0 && past.length === 0 ? (
          <ListEmpty title="Belum ada pemulihan akses.">Ajukan bila seorang Owner menghubungi KlinikMu karena lupa kata sandi atau kehilangan ponselnya.</ListEmpty>
        ) : (
          <SectionCard id="berjalan" title="Sedang berjalan">
            {open.length === 0 ? <CardNote>Tidak ada yang menunggu.</CardNote> : (
              <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0" aria-label="Pemulihan yang berjalan">{open.map((x) => <Open key={x.id} r={x} owner={owner} approvers={r.data.approvers} />)}</ul>
            )}
          </SectionCard>
        )}
        {past.length > 0 && (
          <SectionCard id="riwayat" title="Riwayat">
            <TableOrRows label="Riwayat pemulihan akses" columns={columns} rows={past} rowKey={(x) => x.id} mark={(x) => ({ "data-recovery": x.id, "data-state": x.state })} row={row} from="48em" />
          </SectionCard>
        )}
      </div>
    </ConsoleShell>
  );
}
