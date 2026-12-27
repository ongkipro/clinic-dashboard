// Konsol Pengelola › Pemulihan Akses (IAM-15, 0415): an Owner, an account of several clinics or a person of the team who can no longer sign in. One person
// checks who it is and asks, another Pemilik Platform approves and gets the link, a used one is reviewed. Names only: no address, no token.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type RecoveryRow, STATE } from "../../../modules/vendor/recovery/labels";
import { readRecoveries } from "../../../modules/vendor/recovery/recovery";
import { PintuKhususScene } from "../_lib/scene";
import { consoleGate, vendorPool } from "../_lib/server";
import { Attentions, ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../_lib/shell";
import { ContactLine, WAY } from "./parts";
import { ReviewButton, RowActions } from "./row-actions";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Pemulihan Akses" };
const HREF = "/vendor/pemulihan";
const ONE_APPROVER = "Baru ada satu Pemilik Platform aktif dengan autentikator. Pemulihan akses butuh dua orang, jadi belum bisa disetujui.";

const who = (r: RecoveryRow) => r.person ?? "Nama tidak tersedia";
const where = (r: RecoveryRow) => (r.tenant_id ? `${r.owner ? "Owner" : "Staf"} ${r.clinic ?? "klinik tanpa nama"}` : "Tim KlinikMu");

// Label and value side by side, so the eye does not cross the whole card.
const PAIRS = `${s.pairs} @min-[43.75rem]/console:[&>div]:justify-start! @min-[43.75rem]/console:[&_dd]:text-left! @min-[43.75rem]/console:[&_dt]:w-44!`;

function Open({ r, owner, approvers }: { r: RecoveryRow; owner: boolean; approvers: number }) {
  return (
    <li className={s.card} data-recovery={r.id} data-state={r.state}>
      <div className={s.rowHead}>
        <div>
          <p className={s.cardTitle}>{who(r)}</p>
          <p className={s.help}>{where(r)}</p>
        </div>
        <StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>
      </div>
      <dl className={PAIRS}>
        {r.wanted_by && <div><dt>Diminta Owner klinik</dt><dd>{r.wanted_by}, {whenWib(r.created_at)}. {r.wanted_note}</dd></div>}
        {r.asked_by && <div><dt>Diperiksa oleh</dt><dd>{r.asked_by}, {whenWib(r.asked_at!)}</dd></div>}
        {r.asked_by && <div><dt>Cara memeriksa</dt><dd>{WAY(r.reached_by, r.met_by)}</dd></div>}
        {r.note && <div><dt>Catatan</dt><dd>{r.note}</dd></div>}
        {r.contact && <div><dt>Kontak tercatat</dt><dd><ContactLine c={r.contact} /></dd></div>}
        {r.approved_by && <div><dt>Disetujui oleh</dt><dd>{r.approved_by}, {whenWib(r.approved_at!)}</dd></div>}
        <div><dt>{r.state === "open" ? "Tautan berlaku sampai" : "Ditunggu sampai"}</dt><dd>{whenWib(r.expires_at)}</dd></div>
      </dl>
      {r.contact?.recent && r.state !== "open" && (
        <p className={s.warnNotice}>Kontak klinik ini diubah {whenWib(r.contact.changed_at)}. Cocokkan nomor atau emailnya dengan kontrak yang ditandatangani, bukan dengan konsol.</p>
      )}
      {r.self ? <p className={s.help}>Ini akun Anda sendiri. Orang lain yang mengurusnya.</p> : (
        <RowActions id={r.id} state={r.state} person={who(r)} vendor={!r.tenant_id} mine={r.mine} owner={owner} approvers={approvers} />
      )}
    </li>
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
  const reviewed = (x: RecoveryRow) => x.reviewed_by ? `${x.reviewed_by}, ${whenWib(x.reviewed_at!)}` : x.state !== "used" ? "Tidak perlu" : owner && !x.self ? <ReviewButton id={x.id} person={who(x)} /> : "Menunggu Pemilik Platform";
  return (
    <ConsoleShell user={gate.user} current={HREF}>
      <div className={s.page}>
        <PageHead
          href={HREF}
          lead="Untuk Owner, akun di beberapa klinik, dan anggota tim yang tidak bisa masuk lagi. Staf satu klinik dipulihkan oleh Owner kliniknya."
          actions={<Link prefetch={false} className={s.primary} href={`${HREF}/ajukan`}>Ajukan Pemulihan</Link>}
        />
        <Attentions items={[
          r.data.approvers < 2 && { href: owner ? "/vendor/tim" : undefined, goes: "Buka Tim", text: ONE_APPROVER },
          owner && review.length > 0 && { href: "#riwayat", text: `${review.length} pemulihan sudah dipakai dan perlu ditinjau.` },
        ]} />
        {open.length === 0 && past.length === 0 ? (
          <ListEmpty title="Belum ada pemulihan akses.">Ajukan bila seorang Owner menghubungi KlinikMu karena lupa kata sandi atau kehilangan ponselnya.</ListEmpty>
        ) : (
          <section className={s.section} aria-labelledby="berjalan">
            <h2 id="berjalan" className={s.sectionTitle}>Sedang berjalan</h2>
            {open.length === 0 ? <div className={s.box}><p className={s.boxMuted}>Tidak ada yang menunggu.</p></div> : (
              <ul className={s.rows} aria-label="Pemulihan yang berjalan">{open.map((x) => <Open key={x.id} r={x} owner={owner} approvers={r.data.approvers} />)}</ul>
            )}
          </section>
        )}
        {past.length > 0 && (
          <section className={s.section} aria-labelledby="riwayat">
            <h2 id="riwayat" className={s.sectionTitle}>Riwayat</h2>
            <div className={s.tableWrap} role="region" aria-label="Riwayat pemulihan akses" tabIndex={0}>
              <table className={s.table}>
                <caption className="sr-only">Riwayat pemulihan akses</caption>
                <thead>
                  <tr>
                    <th scope="col">Orang</th>
                    <th scope="col">Hasil</th>
                    <th scope="col">Diperiksa</th>
                    <th scope="col">Disetujui</th>
                    <th scope="col">Selesai</th>
                    <th scope="col">Ditinjau</th>
                  </tr>
                </thead>
                <tbody>
                  {past.map((x) => (
                    <tr key={x.id} data-recovery={x.id} data-state={x.state}>
                      <th scope="row">{who(x)}<p className={`${s.help} font-normal`}>{where(x)}</p></th>
                      <td><StatusBadge tone={STATE[x.state].tone}>{STATE[x.state].label}</StatusBadge>{x.close_reason && <p className={s.help}>{x.close_reason}</p>}</td>
                      <td>{x.asked_by ?? "Belum"}{x.asked_by && <p className={s.help}>{WAY(x.reached_by, x.met_by)}</p>}</td>
                      <td>{x.approved_by ?? "Tidak"}</td>
                      <td>{whenWib(x.closed_at!)}</td>
                      <td>{reviewed(x)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={s.cards} aria-label="Riwayat pemulihan akses">
              {past.map((x) => (
                <li key={x.id} className={s.card}>
                  <div className={s.rowHead}>
                    <div>
                      <p className={s.cardTitle}>{who(x)}</p>
                      <p className={s.help}>{where(x)}</p>
                    </div>
                    <StatusBadge tone={STATE[x.state].tone}>{STATE[x.state].label}</StatusBadge>
                  </div>
                  <dl className={s.pairs}>
                    {x.close_reason && <div><dt>Alasan</dt><dd>{x.close_reason}</dd></div>}
                    <div><dt>Diperiksa</dt><dd>{x.asked_by ?? "Belum"}{x.asked_by && <p className={s.help}>{WAY(x.reached_by, x.met_by)}</p>}</dd></div>
                    <div><dt>Disetujui</dt><dd>{x.approved_by ?? "Tidak"}</dd></div>
                    <div><dt>Selesai</dt><dd>{whenWib(x.closed_at!)}</dd></div>
                    <div><dt>Ditinjau</dt><dd>{reviewed(x)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </ConsoleShell>
  );
}
