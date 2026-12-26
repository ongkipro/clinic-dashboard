// Konsol Pengelola › Pemulihan Akses › Ajukan (0415): who it is about comes from the record (an Owner of a clinic, a wish of a clinic's Owner, a member of
// the team), never from typing. The person who fills this in has spoken with that person; another Pemilik Platform approves.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { NativeSelect } from "../../../../components/ui/native-select";
import { readRecoveries } from "../../../../modules/vendor/recovery/recovery";
import { PintuKhususScene } from "../../_lib/scene";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../../_lib/shell";
import { ContactLine } from "../parts";
import { AskForm } from "./ask-form";
import s from "../../_lib/console.module.css";

export const metadata: Metadata = { title: "Ajukan Pemulihan Akses" };
const HREF = "/vendor/pemulihan";
const TITLE = "Ajukan Pemulihan Akses";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function AskRecoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  if (!mayOpen(gate.user.roles, HREF)) {
    return <ConsoleShell user={gate.user} current={HREF} leaf={TITLE}><PermissionState title="Pemulihan Akses" href={HREF} art={<PintuKhususScene />} /></ConsoleShell>;
  }
  const q = await searchParams;
  const id = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);
  const wish = id(q.permintaan), clinic = id(q.klinik), team = q.klinik === "tim";
  if ((q.permintaan && !wish) || (q.klinik && !clinic && !team)) notFound();
  const r = await readRecoveries(await vendorPool(), gate.caller, clinic);
  if (!r.ok) throw new Error("vendor_console_recovery_list refused");
  const row = wish ? r.data.rows.find((x) => x.id === wish && x.state === "wanted" && !x.self) : undefined;
  if (wish && !row) redirect(HREF); // decided or expired meanwhile
  if (clinic && !r.data.clinic) notFound();
  if (team && !r.data.team) redirect(HREF);
  const c = r.data.clinic;
  const contact = row ? row.contact : c?.contact;
  const people = row ? [{ id: row.id, name: row.person ?? "Nama tidak tersedia" }] : clinic ? c!.people : team ? r.data.team! : [];
  const chosen = row !== undefined || clinic !== null || team;
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={TITLE}>
      <div className={s.page}>
        <PageHead href={HREF} title={TITLE} lead="Isi setelah Anda berbicara langsung dengan orangnya dan melihat KTP-nya." />
        <div className={s.columns}>
          <div className={s.stack}>
            {!row && (
              <form method="get" className={s.form} aria-label="Pilih klinik atau tim">
                <div className={s.field}>
                  <label className={s.label} htmlFor="klinik">Akun dari</label>
                  <NativeSelect id="klinik" name="klinik" defaultValue={team ? "tim" : (clinic ?? "")} key={String(q.klinik ?? "")} required>
                    <option value="" disabled>Pilih klinik</option>
                    {r.data.team && <option value="tim">Tim KlinikMu</option>}
                    {(gate.user.around?.clinics ?? []).filter((x) => x.state !== "closed").map((x) => <option key={x.id} value={x.id}>{x.name ?? "Belum ada nama badan usaha"}</option>)}
                  </NativeSelect>
                </div>
                <div className={s.actions}><button type="submit" className={chosen ? s.plain : s.primary}>{chosen ? "Ganti" : "Lanjut"}</button></div>
              </form>
            )}
            {chosen && (c?.closed || people.length === 0 ? (
              <div className={s.box} role="status"><p className={s.boxText}>{c?.closed ? "Klinik ini sudah ditutup, jadi aksesnya tidak bisa dipulihkan." : clinic ? "Klinik ini belum punya Owner. Undang Owner dari halaman kliniknya." : "Belum ada anggota tim lain."}</p></div>
            ) : (
              <>
                {contact?.recent && (
                  <p className={s.warnNotice}>Kontak klinik ini diubah {whenWib(contact.changed_at)}. Pakai nomor atau email yang tertulis di kontrak yang ditandatangani.</p>
                )}
                <AskForm key={row?.id ?? clinic ?? "tim"} request={row?.id ?? null} clinic={clinic} team={team} people={people} picked={people.find((p) => p.id === q.orang)?.id} />
              </>
            ))}
          </div>
          <div className={s.side}>
            {row && (
              <section className={s.section} aria-labelledby="diminta">
                <h2 id="diminta" className={s.sectionTitle}>Diminta Owner</h2>
                <dl className={s.facts}>
                  <div><dt>Klinik</dt><dd>{row.clinic}</dd></div>
                  <div><dt>Oleh</dt><dd>{row.wanted_by}</dd></div>
                  <div><dt>Catatan</dt><dd>{row.wanted_note}</dd></div>
                  <div><dt>Berlaku sampai</dt><dd>{whenWib(row.expires_at)}</dd></div>
                </dl>
              </section>
            )}
            {(row || clinic) && (
              <section className={s.section} aria-labelledby="kontak">
                <h2 id="kontak" className={s.sectionTitle}>Kontak tercatat</h2>
                <div className={s.box}><p className={s.boxText}>{contact ? <ContactLine c={contact} /> : "Belum dicatat di konsol. Lihat kontraknya."}</p></div>
              </section>
            )}
            <section className={`${s.box} ${s.guide}`} aria-labelledby="cara">
              <h2 id="cara" className={s.sectionTitle}>Cara memeriksa</h2>
              <ol className={s.steps}>
                <li>Hubungi balik lewat nomor atau email di {team ? "data tim" : "kontrak"}, bukan yang dipakai peminta.</li>
                <li>Bertemu langsung atau lewat panggilan video, lalu lihat KTP-nya. Jangan simpan foto atau nomor KTP.</li>
                <li>Setelah diajukan, Pemilik Platform lain menyetujui dan memberikan tautan selama panggilan.</li>
              </ol>
              <Link prefetch={false} className={s.plain} href={HREF}>Lihat Semua Pemulihan</Link>
            </section>
          </div>
        </div>
      </div>
    </ConsoleShell>
  );
}
