// Konsol Vendor › Dokumen Klinik (UX-54 vendor scope, 19 §3; T-129 + HYG-024).
// Platform owner only; reads versioned plain-text vendor_legal_templates. Each version's text is shown on request (React text, escaped);
// the editor starts from the active version of the chosen kind, or from the built-in text the public site uses until one is saved.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { SectionCard } from "../../../components/dashboard/section-card";
import { buttonVariants } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge } from "../../../components/ui/status-badge";
import { listLegalTemplates } from "../../../modules/vendor/console/console";
import { DEFAULT_LEGAL_TEMPLATES, KEEP_ON_REQUEST, type TemplateVars } from "../../../modules/public-site/legal-templates";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, tenantParam, whenWib } from "../_lib/shell";
import { DownloadText, TemplateSaveForm } from "./actions";
import { DOC_TEXT } from "./preview";

export const metadata: Metadata = { title: "Dokumen Klinik" };

const HREF = "/vendor/templat";
const TITLE = "Dokumen Klinik";
const LEAD = "Kebijakan privasi, syarat, dan aturan pembatalan di situs semua klinik, dan naskah perjanjian untuk ditandatangani klinik.";

const PAGE = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4";

const KIND_LABEL: Record<string, string> = {
  "kebijakan-privasi": "Kebijakan Privasi",
  "syarat-ketentuan": "Syarat & Ketentuan",
  "kebijakan-pembatalan": "Kebijakan Pembatalan",
  "perjanjian-pengolahan-data": "Perjanjian Pengolahan Data",
};

// Made-up data for the preview; the time a contact is kept reads as at a clinic without a clearing rule of its own.
const SAMPLE: Required<TemplateVars> = {
  "klinik.nama": "Klinik Contoh",
  "klinik.alamat": "Jl. Contoh No. 1, Jakarta",
  "klinik.kontak": "0800-0000-0000",
  "klinik.email": "halo@klinik.example",
  "klinik.masa_kontak": KEEP_ON_REQUEST,
  "vendor.nama": "KlinikMu",
};

export default async function TemplatPage({ searchParams }: { searchParams: Promise<{ tenant?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  const denied = () => shell(<PermissionState title={TITLE} href={HREF} art={<PintuKhususScene />} />);
  if (!mayOpen(gate.user.roles, HREF)) return denied();
  if (tenantParam((await searchParams).tenant).kind === "invalid") notFound();

  let res;
  try {
    res = await listLegalTemplates(await vendorPool(), gate.caller);
  } catch (e) {
    console.error("vendor/templat: read failed", (e as { code?: string }).code ?? "unknown");
    res = { ok: false as const, code: "ERR_INTERNAL", reason: "read_error" };
  }
  const head = (
    <PageHead href={HREF} title={TITLE} lead={LEAD} />
  );
  if (!res.ok) {
    if (res.reason === "role_not_held") return denied();
    return shell(
      <div className={PAGE}>
        {head}
        <Notice tone="danger" data-state="error" action={<Link prefetch={false} href={HREF} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Coba Lagi</Link>}>Dokumen klinik belum bisa dimuat.</Notice>
      </div>,
    );
  }

  const rows = res.data.rows;
  // The text the editor starts from per kind: the active version, else the built-in default the public site uses; the agreement has none.
  const current = Object.fromEntries(
    Object.keys(KIND_LABEL).map((k) => {
      const active = rows.find((r) => r.kind === k && r.isActive);
      return [k, active ? { version: active.version, body: active.body } : { version: null, body: (DEFAULT_LEGAL_TEMPLATES as Record<string, string>)[k] ?? "" }];
    }),
  ) as Record<string, { version: number | null; body: string }>;

  return shell(
    <div className={PAGE}>
      {head}
      {/* A long text to write keeps the whole page until there is room for the versions beside it. */}
      <div className={`${PAGE} items-start @t5/page:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)]`}>
        <TemplateSaveForm current={current} sample={SAMPLE} />
        <SectionCard id="versi" title="Riwayat versi">
          {rows.length === 0 ? (
            <ListEmpty title="Belum ada versi tersimpan.">Semua situs klinik sekarang memakai teks bawaan.</ListEmpty>
          ) : (
            <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0" aria-label="Riwayat versi dokumen">
              {rows.map((r) => (
                <li key={r.id} className="grid min-w-0 justify-items-start gap-1.5 py-3 first:pt-0 last:pb-0" data-kind={r.kind} data-version={r.version}>
                  <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`${KIND_LABEL[r.kind] ?? r.kind} · v${r.version}`}</p>
                    <StatusBadge tone={r.isActive ? "success" : "neutral"}>{r.isActive ? "Aktif" : "Arsip"}</StatusBadge>
                  </div>
                  <p className={FIELD_HINT}>Disimpan {whenWib(r.updatedAt)}</p>
                  {r.kind === "perjanjian-pengolahan-data" && r.isActive && (
                    <p className={FIELD_HINT}>{r.offered ? "Klinik sudah bisa mengunduhnya di Kepatuhan." : "Belum bisa diunduh klinik: bukti di Profil Perusahaan belum disetujui untuk naskah ini."}</p>
                  )}
                  {r.kind === "perjanjian-pengolahan-data" && <DownloadText name={`perjanjian-pengolahan-data-v${r.version}.txt`} body={r.body} />}
                  <Disclosure summary="Lihat isi" className="w-full">
                    <pre className={`${DOC_TEXT} mt-2 max-h-80`}>{r.body}</pre>
                    <p className={`${FIELD_HINT} mt-2`}>Detail teknis: sidik digital (SHA-256) {r.sha256}</p>
                  </Disclosure>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </div>,
  );
}
