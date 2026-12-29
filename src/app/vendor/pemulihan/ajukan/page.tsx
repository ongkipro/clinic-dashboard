// Konsol Pengelola › Pemulihan Akses › Ajukan (0415): who it is about comes from the record (an Owner of a clinic, a wish of a clinic's Owner, a member of
// the team), never from typing. The person who fills this in has spoken with that person; another Pemilik Platform approves.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CardNote } from "../../../../components/dashboard/section-card";
import { Facts } from "../../../../components/templates/facts";
import { FormColumns, FormRow, FormSection } from "../../../../components/templates/form-page";
import { buttonVariants } from "../../../../components/ui/button";
import { NativeSelect } from "../../../../components/ui/native-select";
import { Notice } from "../../../../components/ui/notice";
import { NO_NAME } from "../../../../modules/vendor/home/labels";
import { readRecoveries } from "../../../../modules/vendor/recovery/recovery";
import { PintuKhususScene } from "../../_lib/scene";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../../_lib/shell";
import { ContactLine } from "../parts";
import { AskForm } from "./ask-form";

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
  const side = (
    <>
      {row && (
        <FormSection title="Diminta Owner" stacked>
          <Facts rows={[["Klinik", row.clinic], ["Oleh", row.wanted_by], ["Catatan", row.wanted_note], ["Berlaku sampai", whenWib(row.expires_at)]]} />
        </FormSection>
      )}
      {(row || clinic) && (
        <FormSection title="Kontak tercatat" stacked>
          {contact ? <p className="m-0 text-sm [overflow-wrap:anywhere]"><ContactLine c={contact} /></p> : <CardNote>Belum dicatat di konsol. Lihat kontraknya.</CardNote>}
        </FormSection>
      )}
      <FormSection title="Cara memeriksa" stacked>
        <ol className="m-0 grid min-w-0 list-decimal gap-3 pl-5 text-sm marker:font-medium marker:text-primary">
          <li>Hubungi balik lewat nomor atau email di {team ? "data tim" : "kontrak"}, bukan yang dipakai peminta.</li>
          <li>Bertemu langsung atau lewat panggilan video, lalu lihat KTP-nya. Jangan simpan foto atau nomor KTP.</li>
          <li>Setelah diajukan, Pemilik Platform lain menyetujui dan memberikan tautan selama panggilan.</li>
        </ol>
        <Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} justify-self-start no-underline`} href={HREF}>Lihat Semua Pemulihan</Link>
      </FormSection>
    </>
  );
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={TITLE}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead href={HREF} title={TITLE} lead="Isi setelah Anda berbicara langsung dengan orangnya dan melihat KTP-nya." />
        <FormColumns side={side}>
          {!row && (
            <FormSection title="Pilih klinik atau tim">
              <FormRow label="Akun dari" htmlFor="klinik">
                <form method="get" className="flex min-w-0 flex-wrap items-center gap-2" aria-label="Pilih klinik atau tim">
                  <NativeSelect id="klinik" name="klinik" wrapperClassName="flex-[1_1_12rem]" defaultValue={team ? "tim" : (clinic ?? "")} key={String(q.klinik ?? "")} required>
                    <option value="" disabled>Pilih klinik</option>
                    {r.data.team && <option value="tim">Tim KlinikMu</option>}
                    {(gate.user.around?.clinics ?? []).filter((x) => x.state !== "closed").map((x) => <option key={x.id} value={x.id}>{x.name ?? NO_NAME}</option>)}
                  </NativeSelect>
                  <button type="submit" className={buttonVariants({ variant: chosen ? "outline" : "default" })}>{chosen ? "Ganti" : "Lanjut"}</button>
                </form>
              </FormRow>
            </FormSection>
          )}
          {chosen && (c?.closed || people.length === 0 ? (
            <Notice tone="warning">{c?.closed ? "Klinik ini sudah ditutup, jadi aksesnya tidak bisa dipulihkan." : clinic ? "Klinik ini belum punya Owner. Undang Owner dari halaman kliniknya." : "Belum ada anggota tim lain."}</Notice>
          ) : (
            <>
              {contact?.recent && (
                <Notice tone="warning">Kontak klinik ini diubah {whenWib(contact.changed_at)}. Pakai nomor atau email yang tertulis di kontrak yang ditandatangani.</Notice>
              )}
              <AskForm key={row?.id ?? clinic ?? "tim"} request={row?.id ?? null} clinic={clinic} team={team} people={people} picked={people.find((p) => p.id === q.orang)?.id} />
            </>
          ))}
        </FormColumns>
      </div>
    </ConsoleShell>
  );
}
