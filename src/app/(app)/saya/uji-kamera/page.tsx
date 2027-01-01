// Uji Kamera: a test on staging, for clinic phones. The camera opens inside the page, each photo goes straight to the server, and the person then looks on
// the phone for a copy. Test cards only, never a patient: what arrives stands in the memory of the server (received.ts), apart from every record.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { FormColumns, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { WorkRow } from "../../../../components/templates/rows";
import { PageTitle, RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Notice } from "../../../../components/ui/notice";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { CAMERA_TEST, cameraTestOpen } from "../../../../lib/camera-test";
import { requestContext } from "../../../../modules/org/context/store";
import { CameraTest } from "./camera";
import { HOURS, mine, PER_PERSON } from "./received";

export const metadata: Metadata = { title: "Uji Kamera" };

const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

async function Body() {
  await connection();
  if (!cameraTestOpen(process.env.DEPLOY_ENV)) notFound();
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return <BlockedState reason="Akun Anda belum punya peran atau cabang aktif" unblock="Owner atau Admin Pusat klinik Anda dapat menambahkannya" />;
  const photos = mine(rc.active.context);
  return (
    <>
      <PageTitle back={{ label: "Saya", href: "/saya" }} title="Uji Kamera" subtitle="Foto diambil di halaman ini dan langsung dikirim ke server." />
      <Notice tone="todo">Pakai kartu uji saja. Jangan memotret pasien, wajah, atau rekam medis.</Notice>
      <FormColumns
        side={
          <FormGuide
            title="Yang Diperiksa di HP"
            items={[
              "Galeri, folder kamera, Terbaru, dan Baru Dihapus: tidak boleh ada salinan foto.",
              "Google Foto atau iCloud di HP ini: tidak boleh ada salinan foto.",
              "Matikan koneksi, ambil foto, nyalakan lagi, lalu tekan Kirim Ulang: foto tercatat satu kali.",
              "Foto yang belum tersimpan hilang bila halaman ini ditutup atau dimuat ulang.",
            ]}
          />
        }
      >
        <CameraTest />
        <FormSection title={`Foto di Server Uji (${photos.length})`} description={`Foto yang Anda kirim dengan akun ini. Paling banyak ${PER_PERSON} foto terakhir, dan hilang sendiri setelah ${HOURS} jam. Buka dari komputer untuk menilai ketajamannya, supaya HP tetap bersih.`} stacked>
          {photos.length === 0 ? (
            <p className="m-0 text-sm text-muted-foreground">Belum ada foto yang tersimpan di server uji.</p>
          ) : (
            <RowList label="Foto di server uji">
              {photos.map((p, i) => (
                <WorkRow
                  key={p.id}
                  name={`Foto ${photos.length - i}`}
                  detail={`${p.width} × ${p.height}, ${kb(p.bytes.length)}, diterima ${p.arrivals} kali, disimpan 1`}
                  next={<Button asChild variant="outline"><a href={`${CAMERA_TEST}/foto/${p.id}`} target="_blank" rel="noreferrer" aria-label={`Lihat Foto ${photos.length - i}`}>Lihat</a></Button>}
                />
              ))}
            </RowList>
          )}
        </FormSection>
      </FormColumns>
    </>
  );
}

export default function UjiKameraPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} label="Memuat uji kamera" />}><Body /></Suspense>
    </main>
  );
}
