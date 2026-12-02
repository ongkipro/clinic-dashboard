// Pengaturan › {group} (19 §2.17, PR-38): only the SET rows the acting role may change or
// draft. Each row: current value, default and its source, bounds, effective date, history,
// Ubah, Kembalikan ke default; drafts show "Menunggu persetujuan {peran}". Rows whose data
// is owned by another page link there.
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { PageTitle } from "../../../../components/templates/templates";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { groupOf } from "../../../../modules/settings/registry";
import type { Row } from "../../../../modules/settings/settings";
import { boundsText, formatValue, type Spec, type Value } from "../../../../modules/settings/spec";
import { triageHint } from "../../keluhan/labels";
import { loadGroup } from "../data";
import type { TaxProfile } from "../../../../modules/tax/tax";
import { SettingEditor, TaxProfileForm, WithdrawDraft } from "../editor";

export const metadata: Metadata = { title: "Pengaturan — Clinic Dashboard" };

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const when = (d: Date) => `${fmt.format(d)} WIB`;
// Where a default comes from, in plain words (spec / decision / research ids stay in the registry, never on screen).
const SOURCE = { research: "Dari riset praktik klinik", decision: "Ditetapkan sebagai bawaan aplikasi", tenant: "Diisi saat pendaftaran klinik" } as const;
const APPROVER = { owner: "Owner", facility_head: "Penanggung Jawab Klinik" } as const;

// Value rows shown although nothing reads them yet (audit F2-03). The editor stays (a value may be set ahead of the
// wiring) but the card and the editor say plainly that it has no effect yet. SET-4 (Master Layanan, E2-15), SET-38
// (Ringkasan Cabang, F1-07) and SET-47 (consent_state, 0147) are read now; SET-49 is hidden until its feature exists
// (registry `hidden`, DEC-138); SET-41 shows only `cicilan_maks` (read by the instalment writer, 0099) and holds
// `mundur` until back-dated invoices exist (registry `held`, DEC-145 (2)). SET-35 is read by the auth session gate (src/auth/idle.ts, HYG-AUDIT-3).
const NOT_ENFORCED: Record<string, string> = {};

