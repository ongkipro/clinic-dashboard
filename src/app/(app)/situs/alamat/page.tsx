// Situs Klinik › Alamat Situs (UX-50, DOM-1 to DOM-7): the address patients use now with its QR code, the name of the subdomain before the first
// publication, and the clinic's own domain step by step. Owner and Admin Pusat act, Marketing reads.
import { cn } from "cn";
import { ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormGuide, FormSection } from "../../../../components/templates/form-page";
import { buttonVariants } from "../../../../components/ui/button";
import { CopyText } from "../../../../components/ui/copy-text";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { DomainRow } from "../../../../modules/public-site/domains/db";
import { type DnsRecord, PROVIDERS, reasonText, records, STATE } from "../../../../modules/public-site/domains/rules";
import { when } from "../dokter/labels";
import { SitusFrame, TITLE } from "../frame";
import { offline } from "../labels";
import { type AddressPage, loadAddress } from "./data";
import { AddDomainForm, BackToSub, CheckNow, MakeMain, RemoveDomain, SaveQr, SlugForm } from "./forms";

export const metadata: Metadata = { title: "Alamat Situs" };
const bare = (url: string) => url.replace(/^https?:\/\//, "");

async function Body() {
  const r = await loadAddress();
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <PermissionState title={TITLE} object="Alamat Situs" roles={["marketing", "admin_pusat", "owner"]} role={r.role} />;
  const { p } = r;
  return (
    <SitusFrame d={p.d} part="alamat" side={<Guide p={p} />}>
      {p.domains.some((x) => x.rows.some((r) => r.state !== "active")) && <WorklistRefresh every={60_000} />}
      <Now p={p} />
      {!p.publishedOnce && p.slug && <SlugForm ctx={p.d.ctx} slug={p.slug} base={p.base} />}
      {p.domains.map((x) => <Domain key={x.domain} p={p} domain={x.domain} rows={x.rows} />)}
      <Own p={p} />
      {p.past.length > 0 && <Past rows={p.past} target={p.target} />}
    </SitusFrame>
  );
}

function Now({ p }: { p: AddressPage }) {
  const { address, view } = p.d;
  if (!address || !p.sub) return <FormSection title="Alamat situs sekarang" description="Simpan dulu identitas situs. Nama alamatnya diusulkan dari nama klinik dan bisa Anda ganti.">{null}</FormSection>;
  const live = view.site?.state === "published" && !offline(view);
  const own = address !== p.sub;
  return (
    <FormSection title="Alamat situs sekarang" stacked
      description={live ? "Alamat ini yang dipakai di pesan, kode QR, dan cetakan." : offline(view) ? "Pasien belum bisa membuka alamat ini. Penyebabnya ada di Penerbitan." : "Alamat ini sudah disiapkan. Pasien bisa membukanya setelah situs terbit."}>
      <div data-address className="@container min-w-0 [grid-column:1/-1]">
        <div className={cn("grid min-w-0 grid-cols-1 items-center gap-x-6 gap-y-4", p.qr && "@lg:grid-cols-[minmax(0,1fr)_auto]")}>
          <div className="grid min-w-0 gap-3">
            <div className="grid min-w-0 gap-1">
              <p className="m-0 text-xl font-semibold text-foreground [overflow-wrap:anywhere]">{bare(address)}</p>
              {own && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{bare(p.sub)} tetap berlaku dan mengantar ke alamat ini.</p>}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <CopyText text={address} name="Alamat situs" label="Salin Alamat" size="sm" />
              {live && <a href={address} target="_blank" rel="noopener" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}><ExternalLink aria-hidden="true" />Buka Situs</a>}
              {p.qr && <SaveQr size={p.qr.size} path={p.qr.path} name={bare(address).replace(/[^a-z0-9.-]/g, "-")} />}
            </div>
            {own && p.manages && <div className="min-w-0"><BackToSub ctx={p.d.ctx} sub={bare(p.sub)} /></div>}
          </div>
          {p.qr && (
            <svg role="img" aria-label={`Kode QR ${bare(address)}`} viewBox={`0 0 ${p.qr.size} ${p.qr.size}`} shapeRendering="crispEdges" className="size-36 max-w-full shrink-0 rounded-lg border border-border bg-white">
              <path d={p.qr.path} fill="#000" />
            </svg>
          )}
        </div>
      </div>
    </FormSection>
  );
}

// The database names the first thing that is missing, so a later reason means that the earlier steps were seen.
const past = (r: DomainRow, ...later: string[]) => r.state === "active" || later.includes(r.reason ?? "");
const POINTS_HERE = ["caa", "certificate", "turnstile", "probe_failed"];
// What is done and what is next, in the order it happens. Only what the system has really seen counts as done.
function stepsOf(rows: DomainRow[]): { label: string; done: boolean }[] {
  const all = (f: (r: DomainRow) => boolean) => rows.every(f);
  return [
    { label: "Bukti kepemilikan (data TXT)", done: all((r) => r.proven) },
    { label: "Arah domain (data CNAME)", done: all((r) => past(r, ...POINTS_HERE)) },
    { label: "Sertifikat dan pemasangan", done: all((r) => past(r, "probe_failed")) },
    { label: "Uji buka halaman klinik", done: all((r) => r.state === "active") },
  ];
}

