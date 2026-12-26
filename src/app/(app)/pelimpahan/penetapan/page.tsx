// Penetapan Jenis Tindakan yang Dilimpahkan (/pelimpahan/penetapan; DECIDED-q-clinical C13): the list the head of the clinic sets of what a doctor may hand to a nurse,
// from the fixed table of the app (service/floor.ts), with the nurses whose paper is valid today. A draft until it is signed on paper; the signed file goes to Dokumen Cabang.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { PrintButton } from "../../../../components/print/print-button";
import { PrintDocument } from "../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { CATEGORIES, floorMode } from "../../../../modules/catalog/service/floor";
import { CATEGORY_LABEL } from "../../../../modules/catalog/service/labels";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { paperHead } from "../../privasi/head";
import { loadDelegations } from "../data";
import { date, when } from "../labels";

const TITLE = "Penetapan Jenis Tindakan yang Dilimpahkan";
export const metadata: Metadata = { title: "Penetapan Jenis Tindakan yang Dilimpahkan" };
const WRITERS: Role[] = ["doctor", "facility_head"];

async function Body() {
  const d = await loadDelegations();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (d.kind === "forbidden" || !WRITERS.includes(d.o.role as Role)) return <ListPage as="section" title={TITLE} back={{ label: "Pelimpahan Tindakan", href: "/pelimpahan" }} state={{ kind: "permission", object: "penetapan pelimpahan", roles: WRITERS, role: d.kind === "forbidden" ? d.role : d.o.role }} />;
  const rc = await requestContext();
  if (rc.kind !== "ok") redirect("/pelimpahan");
  const c = rc.active.context;
  const head = await withTenantContext(await appPool(), c, async (db) => ({
    ...(await paperHead(db, c.staffId)), branch: (await db.query<{ name: string; address: string | null }>(`select name, address from branches where id = $1`, [c.activeBranchId])).rows[0],
  }));
  const nurses = (k: string) => d.o.delegations.filter((x) => x.category === k && (x.state === "valid" || x.state === "ending")).map((x) => `${x.staff_name} (sampai ${date(x.valid_until)})`);
  return (
    <>
      <PageTitle title={TITLE} back={{ label: "Pelimpahan Tindakan", href: "/pelimpahan" }} subtitle="Lembar untuk ditandatangani pimpinan klinik." actionSlot={<div className="flex min-w-0 flex-wrap items-center gap-2">{d.o.role === "facility_head" && <Button asChild variant="outline"><Link href="/kepatuhan/dokumen" className="no-underline">Dokumen Cabang</Link></Button>}<PrintButton /></div>} />
      <PrintPreview title="Sebelum ditandatangani" items={["Lembar ini masih draf sampai ditandatangani.", "Coret jenis tindakan yang tidak Anda limpahkan di klinik ini.", "Pastikan setiap perawat punya surat pelimpahan sendiri.", "Setelah ditandatangani, Owner atau Admin Pusat menyimpan hasil pindainya di Dokumen Cabang.", SAVE_PDF]}>
        <PrintDocument clinic={head.clinic} branch={head.branch?.name ?? ""} address={head.branch?.address} title={TITLE} printedBy={head.by} printedAt={when(new Date().toISOString())}
          signatures={[{ role: "Dokter penanggung jawab" }]}>
          <div className="grid gap-3">
          <p>Jenis tindakan di bawah ini dapat dilimpahkan dokter kepada perawat, dengan surat pelimpahan tertulis, di bawah supervisi dokter yang hadir pada hari itu. Perawat tidak mengambil keputusan medis dan melapor kembali kepada dokter. Tanggung jawab tetap pada dokter.</p>
          <table>
            <thead><tr><th>Jenis tindakan</th><th>Perawat dengan surat yang berlaku hari ini</th></tr></thead>
            <tbody>{CATEGORIES.filter((k) => floorMode(k, "nurse") === "supervised").map((k) => <tr key={k}><th scope="row">{CATEGORY_LABEL[k] ?? k}</th><td>{nurses(k).join(", ") || "Belum ada"}</td></tr>)}</tbody>
          </table>
          <p>{`Tidak dilimpahkan, hanya dikerjakan dokter: ${CATEGORIES.filter((k) => floorMode(k, "nurse") === "assists" && k !== "consultation").map((k) => CATEGORY_LABEL[k] ?? k).join(", ")}. Semua jenis tindakan di atas tidak dilimpahkan kepada terapis atau ahli kecantikan.`}</p>
          <p>Dasar: Permenkes 13/2025 pasal 182 dan 183, PP 28/2024 pasal 745, UU 17/2023 pasal 290.</p>
          <p>Lembar ini berlaku setelah ditandatangani. Ditandatangani pada tanggal: ……………………………</p>
          </div>
        </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function PenetapanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Pelimpahan Tindakan", href: "/pelimpahan" }} /><LoadingList rows={4} /></>}><Body /></Suspense>
    </main>
  );
}