// R4 pattern (visual review V5/R3/R4): the registry labels and notes are spec rows ("…; …", SET/CD/PR/UX codes,
// "default", "H-", "FO", "Mock"). The registry and its seed must stay equal (tests/settings) and it is lane X1's file,
// so the page shows plain-language titles, notes and bounds over it; the registry is untouched.
const TITLE: Record<string, string> = {
  "SET-1": "Profil klinik (nama tampil dan warna utama)",
  "SET-2": "Jam buka, hari libur dan tutup khusus",
  "SET-3": "Data cabang (zona waktu)",
  "SET-46": "Data izin klinik per cabang",
  "SET-4": "Durasi bawaan persiapan, tindakan dan jeda",
  "SET-5": "Harga khusus cabang",
  "SET-9": "DP minimum dan cicilan paket",
  "SET-12": "Batas diskon manual per peran",
  "SET-14": "Metode bayar dan tautan pembayaran",
  "SET-43": "Batas persetujuan (batal tagihan, selisih opname, pembelian, pemusnahan)",
  "SET-39": "Status PKP dan pembulatan pajak",
  "SET-16": "Booking online (jangkauan, batas waktu, DP pasien baru)",
  "SET-40": "Nomor antrean, panggilan suara dan layar TV",
  "SET-19": "Skenario pesan otomatis",
  "SET-20": "Batas waktu respons lead",
  "SET-21": "Batas kirim harian WhatsApp",
  "SET-22": "Rentang kunjungan kedua dan pasien tidak kembali",
  "SET-23": "Pengingat paket hampir berakhir",
  "SET-24": "Aturan dan nilai komisi",
  "SET-25": "Target BC dan periodenya",
  "SET-44": "Tanggal tutup komisi bulanan",
  "SET-26": "Stok minimum dan target",
  "SET-27": "Jadwal hitung stok dan peringatan kedaluwarsa",
  "SET-28": "Templat catatan per perawatan",
  "SET-32": "Templat dokumen dan ukuran kertas struk",
  "SET-33": "Format nomor rekam medis, tagihan dan pembelian",
  "SET-34": "Peran staf per cabang",
  "SET-35": "Kunci otomatis perangkat",
  "SET-45": "Teks dan tujuan persetujuan pasien",
  "SET-36": "Bagian situs dan tampilan harga",
  "SET-37": "Ringkasan harian dan penerimanya",
};
// The rule shown under a row, in place of a registry note that cites spec ids (null hides a note that only
// explained the spec to itself).
const NOTE: Record<string, string | null> = {
  "SET-1": "Logo diunggah di Situs Klinik.",
  "SET-12": "Persen dan rupiah dihitung, yang lebih kecil berlaku. Owner tanpa batas.",
  "SET-13": "Setiap selisih kas selalu perlu persetujuan manajer.",
  // 0090 kasir tenders: with the mock provider, QRIS / VA / payment links are simulated and never offered in production.
  "SET-14": "Biaya per metode (MDR) ditanggung klinik. Penyedia pembayaran online belum ada: QRIS dan tautan pembayaran hanya simulasi dan tidak tersedia di klinik yang sudah beroperasi. QRIS Manual (stiker QRIS statis, dicatat dengan nomor referensi) ikut pilihan QRIS di sini.",
  "SET-6": "Aturan pembebasan biaya konsultasi tetap.",
  "SET-10": null, // the per-service link below says it
  "SET-4": null, // "Durasi per layanan diatur di Master Layanan" — said by the link below
  // 0095 control_schedule: valid_until = control_date + hari.
  "SET-7": "\"Berlaku sampai\" dihitung dari tanggal kontrol yang dijadwalkan: kontrol gratis bisa dipakai sampai sekian hari setelah tanggal itu.",
  "SET-27": "Vial terbuka dan toksin selalu dihitung harian. Item bernilai tinggi ditandai di Master Item.",
  "SET-15": "Hanya melepas slot; sesi tidak pernah dipotong karena terlambat.",
  "SET-22": "Mengubahnya membuat versi baru definisi KPI Pasien kembali.",
  "SET-23": "Dihitung mundur dari tanggal berakhirnya masa berlaku paket, selama masih ada sesi yang belum dipakai.",
  "SET-25": "Target dihitung dari nilai penjualan per bulan dan rencana perawatan yang diambil seluruhnya. Yang bisa diubah hanya periodenya.",
  "SET-30": "Penanggung jawab klinik dan owner, dua orang berbeda.",
  "SET-31.layanan": null,
  "SET-35": "Perangkat staf lain terkunci bila tidak dipakai selama batas waktu ini. Layar resepsionis dan kasir selalu terkunci setelah 2 menit tidak dipakai. Tanda tangan rekam medis selalu memakai kode autentikator.",
  "SET-44": "Cara hitung komisi dan siklus bulanannya tetap; yang bisa diubah hanya tanggal tutup.",
  "SET-47": "Persetujuan harus diambil ulang bila tindakan, area atau jumlahnya berubah.",
};
const REF_TEXT: Record<string, { def?: string; bounds?: string | null }> = {
  "SET-2": { def: "Diisi saat pendaftaran klinik" },
  "SET-3": { def: "Mengikuti kota cabang (WIB, WITA atau WIT)", bounds: null },
  "SET-46": { def: "Diisi saat pendaftaran klinik", bounds: "Wajib lengkap sebelum layanan klinis berjalan" },
  "SET-5": { bounds: "Harga harus lebih dari Rp0; layanan gratis hanya lewat diskon atau pembebasan" },
  "SET-39": { def: "Bukan PKP sampai ada bukti; pembulatan ke rupiah", bounds: "Untuk menjadi PKP, lampirkan saran tertulis konsultan pajak. Tarif PPN mengikuti aturan pemerintah." },
  "SET-24": { def: "Belum ada aturan sampai owner mengisi", bounds: "Diatur per aturan" },
  "SET-26": { def: "Kosong sampai diisi", bounds: "0 atau lebih" },
  "SET-28": { def: "Templat bawaan, ditinjau penanggung jawab klinik", bounds: "Kolom wajib rekam medis tidak bisa dihapus" },
  "SET-30": { def: "Pembagian tugas bawaan sesuai aturan tenaga kesehatan", bounds: "Hanya boleh lebih sempit dari aturan; cek izin praktik tetap berlaku" },
  "SET-32": { def: "Templat bawaan KlinikMu; kertas struk 80 mm", bounds: "Kolom legal dan klinis wajib tidak bisa dihapus; kertas struk 58 mm atau 80 mm, atau A4" },
  "SET-33": { def: "Awalan, tahun atau bulan, dan nomor urut", bounds: "Nomor urut selalu bersambung dan tidak pernah dipakai ulang." },
  "SET-34": { def: "Diberikan lewat undangan", bounds: "Peran tingkat tinggi perlu persetujuan Owner; tidak ada yang bisa mengubah perannya sendiri" },
  "SET-45": { def: "Teks bawaan KlinikMu per tujuan", bounds: "Daftar tujuan persetujuan sudah ditetapkan. Masa simpan data mengikuti peraturan dan tidak bisa diubah." },
  "SET-36": { def: "Semua bagian aktif; harga tidak tampil", bounds: null },
};
// Plain bounds for a few fields whose generated text reads as a validation rule.
const BOUNDS: Record<string, string> = {
  "SET-23": "Boleh 1–3 pengingat, masing-masing 1–90 hari, urut dari yang terlama",
  // digest_opt_in (0131): the time is the primary branch's local time; penerima are the digest recipients.
  "SET-37": "Ringkasan harian: nonaktif, atau pukul 17.00–23.00 waktu cabang utama. Pilih 1–4 penerima ringkasan: Owner, Admin Pusat, Keuangan atau Manajer",
  "SET-19": "Setiap skenario: nonaktif atau 0–60 hari; ucapan ulang tahun aktif atau nonaktif; 1–5 pesan per pasien per hari",
  "SET-21": "10–90% dari batas harian nomor WhatsApp (ditetapkan Meta)",
  "SET-11": "Pilihan: hanya Owner, atau Owner dan Manajer",
};

