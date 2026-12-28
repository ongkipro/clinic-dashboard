// The list of Daftar Pasien (PR-76, 19:75, T-041), beside the open patient from t4 (../layout.tsx) once a search has rows: search and filters for the 13 identity readers (the query posted,
// never in a URL); marketing sees only its consented contacts (masked phone, no profile link); purchasing
// and auditor get the permission state. Results carry no clinical content.
import { Megaphone, UserPlus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { loadDaftar } from "../_components/data";
import { PatientList } from "../_components/list";

const TITLE = "Daftar Pasien";

async function Body({ searchParams }: { searchParams: Promise<{ wali?: string }> }) {
  const guardians = (await searchParams).wali === "1"; // the address of the former page Keluarga / Wali
  const d = await loadDaftar();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "daftar pasien", page: "/pasien" }} />;
  if (d.kind === "marketing") {
    return (
      <ListPage noun="pasien" as="section" title={TITLE} subtitle="Pasien yang setuju menerima pesan promo WhatsApp."
        primaryAction={{ label: "Buka Kampanye & Segmen", href: "/kampanye", icon: <Megaphone aria-hidden="true" /> }}
        state={d.contacts.length === 0 ? { kind: "empty", message: "Belum ada pasien yang setuju menerima pesan promo." } : { kind: "rows" }}>
        <DataTable caption="Kontak promo" rows={d.contacts} rowKey={(c) => c.id} from="32em" columns={[
          { id: "nama", label: "Pasien", cell: (c) => <PersonCell name={c.fullName} /> },
          { id: "hp", label: "Nomor HP", cell: (c) => <span className="tabular">{c.phone ?? "Tanpa nomor HP"}</span>, off: (c) => !c.phone },
        ]} />
      </ListPage>
    );
  }
  const canCreate = ["fo_cashier", "central_cs"].includes(d.role);
  return (
    <PatientList key={guardians ? "wali" : "semua"} start={guardians ? { has_guardian: true } : undefined} ctx={d.ctx} branches={d.branches.map((b) => ({ id: b.id, name: b.name }))} segments={d.segments}
      head={<PageTitle givesWay title={TITLE} subtitle={canCreate ? "Cari pasien, atau daftarkan yang baru." : "Cari pasien, lalu buka datanya."}
        action={canCreate ? { label: "Daftarkan Pasien Baru", href: "/pasien/baru", icon: <UserPlus aria-hidden="true" /> } : undefined} />} />
  );
}

export default function DaftarPasien({ searchParams }: { searchParams: Promise<{ wali?: string }> }) {
  return (
    <Suspense fallback={<section className="grid w-full min-w-0 gap-4"><PageTitle title={TITLE} /><LoadingList label="Memuat daftar pasien" /></section>}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
