// One request of the signed-in person: what they asked for, and who decides or decided it. Reading only; the notification
// "Permintaan Anda disetujui / ditolak" opens this page in any role.
import { cn } from "cn";
import { FileText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadOne } from "../data";
import { aboutOf, amountOf, headOf, kindUnder, openTarget, outcomeOf, reasonNote, roleName, STATE, titleOf, when } from "../labels";

export const metadata: Metadata = { title: "Permintaan Saya" };

function Fact({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="grid min-w-0 gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadOne(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Permintaan Saya" object="permintaan" page="/saya/permintaan" />;
  if (d.kind === "not-found") notFound();
  const r = d.request;
  const open = openTarget(r, d);
  const note = reasonNote(r, d);
  return (
    <DetailPage
      as="section"
      avatar={<FileText />}
      title={headOf(r)}
      back={{ label: "Permintaan Saya", href: "/saya/permintaan" }}
      subtitle={`${headOf(r) === titleOf(r) ? "" : `${titleOf(r)} · `}Diajukan ${when(r.requestedAt)}`}
      status={STATE[r.state]}
      sections={[
        {
          id: "permintaan",
          label: "Permintaan",
          content: (
            <dl className="m-0 grid gap-4 @t2/page:grid-cols-2">
              <Fact label="Yang diminta" value={kindUnder(r) === aboutOf(r) ? aboutOf(r) : null} />
              <Fact label="Nilai" value={amountOf(r)} />
              <Fact label="Alasan Anda" value={r.reason} />
              <Fact label="Diajukan sebagai" value={roleName(r.requestedAs)} />
              <Fact label="Cabang" value={r.branchName} />
            </dl>
          ),
        },
        {
          id: "keputusan",
          label: "Keputusan",
          side: true,
          content: (
            <div className="grid min-w-0 gap-3">
              <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{outcomeOf(r)}</p>
              {r.decisionReason && <dl className="m-0 grid gap-3"><Fact label="Alasan keputusan" value={r.decisionReason} /></dl>}
              {note && <p className="m-0 text-sm text-muted-foreground">{note}</p>}
              {open && <Link href={open.href} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}>{open.label}</Link>}
            </div>
          ),
        },
      ]}
    />
  );
}

// The <main> is the frame's (../layout.tsx): from t4 the list stands beside this page.
export default function PermintaanSayaDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<LoadingList rows={4} label="Memuat permintaan" record />}><Body params={params} /></Suspense>;
}
