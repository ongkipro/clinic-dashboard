// Konsol Pengelola › Pengajuan Demo › Catat Pengajuan (0405): a clinic that asked by phone, WhatsApp, email or in person. The same two
// roles as the list; the page reads no applicant.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FormColumns, FormGuide } from "../../../../components/templates/form-page";
import { PintuKhususScene } from "../../_lib/scene";
import { consoleGate } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen } from "../../_lib/shell";
import { ByHandForm } from "./by-hand-form";

export const metadata: Metadata = { title: "Catat Pengajuan Demo" };

const HREF = "/vendor/pengajuan-demo";
const TITLE = "Catat Pengajuan Demo";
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
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <PageHead href={HREF} title={TITLE} lead="Untuk calon klinik yang menghubungi KlinikMu lewat telepon, WhatsApp, email, atau bertemu langsung." />
          <FormColumns
            side={
              <FormGuide
                title="Setelah disimpan"
                items={[
                  "Pengajuan masuk ke daftar atas nama Anda.",
                  "Pada tanggal tindak lanjut, pengajuan naik ke urutan atas.",
                  "Bila klinik setuju, tambahkan kliniknya dari halaman pengajuan. Isiannya ikut terbawa.",
                ]}
              />
            }
          >
            <ByHandForm today={wib(now)} earliest={wib(new Date(now.getTime() - 90 * 86_400_000))} latest={wib(new Date(now.getTime() + 365 * 86_400_000))} />
          </FormColumns>
        </div>
      ) : (
        <PermissionState title="Pengajuan Demo" href={HREF} art={<PintuKhususScene />} />
      )}
    </ConsoleShell>
  );
}