// Plain-language lines shown under a value row, from its current value (visual findings: an example instead of codes).
function explain(key: string, v: Value, clinic: string): string | null {
  const o = (v ?? {}) as Record<string, Value>;
  // SET-1 "Nama tampil: Nama PT" read as if the clinic were literally named "Nama PT" (the empty-field label).
  if (key === "SET-1" && o.nama == null) return `Nama tampil mengikuti nama PT: ${clinic || "nama PT di data klinik"}.`;
  if (key === "SET-31" && typeof o.merah === "number" && typeof o.kuning === "number" && typeof o.hijau === "number") {
    const t = { merah: o.merah, kuning: o.kuning, hijau: o.hijau };
    return (["merah", "kuning", "hijau"] as const).map((k) => `${k[0].toUpperCase()}${k.slice(1)}: ${triageHint(k, t)}`).join(" ");
  }
  if (key === "SET-40" && typeof o.prefiks_loket === "string") {
    // queue_ticket numbers are prefix-NNN (0064_queue.sql); only the counter prefix is read today.
    return `Contoh nomor di loket: ${o.prefiks_loket}-008. Prefiks ruang belum dipakai: panggilan ke ruang tindakan belum memakai nomor sendiri.`;
  }
  if (key === "SET-16" && typeof o.horizon === "number" && typeof o.batas === "number") {
    return `Pasien bisa membuat janji online paling jauh ${o.horizon} hari ke depan, paling lambat ${o.batas} jam sebelum jadwal.`;
  }
  if (key === "SET-29") return "Berlaku setelah foto klinis aktif di Lembar Pemeriksaan.";
  // digest_opt_in: with ringkasan off nothing is sent, whoever is listed (the two lines read as unrelated).
  if (key === "SET-37" && o.ringkasan == null) return "Ringkasan harian nonaktif: tidak ada yang dikirim, termasuk ke penerima di atas.";
  return null;
}
// Cross-links from a value row to where it is used or related, shown only to roles that page admits
// (antrean/data.ts BOARD; otomasi/data.ts PAGE_ROLES; the Uang group's changers and drafters).
const LINKS: Record<string, { href: string; label: string; roles: readonly string[] }> = {
  "SET-40": { href: "/antrean", label: "Lihat layar antrean", roles: ["owner", "admin_pusat", "manager", "fo_cashier"] },
  "SET-18": { href: "/otomasi", label: "Lihat juga di Otomasi", roles: ["owner", "admin_pusat", "marketing", "facility_head", "manager", "central_cs"] },
  "SET-19": { href: "/otomasi", label: "Lihat juga di Otomasi", roles: ["owner", "admin_pusat", "marketing", "facility_head", "manager", "central_cs"] },
  "SET-16": { href: "/pengaturan/uang", label: "DP booking diaktifkan di Pengaturan Uang & Kasir", roles: ["owner", "admin_pusat"] },
  "SET-17": { href: "/pengaturan/uang", label: "DP booking diaktifkan di Pengaturan Uang & Kasir", roles: ["owner", "admin_pusat"] },
  "SET-10": { href: "/layanan", label: "Nilai DP per layanan diatur di Master Layanan", roles: ["owner", "admin_pusat"] },
  "SET-4": { href: "/layanan", label: "Durasi per layanan diatur di Master Layanan", roles: ["owner", "admin_pusat"] },
};

