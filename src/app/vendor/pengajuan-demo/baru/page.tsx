// Konsol Pengelola › Pengajuan Demo › Tulis Pengajuan (0405): a clinic that asked by phone, WhatsApp, email or in person. The same two
// roles as the list; the page reads no applicant.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PintuKhususScene } from "../../_lib/scene";
import { consoleGate } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen } from "../../_lib/shell";
import { ByHandForm } from "./by-hand-form";
import s from "../../_lib/console.module.css";

export const metadata: Metadata = { title: "Tulis Pengajuan Demo" };

const HREF = "/vendor/pengajuan-demo";
const TITLE = "Tulis Pengajuan Demo";
const wib = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);

export default async function DemoByHandPage() {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const now = new Date();
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={TITLE}>
      {mayOpen(gate.user.roles, HREF) ? (
        <div className={s.page}>
          <PageHead href={HREF} title={TITLE} lead="Untuk calon klinik yang menghubungi KlinikMu lewat telepon, WhatsApp, email, atau bertemu langsung." />
          <div className={s.columns}>
            <div className={s.stack}><ByHandForm today={wib(now)} earliest={wib(new Date(now.getTime() - 90 * 86_400_000))} latest={wib(new Date(now.getTime() + 365 * 86_400_000))} /></div>
            <div className={s.side}>
              <section className={`${s.box} ${s.guide}`} aria-labelledby="sesudah">
                <h2 id="sesudah" className={s.sectionTitle}>Setelah disimpan</h2>
                <ol className={s.steps}>
                  <li>Pengajuan masuk ke daftar atas nama Anda.</li>
                  <li>Pada tanggal tindak lanjut, pengajuan naik ke urutan atas.</li>
                  <li>Bila klinik setuju, tambahkan kliniknya dari halaman pengajuan. Isiannya ikut terbawa.</li>
                </ol>
              </section>
            </div>
          </div>
        </div>
      ) : (
        <PermissionState title="Pengajuan Demo" href={HREF} art={<PintuKhususScene />} />
      )}
    </ConsoleShell>
  );
}