function Records({ rows, seen = [] }: { rows: DnsRecord[]; seen?: string[] }) {
  return (
    <ol aria-label="Data DNS" className="@container m-0 grid min-w-0 list-none gap-3 p-0">
      {rows.map((r, i) => (
        <li key={r.type + r.fullName} data-dns={r.type} className="grid min-w-0 gap-2.5 rounded-lg border border-border p-3.5 @lg:p-4">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p className="m-0 text-sm font-semibold">{i + 1}. {seen.includes(r.fullName) ? "Data" : "Tambah data"} {r.type}</p>
            {seen.includes(r.fullName) && <StatusBadge tone="success">Sudah terpasang</StatusBadge>}
          </div>
          <dl className="m-0 grid min-w-0 grid-cols-1 gap-3 text-sm @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @lg:gap-x-4">
            {([["Nama", r.name, `Nama data ${r.type} ${i + 1}`], ["Isi", r.value, `Isi data ${r.type} ${i + 1}`]] as const).map(([k, v, name], j) => (
              <div key={k} className={cn("flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2", j === 1 && "@lg:border-l @lg:border-border @lg:pl-4")}>
                <div className="grid min-w-0 flex-[1_1_6rem] gap-0.5"><dt className="text-muted-foreground">{k}</dt><dd className="m-0 font-mono text-[0.8125rem] text-foreground [overflow-wrap:anywhere]">{v}</dd>{j === 0 && r.name !== r.fullName && <dd className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">Lengkapnya {r.fullName}</dd>}</div>
                <CopyText text={v} name={name} label="Salin" size="sm" />
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ol>
  );
}

function Domain({ p, domain, rows }: { p: AddressPage; domain: string; rows: DomainRow[] }) {
  // The worst state speaks for the domain: a bare name and its www are one matter for the clinic.
  const lead = (["failed", "waiting", "checking", "active"] as const).map((s) => rows.find((r) => r.state === s)).find(Boolean)!;
  const first = rows[0], main = rows.some((r) => r.main), active = lead.state === "active";
  const broken = lead.state === "failed" && lead.was_active;
  const dns = records(domain, rows.map((r) => r.name), first.proof, p.target);
  const steps = stepsOf(rows);
  const next = steps.findIndex((x) => !x.done);
  const said = active ? (main ? "Situs klinik memakai alamat ini." : "Terpasang dan mengantar ke alamat utama.")
    : broken ? `Situs kembali ke ${bare(p.sub ?? "")} sejak ${when(lead.since)}. Begitu domain bisa dibuka lagi, alamatnya pulih sendiri.`
    : lead.reason ? reasonText(lead.reason, p.target) : "Sedang diperiksa.";
  return (
    <FormSection id={domain} title={rows.length === 1 ? first.name : domain} stacked description={said}
      action={<div className="flex flex-wrap gap-2">{main && <StatusBadge tone="success">Alamat utama</StatusBadge>}<StatusBadge tone={STATE[lead.state].tone}>{STATE[lead.state].label}</StatusBadge></div>}
      foot={p.manages && (
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          {!active && <CheckNow ctx={p.d.ctx} id={first.id} />}
          {!main && !first.wanted && <MakeMain ctx={p.d.ctx} id={first.id} name={first.name} ready={active} />}
          <RemoveDomain ctx={p.d.ctx} id={first.id} domain={domain} sub={bare(p.sub ?? "")} />
        </div>
      )}>
      <div className="@container grid min-w-0 gap-5 [grid-column:1/-1]">
        {broken && lead.reason && <p className="m-0 text-sm text-foreground">{reasonText(lead.reason, p.target)}</p>}
        {!active && (
          <>
            <ol aria-label="Kemajuan" className="m-0 grid min-w-0 list-none grid-cols-1 gap-2 rounded-lg border border-border bg-muted/35 p-3 text-sm @sm:grid-cols-2 @lg:grid-cols-4 @lg:gap-3">
              {steps.map((x, i) => {
                const current = i === next;
                return (
                  <li key={x.label} aria-current={current ? "step" : undefined} className={cn("flex min-w-0 items-start gap-2", x.done ? "text-foreground" : current ? "font-medium text-foreground" : "text-muted-foreground")}>
                    <span aria-hidden="true" className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-[0.6875rem] font-semibold", x.done ? "border-success bg-success-soft text-success" : current ? "border-primary bg-card text-primary" : "border-border bg-card text-muted-foreground")}>
                      {x.done ? "✓" : i + 1}
                    </span>
                    <span className="min-w-0 leading-snug [overflow-wrap:anywhere]">{x.label}<span className="sr-only">{x.done ? ", selesai" : current ? ", langkah sekarang" : ", belum"}</span></span>
                  </li>
                );
              })}
            </ol>
            <div className="grid min-w-0 gap-2">
              <h3 className="m-0 text-sm font-semibold">Pasang data ini di pengaturan DNS domain</h3>
              <p className="m-0 max-w-[65ch] text-sm text-muted-foreground">Tambahkan berurutan. Jangan mengubah data lain, terutama MX, karena itu untuk email.</p>
              <p className="m-0 max-w-[65ch] text-sm text-muted-foreground">
                Nama {dns.filter((x) => x.type === "CNAME").map((x) => x.name).join(" atau ")} sudah punya data A, AAAA, atau CNAME? Ganti dengan yang di sini, karena satu nama hanya bisa menuju satu tempat. Situs lama di alamat itu tidak tampil lagi.
              </p>
            </div>
            <Records rows={dns} seen={[...(first.proven ? [dns[0].fullName] : []), ...(broken ? [] : rows.filter((r) => past(r, ...POINTS_HERE)).map((r) => r.name))]} />
            <div className="grid min-w-0 gap-1.5">
              <h3 className="m-0 text-sm font-semibold">Di mana menemukan pengaturan DNS?</h3>
              <div className="grid min-w-0 grid-cols-1 items-start gap-x-6 gap-y-1 @md:grid-cols-2">
                {PROVIDERS.map((v) => (
                  <Disclosure key={v.key} summary={v.name}>
                    <ol className="m-0 grid min-w-0 gap-1.5 pb-2 pl-9 text-sm">{v.steps.map((x) => <li key={x}>{x}</li>)}</ol>
                  </Disclosure>
                ))}
              </div>
            </div>
            {rows.length === 1 && first.name.startsWith("www.") && (
              <p className="m-0 max-w-[65ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">Supaya {domain} tanpa www juga sampai ke situs, nyalakan pengalihan domain (redirect) ke https://{first.name} di tempat domain dibeli.</p>
            )}
            {rows.some((r) => r.wanted) && !broken && <p className="m-0 text-sm text-muted-foreground">Setelah siap, alamat ini langsung menjadi alamat utama.</p>}
            {lead.deadline && <p className="m-0 text-sm text-muted-foreground">Berlaku sampai {when(lead.deadline)}. Bila belum selesai, {lead.state === "checking" ? "pemasangan berhenti dan bisa diperiksa lagi" : "domain dilepas dan bisa ditambahkan lagi"}.</p>}
          </>
        )}
        {active && <Disclosure summary="Lihat data DNS yang harus tetap terpasang"><div className="pt-2"><Records rows={dns} seen={dns.map((x) => x.fullName)} /></div></Disclosure>}
      </div>
    </FormSection>
  );
}

function Own({ p }: { p: AddressPage }) {
  if (!p.manages) return p.domains.length === 0 ? <FormSection title="Domain sendiri" description="Klinik belum memakai domain sendiri. Owner dan Admin Pusat bisa memasangnya di halaman ini.">{null}</FormSection> : null;
  if (p.domains.length >= 2) return null;
  if (p.mode === "off") return <FormSection title="Pakai domain sendiri" description="Pemasangan domain sendiri belum dibuka. Hubungi KlinikMu bila klinik ingin memakainya.">{null}</FormSection>;
  if (!p.publishedOnce) return <FormSection title="Pakai domain sendiri" description="Bisa dipasang setelah situs klinik pertama kali terbit.">{null}</FormSection>;
  if (p.domains.length === 0) return <AddDomainForm ctx={p.d.ctx} second={false} />;
  return <Disclosure summary="Tambah domain kedua"><div className="pt-2"><AddDomainForm ctx={p.d.ctx} second /></div></Disclosure>;
}

function Past({ rows, target }: { rows: DomainRow[]; target: string }) {
  return (
    <FormSection title="Pernah dipakai" stacked description={`Untuk domain yang tidak dipakai lagi, hapus juga data TXT _klinikmu dan data CNAME yang menuju ${target} di pengaturan DNS.`}>
      <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm [grid-column:1/-1]">
        {rows.map((r) => (
          <li key={r.id} className="grid min-w-0 gap-0.5 py-3 first:pt-0 last:pb-0">
            <span className="font-medium [overflow-wrap:anywhere]">{r.name}</span>
            <span className="text-muted-foreground">Dilepas {when(r.removed_at!)}. {r.reason ? reasonText(r.reason, target) : ""}</span>
          </li>
        ))}
      </ul>
    </FormSection>
  );
}

function Guide({ p }: { p: AddressPage }) {
  return (
    <FormGuide title="Yang perlu diketahui" items={[
      "Alamat dari KlinikMu selalu berlaku, juga saat klinik memakai domain sendiri.",
      "Bila domain klinik bermasalah, situs otomatis kembali ke alamat KlinikMu. Owner dan Admin Pusat diberi tahu.",
      "Kode QR dengan alamat KlinikMu tetap mengantar pasien ke alamat utama.",
      ...(p.manages ? ["Domain dan perpanjangannya tetap diurus klinik di tempat domain dibeli.", "Perubahan DNS biasanya terbaca dalam satu jam, kadang sampai 24 jam."] : []),
    ]} />
  );
}

export default function AlamatSitusPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body /></Suspense>
    </main>
  );
}