// A ref row with no page that changes it has no `href` in the registry and renders without a link (H-03 / B-08 / D-32: SET-28
// has no note-template page; F2-14: no page edits the SET-33 number formats); these notes say so in full.
// DEC-138 (2): SET-28 is platform-managed in Release 1 and SET-33 is fixed per module; both read as information only.
const READ_ONLY: Record<string, string> = { "SET-28": "Dikelola platform", "SET-33": "Hanya informasi" };
const NO_EDITOR_NOTE: Record<string, string> = {
  "SET-28": "Templat catatan disediakan dan diperbarui oleh KlinikMu. Klinik belum dapat mengubahnya.",
  "SET-33": "Format nomor ditetapkan per jenis dokumen dan tidak dapat diubah.",
  "SET-39": "Bukti saran tertulis konsultan pajak untuk menjadi PKP diunggah di Register Kepatuhan.",
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

// An object value reads as one line per field (label: value), others as one line.
function ValueLines({ spec, value, strong }: { spec: Spec; value: Value; strong?: boolean }) {
  if (spec.t === "obj" && value && typeof value === "object" && !Array.isArray(value)) {
    return (
      <ul className="m-0 grid list-none gap-0.5 p-0">
        {spec.f.map((f) => (
          <li key={f.k} className="[overflow-wrap:anywhere]">
            <span className="text-[var(--label-2)]">{f.l}: </span>
            <span className={strong ? "font-semibold" : undefined}>{formatValue(f.s, (value as Record<string, Value>)[f.k] ?? null)}</span>
          </li>
        ))}
      </ul>
    );
  }
  return <span className={strong ? "font-semibold" : undefined}>{formatValue(spec, value)}</span>;
}

function SettingCard({ row, branchId, group, ctx, live, clinic, tax }: { row: Row; branchId: string | null; group: string; ctx: RenderedContext; live?: string; clinic: string; tax: TaxProfile | null }) {
  const d = row.def;
  const id = d.key.replace(".", "-");
  const notEnforced = d.kind === "value" ? NOT_ENFORCED[d.key] : undefined;
  return (
    // data-setting keeps the SET key for tests and support without printing spec codes to the clinic (R4 pattern).
    <section aria-labelledby={`${id}-t`} data-setting={d.key} className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 content-start gap-1">
          <h2 id={`${id}-t`} className="m-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{TITLE[d.key] ?? d.label}</h2>
          <p className="m-0 text-xs text-muted-foreground">{d.scope === "branch" ? "Per cabang" : "Seluruh klinik"}</p>
        </div>
        {notEnforced && <StatusBadge tone="warning">Belum berlaku</StatusBadge>}
        {d.kind === "ref" && READ_ONLY[d.key] && <StatusBadge tone="neutral">{READ_ONLY[d.key]}</StatusBadge>}
      </header>
      {d.kind === "ref" ? (
        <>
          <dl className="m-0 grid min-w-0 gap-2 min-[700px]:grid-cols-2">
            {/* The live state from the owning page when this role may read it; else the default, labelled as such. */}
            {live ? <Fact label="Nilai sekarang"><span className="font-semibold">{live}</span></Fact> : <Fact label="Bawaan">{REF_TEXT[d.key]?.def ?? d.defaultText}</Fact>}
            {REF_TEXT[d.key]?.bounds !== null && <Fact label="Batas">{REF_TEXT[d.key]?.bounds ?? d.boundsText}</Fact>}
          </dl>
          {(d.key in NOTE ? NOTE[d.key] : d.note) && <p className="m-0 text-sm text-muted-foreground">{d.key in NOTE ? NOTE[d.key] : d.note}</p>}
          {NO_EDITOR_NOTE[d.key] && <p className="m-0 text-sm text-muted-foreground">{NO_EDITOR_NOTE[d.key]}</p>}
          {d.key === "SET-39" && tax?.can_change && <TaxProfileForm isPkp={tax.is_pkp} from={tax.pkp_effective_from} npwp={tax.npwp} ctx={ctx} />}
          {d.href ? (
            <Link href={d.href} className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)]">Buka {d.owner}</Link>
          ) : (
            !NO_EDITOR_NOTE[d.key] && <p className="m-0 text-sm text-[var(--label-2)]">{`Belum dapat diubah — ${d.owner}`}</p>
          )}
        </>
      ) : (
        <>
          <dl className="m-0 grid min-w-0 gap-2 min-[700px]:grid-cols-2">
            <Fact label={row.isDefault ? "Nilai sekarang · bawaan" : "Nilai sekarang"}>
              <ValueLines spec={d.spec} value={row.current} strong />
            </Fact>
            <Fact label="Batas">
              {BOUNDS[d.key] ?? (d.spec.t === "obj" ? (
                <ul className="m-0 grid list-none gap-0.5 p-0">
                  {d.spec.f.map((f) => <li key={f.k}><span className="text-[var(--label-2)]">{f.l}: </span>{boundsText(f.s)}</li>)}
                </ul>
              ) : boundsText(d.spec))}
            </Fact>
            {!row.isDefault && (
              <Fact label="Nilai bawaan">
                <ValueLines spec={d.spec} value={d.default} />
              </Fact>
            )}
            <Fact label="Asal nilai bawaan">{SOURCE[d.source.kind]}</Fact>
            <Fact label="Berlaku sejak">{row.inForce ? when(row.inForce.effectiveFrom) : "Belum pernah diubah"}</Fact>
          </dl>
          {(d.key in NOTE ? NOTE[d.key] : d.note) && <p className="m-0 text-sm text-muted-foreground">{d.key in NOTE ? NOTE[d.key] : d.note}</p>}
          {explain(d.key, row.current, clinic) && <p className="m-0 text-sm text-muted-foreground">{explain(d.key, row.current, clinic)}</p>}
          {notEnforced && <p className="m-0 text-sm text-[var(--warning)]">{notEnforced}</p>}
          {LINKS[d.key]?.roles.includes(row.role) && (
            <Link href={LINKS[d.key].href} className="inline-flex min-h-[var(--target)] items-center self-start text-sm font-semibold text-[var(--tint)]">{LINKS[d.key].label}</Link>
          )}
          {row.scheduled && (
            <p className="m-0"><StatusBadge tone="neutral">Terjadwal</StatusBadge> {formatValue(d.spec, row.scheduled.value)} mulai {when(row.scheduled.effectiveFrom)}</p>
          )}
          {row.draft ? (
            <div className="grid gap-2">
              <p className="m-0">
                <StatusBadge tone="warning">{`Menunggu persetujuan ${APPROVER[(d.drafts.find((x) => x.by === row.draft!.changedAs)?.approver ?? "owner")]}`}</StatusBadge>{" "}
                {formatValue(d.spec, row.draft.value)} · diusulkan {row.draft.changedName}, berlaku {row.draft.effectiveFrom > new Date() ? `mulai ${when(row.draft.effectiveFrom)}` : "saat disetujui"}
              </p>
              {row.access.mode === "draft" && row.draft.approvalId && <WithdrawDraft approvalId={row.draft.approvalId} group={group} ctx={ctx} />}
              {d.drafts.some((x) => x.approver === row.role) && row.draft.approvalId && (
                <Link href={`/persetujuan/${row.draft.approvalId}`} className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)]">Buka di Persetujuan</Link>
              )}
            </div>
          ) : (
            <SettingEditor
              key={row.history[0]?.id ?? "default"}
              settingKey={d.key}
              label={d.label}
              spec={d.spec}
              value={row.current}
              branchId={d.scope === "branch" ? branchId : null}
              draftMode={row.access.mode === "draft" ? APPROVER[row.access.approver] : null}
              isDefault={row.isDefault}
              ctx={ctx}
              notice={notEnforced ? "Nilai ini disimpan, tetapi belum berlaku sampai fitur terkait aktif." : null}
            />
          )}
          {row.history.length > 0 && (
            <details className="min-w-0">
              <summary className="inline-flex min-h-[var(--target)] cursor-pointer items-center font-semibold text-[var(--tint)]">Riwayat ({row.history.length})</summary>
              <ol className="m-0 mt-1 grid list-none gap-0 p-0">
                {row.history.map((v) => (
                  <li key={v.id} className="grid gap-0.5 border-b border-[var(--separator)] py-2 last:border-b-0 [border-bottom-width:0.5px]">
                    <span className="[overflow-wrap:anywhere]">
                      {v.previous !== undefined && <span className="text-[var(--label-2)]">{formatValue(d.spec, v.previous)} → </span>}
                      <span className="font-semibold">{formatValue(d.spec, v.value)}</span>
                      {v.restoredDefault && " · kembali ke bawaan"}
                      {v.state !== "active" && ` · ${{ draft: "usulan", rejected: "ditolak", cancelled: "ditarik", superseded: "digantikan sebelum berlaku" }[v.state]}`}
                    </span>
                    <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                      {v.state === "active" ? `berlaku ${when(v.effectiveFrom)}` : `diajukan ${when(v.createdAt)}`} · {v.changedName} sebagai {ROLE_LABEL[v.changedAs] ?? v.changedAs} · {v.reason}
                      {v.decidedAt && v.state !== "superseded" && v.approvalId ? ` · diputuskan ${when(v.decidedAt)}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
    </section>
  );
}

async function Body({ params, searchParams }: { params: Promise<{ grup: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { grup } = await params;
  const q = await searchParams;
  const p = await loadGroup(grup, typeof q.cabang === "string" ? q.cabang : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "not-found") notFound();
  // H-04: the refused group keeps its title above the permission state (the slug is known: an unknown one is not found above).
  if (p.kind === "forbidden") return <><PageTitle title={`Pengaturan ${groupOf(grup)?.label ?? ""}`.trim()} /><PermissionState object="pengaturan ini" /></>;
  // The branch picker matters only for value rows kept per branch; ref rows link elsewhere and tenant rows ignore it
  // (/pengaturan/klinik has only per-branch ref rows: the tabs changed nothing there).
  const branchValueRows = p.rows.filter((r) => r.def.scope === "branch" && r.def.kind === "value");
  return (
    <>
      {/* "Pengaturan …" so the title does not repeat a work page's name (Pajak, Laporan, Privasi, Situs Klinik). */}
      <PageTitle title={`Pengaturan ${p.group.label}`} />
      {branchValueRows.length > 0 && (
        p.tenantWide ? (
          <div className="grid min-w-0 gap-2">
            <LinkTabs
              as="nav"
              label="Nilai cabang"
              ariaCurrent="true"
              items={[{ id: "", name: "Semua cabang" }, ...p.branches].map((b) => ({
                label: b.name,
                href: b.id ? `/pengaturan/${p.group.slug}?cabang=${b.id}` : `/pengaturan/${p.group.slug}`,
                active: (p.branch?.id ?? "") === b.id,
              }))}
            />
            <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {`Pilihan cabang hanya berlaku untuk: ${branchValueRows.map((r) => TITLE[r.def.key] ?? r.def.label).join("; ")}.`}
              {!p.branch && " Nilai untuk semua cabang dipakai cabang yang belum punya nilai sendiri."}
            </p>
          </div>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">Pengaturan per cabang untuk {p.branch?.name ?? "cabang aktif"}.</p>
        )
      )}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {p.rows.map((r) => <SettingCard key={r.def.key} row={r} branchId={p.branch?.id ?? null} group={p.group.slug} ctx={p.ctx} live={p.live[r.def.key]} clinic={p.clinic} tax={p.tax} />)}
      </div>
    </>
  );
}

export default function PengaturanGroupPage(props: { params: Promise<{ grup: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body {...props} />
      </Suspense>
    </main>
  );
}
