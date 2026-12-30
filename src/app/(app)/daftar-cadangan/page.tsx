// Cetak Daftar Cadangan (DR-3, 0448): the day's patients of the branch on paper, with allergies and current medicines, for when internet or power
// fails. Printed in the morning or the evening before and kept in the locked folder of the paper procedure. Readers: the five roles that may read
// both (labels.ts); reached from Antrean Dokter, Ruang Tindakan and Siapkan. Every opening is one row in Log Audit.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { PrintButton } from "../../../components/print/print-button";
import { PrintDocument } from "../../../components/print/print-document";
import { PrintPreview } from "../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { dateText, dayTitle, time, ZONE } from "../jadwal/labels";
import { loadCadangan } from "./data";
import { allergyWords, medicineWords, READERS, serviceWords } from "./labels";

export const metadata: Metadata = { title: "Cetak Daftar Cadangan", robots: { index: false, follow: false } };
type Q = { hari?: string };
const TITLE = "Cetak Daftar Cadangan";
const WHY = "Pasien hari itu dengan alergi dan obatnya, untuk dipakai di kertas saat internet atau listrik mati.";

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const p = await loadCadangan(await searchParams);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "daftar cadangan pasien", roles: [...READERS] as Role[], role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  const { list } = p;
  const tabs = [{ label: "Hari Ini", href: "/daftar-cadangan", active: !p.tomorrow }, { label: "Besok", href: "/daftar-cadangan?hari=besok", active: p.tomorrow }];
  if (list.rows.length === 0) {
    return <ListPage as="section" title={TITLE} subtitle={WHY} tabsLabel="Hari" tabs={tabs} state={{ kind: "empty", message: `Belum ada pasien ${p.tomorrow ? "besok" : "hari ini"} di ${list.branch}.` }} />;
  }
  const zone = ZONE[list.timezone] ?? "";
  const printed = `${dateText(new Intl.DateTimeFormat("en-CA", { timeZone: list.timezone }).format(new Date(list.now)))} ${time(new Date(list.now), list.timezone)} ${zone}`.trim();
  return (
    <>
      <PageTitle title={TITLE} subtitle={WHY} actionSlot={<PrintButton />} tabs={{ label: "Hari", items: tabs }} />
      <PrintPreview items={[
        "Cetak setiap pagi, atau malam sebelumnya lewat Besok.",
        "Cetak lagi bila banyak janji berubah. Pasien yang mendaftar setelah dicetak tidak ada di kertas.",
        "Isinya data kesehatan. Simpan di map terkunci, lalu hancurkan setelah hari itu selesai.",
        "Tetap tanyakan alergi ke pasien sebelum tindakan atau obat.",
        "Setiap kali daftar ini dibuka, nama Anda tercatat di Log Audit.",
      ]}>
        <PrintDocument clinic={p.clinic} branch={list.branch} address={list.address} title={`Daftar Cadangan Pasien, ${dayTitle(list.day)}`} printedBy={p.printedBy} printedAt={printed}>
          <table>
            <thead>
              <tr><th scope="col">Jam</th><th scope="col">Pasien</th><th scope="col">Alergi</th><th scope="col">Obat yang dipakai</th><th scope="col">Layanan</th></tr>
            </thead>
            <tbody>
              {list.rows.map((r) => {
                const allergy = allergyWords(r);
                return (
                  <tr key={r.id}>
                    <td data-number>{time(new Date(r.at), list.timezone)}</td>
                    <th scope="row">{r.patient_name}<br />{r.patient_mrn}<br />{`Lahir ${dateText(r.birth_date)}`}</th>
                    <td>{allergy.strong ? <strong>{allergy.text}</strong> : allergy.text}</td>
                    <td>{medicineWords(r, list.now, list.timezone).map((t, i) => <div key={i}>{t}</div>)}</td>
                    <td>{serviceWords(r)}{r.performer && <><br />{r.performer}</>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p>{`${list.rows.length} jadwal, jam dalam ${zone || "waktu setempat"}. Berisi data kesehatan: simpan di map terkunci, hancurkan setelah hari itu selesai.`}</p>
        </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function DaftarCadanganPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat daftar pasien" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
