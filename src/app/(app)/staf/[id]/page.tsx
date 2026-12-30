// Staff detail (UX-3): roles and branches, membership dates, sessions (staff admins),
// and the access actions; the requester never acts on their own access.
import { cn } from "cn";
import { FileText, Globe, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { DetailPage } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { formatPhone } from "../../../../lib/phone";
import { type Credential, completeSet, credentialStatus, statusBadge } from "../../../../modules/org/licences/licences";
import { certificateBranches, loadStaffDetail, permitBranches, STAFF_READERS } from "../../../../modules/org/staff/page-data";
import { AssignRoleSheet, NameForm, PhoneForm, RemoveRole, ReturnSheet, RevokeSession, WhatsAppLink } from "../forms";
import { EndMembership, WithdrawEnd } from "../leaving-forms";
import { leavingLines } from "../left-labels";
import { assignChoices, bracketRole, returnChoices, roleConflict } from "../roles";
import { AddPermitFile, DecideCredential, EndCredential } from "../kredensial-forms";
import { DECIDE_BLOCKED, KIND_LABEL, PROFESSION_LABEL } from "../kredensial-labels";
import { RecoverySection } from "../pulihkan-section";
import { EmploymentSection } from "../status-kerja-section";
import { PhotoForm } from "../../_foto/photo-form";
import { HashTab } from "./hash-tab";

export const metadata: Metadata = { title: "Detail Staf" };
type SP = { bagian?: string | string[] };

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

const dateFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
const wibDay = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
const day = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));
const STATE: Record<Credential["state"], { tone: "success" | "warning" | "danger" | "neutral" | "blocked"; label: string }> = {
  pending: { tone: "warning", label: "Menunggu verifikasi" },
  verified: { tone: "success", label: "Terverifikasi" },
  rejected: { tone: "neutral", label: "Ditolak" },
  suspended: { tone: "blocked", label: "Ditangguhkan" },
  revoked: { tone: "danger", label: "Dicabut" },
};

const wibIso = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
type SectionOf = React.ComponentProps<typeof DetailPage>["sections"][number];

const SHOWN = 3; // sessions before "Tampilkan … lainnya", so a long list never pushes the recovery card out of view
const SESSIONS = "m-0 grid list-none divide-y divide-border p-0";

function device(ua: string | null): string {
  if (!ua) return "Perangkat tidak dikenal";
  if (/iPad|Tablet/i.test(ua)) return "Tablet";
  if (/iPhone|Android.+Mobile/i.test(ua)) return "Ponsel";
  return "Komputer";
}

// Four parts (AU-people-settings-27). A record that has ended opens on the last one: what is left, and Terima Kembali.
type Tab = "peran" | "izin" | "akses" | "berhenti";
const TABS: readonly (readonly [Tab, string])[] = [["peran", "Peran"], ["izin", "Izin"], ["akses", "Akses"], ["berhenti", "Berhenti"]];
const TAB_OF: Record<string, Tab> = {
  peran: "peran", nama: "peran", kontak: "peran", foto: "peran", dulu: "peran", situs: "peran", "status-kerja": "peran", kredensial: "izin", sesi: "akses", pemulihan: "akses",
  kembali: "berhenti", keanggotaan: "berhenti", "belum-ditandatangani": "berhenti", pekerjaan: "berhenti",
};

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const { bagian } = await searchParams;
  const d = await loadStaffDetail(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Detail Staf" object="data staf" roles={STAFF_READERS as Role[]} />;
  if (d.kind === "not-found") notFound();
  const branchName = new Map(d.branches.map((b) => [b.id, b.name]));
  const manage = d.canManage && !d.self;
  const both = d.staff.active ? roleConflict(d.staff.roles) : undefined; // held from before the rule (ACCESS-01)
  const live = d.credentials.filter((c) => !c.superseded && c.state !== "rejected");
  const status = credentialStatus(d.credentials, d.today);
  const badge = statusBadge(status);
  // The branches this viewer looks after where the permits do not cover the staff member's clinical work yet.
  const lacking = permitBranches(d.staff, d.branches.map((b) => b.id)).filter((b) => !completeSet(d.credentials, d.today, [b], certificateBranches(d.staff))).map((b) => branchName.get(b) ?? "cabang lain");
  const kredensial = d.clinical
    ? [{
        id: "kredensial",
        label: "Kredensial",
        content: (
          <div className="grid gap-4">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <p className="m-0 min-w-0 flex-[1_1_14rem] text-sm text-muted-foreground">STR berlaku di semua cabang; SIP, SIPP dan SIPA untuk satu cabang. Terapis tanpa STR memakai sertifikat untuk facial dan perawatan tubuh.</p>
              {d.canRecord && (
                <Link href={`/staf/${d.staff.staffId}/kredensial/baru`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}><Plus aria-hidden="true" />Tambah Kredensial</Link>
              )}
            </div>
            {/* Review r1 P1-3: the notice follows a complete set (STR + permit of one profession, verified, in force). */}
            {d.staff.active && lacking.length > 0 && (
              <BlockedState reason={`Izin belum lengkap untuk ${lacking.join(" dan ")}`} unblock="Tindakan klinis di sebuah cabang butuh STR dan izin praktik di cabang itu (SIP, SIPP, atau SIPA) yang terverifikasi dan masih berlaku. Terapis cukup dengan sertifikat untuk facial dan perawatan tubuh" />
            )}
            {d.credentials.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">Belum ada izin atau sertifikat yang dicatat.</p>
            ) : (
              <ul className="m-0 grid list-none divide-y divide-border p-0">
                {d.credentials.map((c) => {
                  const st = STATE[c.state];
                  const dec = d.decidable[c.id];
                  return (
                    <li key={c.id} className="grid min-w-0 gap-2 py-4 first:pt-0 last:pb-0">
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                          {KIND_LABEL[c.kind]} · {c.number}
                          {c.branchId && <span className="font-normal text-muted-foreground"> · {branchName.get(c.branchId) ?? "cabang lain"}</span>}
                        </span>
                        <StatusBadge tone={st.tone}>{c.superseded ? "Diganti" : st.label}</StatusBadge>
                      </div>
                      <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        {PROFESSION_LABEL[c.profession]} · {c.issuer} · berlaku {day(c.validFrom)} – {c.expiresOn ? day(c.expiresOn) : "seumur hidup"}
                        {c.scope ? ` · ${c.scope}` : ""}
                      </span>
                      {c.decisionReason && <span className="text-sm text-muted-foreground">Alasan ditolak: {c.decisionReason}</span>}
                      {c.endReason && <span className="text-sm text-muted-foreground">Alasan: {c.endReason}</span>}
                      {d.files[c.id] ? (
                        <a href={`/staf/berkas/${c.id}`} className="inline-flex min-h-[var(--target)] items-center gap-1.5 justify-self-start text-sm font-medium text-primary no-underline [overflow-wrap:anywhere] hover:underline"><FileText aria-hidden="true" className="size-4 shrink-0" />Buka berkas izin<span className="sr-only"> {KIND_LABEL[c.kind]} {c.number}</span></a>
                      ) : c.state === "pending" && !c.replaced && (d.canRecord
                        ? <AddPermitFile id={c.id} staffId={d.staff.staffId} name={`${KIND_LABEL[c.kind]} ${c.number}`} ctx={d.ctx} />
                        : <p className="m-0 text-sm text-muted-foreground">{`Berkas belum ditambahkan.${c.evidenceNote ? "" : " Minta Owner atau Admin Pusat menambahkannya, atau cocokkan dengan surat aslinya."}`}</p>)}
                      {c.evidenceNote && c.state === "pending" && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">Letak dokumen: {c.evidenceNote}</span>}
                      {c.state === "pending" && dec && (dec.ok
                        ? <DecideCredential key={`${c.id}:${c.state}`} id={c.id} staffId={d.staff.staffId} ctx={d.ctx} />
                        : dec.why && DECIDE_BLOCKED[dec.why] && <p className="m-0 text-sm text-muted-foreground">{DECIDE_BLOCKED[dec.why]}</p>)}
                      {/* N07: nobody else can check the facility head's permit, so the only Owner may, with a file and a note. */}
                      {c.state === "pending" && dec?.why === "alone" && (
                        <div className="grid min-w-0 justify-items-start gap-2">
                          <p className="m-0 text-sm text-muted-foreground">Tidak ada orang lain yang bisa memeriksa izin ini. Owner boleh memeriksanya sendiri dengan berkas dan catatan.</p>
                          <Link href={`/staf/${d.staff.staffId}/kredensial/${c.id}/periksa`} className={cn(buttonVariants(), "no-underline")}>Periksa Sendiri</Link>
                        </div>
                      )}
                      {c.selfChecked && (
                        <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                          Diperiksa sendiri oleh Owner karena tidak ada pemeriksa lain.
                          {d.proofs.filter((x) => x.credentialId === c.id).map((x) => (
                            <span key={x.credentialId}>{` Catatan: ${x.note.replace(/[.\s]+$/, "")}. `}<a href={`/staf/bukti/${c.id}`} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary no-underline hover:underline">Unduh berkas izin</a></span>
                          ))}
                        </p>
                      )}
                      <div className="flex min-w-0 flex-wrap items-start gap-x-6 gap-y-2 empty:hidden">
                      {/* A permit for life has nothing to renew; Tambah Kredensial still replaces it. */}
                      {d.canRecord && c.state === "verified" && c.expiresOn && !c.superseded && !c.replaced && (
                        <Link href={`/staf/${d.staff.staffId}/kredensial/baru?ganti=${c.id}`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Perpanjang<span className="sr-only"> {KIND_LABEL[c.kind]} {c.number}</span></Link>
                      )}
                      {/* Keyed by state: a changed credential remounts its form closed (no stale open form after a decision). */}
                      {d.canEnd && (c.state === "verified" || c.state === "suspended") && !c.superseded && (
                        <EndCredential key={`${c.id}:${c.state}`} id={c.id} staffId={d.staff.staffId} canSuspend={c.state === "verified"} ctx={d.ctx} />
                      )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {live.length > 0 && <p className="m-0 text-sm text-muted-foreground">Pengingat masa berlaku dikirim 60, 30 dan 7 hari sebelum habis ke pemegang dan Penanggung Jawab Klinik.</p>}
          </div>
        ),
      }]
    : [];
  const session = (s: (typeof d.sessions)[number]) => (
    <li key={s.sessionId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
      <span className="grid min-w-0 flex-[1_1_8rem] gap-0.5">
        <span className="text-sm font-medium text-foreground">{device(s.userAgent)}</span>
        <span className="text-xs text-muted-foreground">Terakhir aktif {fmt.format(s.lastActiveAt)}{s.revoked ? " · dicabut" : ""}</span>
      </span>
      {/* the words of the quiet button end with the card, not its padding */}
      {manage && !s.revoked && <div className="min-w-0 [&>form>button[data-variant=ghost]]:-me-4 [&>form>button[data-variant=ghost]]:whitespace-nowrap"><RevokeSession quiet staffId={d.staff.staffId} sessionId={s.sessionId} label="Cabut Sesi" ask={`Cabut sesi ${device(s.userAgent)}? ${d.staff.name} keluar dari perangkat itu begitu halaman berikutnya dibuka.`} ctx={d.ctx} /></div>}
    </li>
  );
  // effective_to is the end of the last working day, so the moment before it names the day.
  const lastDay = d.staff.to && wibDay.format(new Date(d.staff.to.getTime() - 1));
  const left = leavingLines(d.leaving);
  const behind = leavingLines(d.behind);
  // The manager has no counts here (they are for who ends the access), but the list itself is theirs.
  const opensWork = d.handsOver ? d.staff.to !== null : behind.length > 0;
  const phone = d.contact?.phone ?? null;
  const all: SectionOf[] = [
        {
          id: "peran",
          label: "Peran & Cabang",
          content: (
            <div className="grid gap-4">
              <ul className="m-0 grid list-none divide-y divide-border p-0">
                {d.staff.roles.map((r) => (
                  <li key={r.role} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center justify-between gap-2 py-2 first:pt-0">
                    <span className="grid min-w-0 text-sm [overflow-wrap:anywhere]">
                      <span className="font-medium text-foreground">{ROLE_LABEL[r.role]}</span>
                      {r.branchIds.length > 0 && <span className="text-muted-foreground">{r.branchIds.map((b) => branchName.get(b) ?? "cabang lain").join(", ")}</span>}
                    </span>
                    {manage && d.staff.active && <RemoveRole staffId={d.staff.staffId} role={r.role} label={ROLE_LABEL[r.role]} ctx={d.ctx}
                      branches={r.branchIds.map((b) => ({ id: b, name: branchName.get(b) ?? "cabang lain" }))}
                      left={d.roleLeaving.filter((x) => x.role === r.role).map((x) => ({ branchId: x.branchId, lines: leavingLines(x.counts) }))} />}
                  </li>
                ))}
                {d.staff.roles.length === 0 && <li className="text-sm text-muted-foreground">Tanpa peran.</li>}
              </ul>
              {both && <p role="note" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm text-warning [overflow-wrap:anywhere]">{`Perekam Medis sebaiknya tidak dirangkap ${ROLE_LABEL[both as Role]}, karena ia membuka semua rekam medis cabang. Cabut salah satu peran.`}</p>}
              {/* E2-02: staff admins only, never on their own record (SET-34: nobody changes their own role). */}
              {manage && d.staff.active && (
                <AssignRoleSheet staffId={d.staff.staffId} roles={assignChoices(d.isOwner)} held={d.staff.roles} branches={d.branches.filter((b) => !b.closed)} ctx={d.ctx} />
              )}
            </div>
          ),
        },
        ...(d.canManage ? [{
              id: "nama",
              label: "Nama",
              side: true,
              content: (
                <div className="grid min-w-0 justify-items-start gap-3">
                  {d.names.length === 0 ? (
                    <p className="m-0 text-sm text-muted-foreground">Nama belum pernah diubah.</p>
                  ) : (
                    <ul className="m-0 grid w-full list-none divide-y divide-border p-0">
                      {d.names.map((c, i) => (
                        <li key={`${c.at.toISOString()}-${i}`} className="grid min-w-0 gap-0.5 py-2 text-sm first:pt-0 last:pb-0">
                          <span className="font-medium [overflow-wrap:anywhere]">{`${c.from} menjadi ${c.to}`}</span>
                          <span className="text-muted-foreground [overflow-wrap:anywhere]">{`${wibDay.format(c.at)} oleh ${c.by}. Alasan: ${c.reason}`}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <NameForm staffId={d.staff.staffId} name={d.staff.name} ctx={d.ctx} />
                  {d.canSite && <p className="m-0 text-sm text-muted-foreground">Nama di situs klinik diganti terpisah, lewat Persetujuan tampil di situs.</p>}
                </div>
              ),
            }] : []),
        ...(d.contact ? [{
              id: "kontak",
              label: "Kontak",
              side: true,
              content: (
                <div className="grid min-w-0 justify-items-start gap-3">
                  <p className={phone ? "m-0 text-sm font-medium tabular-nums" : "m-0 text-sm text-muted-foreground"}>{phone ? formatPhone(phone) : "Nomor HP belum dicatat."}</p>
                  {d.contact.email && <p className="m-0 max-w-full text-sm text-muted-foreground [overflow-wrap:anywhere]">{d.contact.email}</p>}
                  <div className="flex min-w-0 flex-wrap items-start gap-2">
                    {phone && <WhatsAppLink phone={phone} name={d.staff.name} />}
                    <PhoneForm staffId={d.staff.staffId} phone={phone} ctx={d.ctx} />
                  </div>
                </div>
              ),
            }] : []),
        // 0636: the person themselves and who may write their phone number (photo_actor has the same rule)
        ...(d.contact || d.self ? [{
              id: "foto",
              label: "Foto",
              side: true,
              content: <div className="justify-self-start"><PhotoForm kind="staff" id={d.staff.staffId} name={d.staff.name} file={d.photo} ctx={d.ctx} /></div>,
            }] : []),
        ...(d.earlier.length > 0 ? [{
              id: "dulu",
              label: "Pernah Bekerja di Sini",
              content: (
                <ul className="m-0 grid list-none divide-y divide-border p-0">
                  {d.earlier.map((e) => (
                    <li key={e.to.toISOString()} className="grid min-w-0 gap-0.5 py-2 text-sm first:pt-0 last:pb-0">
                      <span className="font-medium">{`${wibDay.format(e.from)} sampai ${wibDay.format(new Date(e.to.getTime() - 1))}`}</span>
                      <span className="text-muted-foreground">{e.roles.map((x) => ROLE_LABEL[x] ?? "Peran lain").join(", ") || "Tanpa peran"}</span>
                    </li>
                  ))}
                </ul>
              ),
            }] : []),
        ...kredensial,
        ...(d.canSite
          ? [{
              id: "situs",
              label: "Situs Klinik",
              side: true,
              content: <Link href={`/situs/dokter/${d.staff.staffId}`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}><Globe aria-hidden="true" />Persetujuan tampil di situs</Link>,
            }]
          : []),
        // 0278: the working status for the tax adviser's file of commission; written by who manages this person
        ...(d.canAudit ? [{ id: "status-kerja", label: "Status Kerja", side: true, content: <EmploymentSection staffId={d.staff.staffId} manage={d.canManage} today={d.today} ctx={d.ctx} /> }] : []),
        ...(d.canManage
          ? [
              {
                id: "sesi",
                label: "Sesi Aktif",
                side: true,
                content:
                  d.sessions.length === 0 ? (
                    <p className="m-0 text-sm text-muted-foreground">Tidak ada sesi aktif.</p>
                  ) : (
                    <div className="grid min-w-0 gap-2">
                      <ul className={SESSIONS}>{d.sessions.slice(0, SHOWN).map(session)}</ul>
                      {d.sessions.length > SHOWN && (
                        <Disclosure summary={`Tampilkan ${d.sessions.length - SHOWN} sesi lainnya`} className="border-t border-border pt-2">
                          <ul className={SESSIONS}>{d.sessions.slice(SHOWN).map(session)}</ul>
                        </Disclosure>
                      )}
                    </div>
                  ),
              },
            ]
          : []),
        // IAM-15 Pulihkan Akses: the Owner only, never on their own record. An Owner or an account used elsewhere: Minta Bantuan KlinikMu (0415).
        ...(d.isOwner && !d.self && (d.staff.active || d.back)
          ? [{ id: "pemulihan", label: "Pemulihan Akses", side: true, content: <RecoverySection staffId={d.staff.staffId} name={d.staff.name} ctx={d.ctx} /> }]
          : []),
        ...(manage && !d.staff.active
          ? [{
              id: "kembali",
              label: "Terima Kembali",
              content: (
                // ReturnSheet stays in its place when the invitation is made: its sheet shows the link, once.
                <div className="grid min-w-0 justify-items-start gap-3 text-sm">
                  <p className={d.back ? "m-0" : "m-0 text-muted-foreground"}>
                    {d.back ? `Undangan untuk kembali sudah dibuat. ${d.staff.name} bisa menerimanya mulai ${day(d.back.startOn)}.`
                      : "Bekerja lagi di klinik ini? Pilih peran, cabang, dan hari pertamanya. Izin dan riwayatnya tetap di halaman ini."}
                  </p>
                  <ReturnSheet staffId={d.staff.staffId} name={d.staff.name} roles={returnChoices(d.isOwner, d.staff.roles)} branches={d.branches.filter((b) => !b.closed)} phone={phone} ctx={d.ctx} sent={d.back !== null}
                    before={{ roles: d.staff.roles.map((r) => r.role), branchIds: [...new Set(d.staff.roles.flatMap((r) => r.branchIds))] }} today={wibIso(0)} last={wibIso(60)} />
                  {d.back && <p className="m-0 text-muted-foreground">Tautannya hilang? Buat yang baru di tab Undangan.{d.isOwner ? " Kalau lupa kata sandi, pakai Pulihkan Akses di tab Akses." : ""}</p>}
                  {d.back && <Link href="/staf?segmen=undangan" className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Buka Undangan</Link>}
                </div>
              ),
            }]
          : []),
        ...(manage && d.staff.active
          ? [{
              id: "keanggotaan",
              label: "Keanggotaan",
              content: (
                <div className="grid min-w-0 gap-4">
                  {lastDay && <WithdrawEnd staffId={d.staff.staffId} day={lastDay} ctx={d.ctx} />}
                  <EndMembership staffId={d.staff.staffId} name={d.staff.name} left={left} today={d.today} ctx={d.ctx}
                    planned={d.staff.to && new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(d.staff.to.getTime() - 1))}
                    canPlan={!d.staff.roles.some((r) => r.role === "owner" || r.role === "admin_pusat")} />
                </div>
              ),
            }]
          : []),
        ...(d.unsigned
          ? [{
              id: "belum-ditandatangani",
              label: "Pemeriksaan Belum Ditandatangani",
              content: (
                <div className="grid min-w-0 gap-3">
                  <p className="m-0 text-sm text-muted-foreground">{`${d.unsigned} pemeriksaan oleh ${d.staff.name} masih draf. Hanya dokter pemeriksa yang dapat menandatanganinya.`}</p>
                  <Link href="/pemeriksaan#belum-ditandatangani" className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}>Lihat Daftar</Link>
                </div>
              ),
            }]
          : []),
        ...(opensWork
          ? [{
              id: "pekerjaan",
              label: "Pekerjaan yang Ditinggalkan",
              content: (
                <div className="grid min-w-0 gap-3">
                  {behind.length > 0 ? <ul className="m-0 grid list-disc gap-0.5 pl-5 text-sm">{behind.map((x) => <li key={x}>{x}</li>)}</ul>
                    : <p className="m-0 text-sm text-muted-foreground">Janji dan pekerjaan lain yang masih atas nama staf ini.</p>}
                  <Link href={`/staf/${d.staff.staffId}/pekerjaan`} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}>Bagi Pekerjaan</Link>
                </div>
              ),
            }]
          : []),
  ];
  const tabs = TABS.filter(([k]) => all.some((s) => TAB_OF[s.id] === k));
  const first = !d.staff.active && tabs.some(([k]) => k === "berhenti") ? "berhenti" : tabs[0][0];
  const tab = tabs.find(([k]) => k === bagian)?.[0] ?? first;
  const base = `/staf/${d.staff.staffId}`;
  return (
    <DetailPage
      back={{ label: "Data Staf", href: "/staf" }}
      as="section"
      title={d.staff.name}
      avatar
      staffId={d.staff.staffId}
      role={bracketRole(d.staff.roles)}
      subtitle={d.staff.roles.map((r) => ROLE_LABEL[r.role]).join(", ") || "Tanpa peran"}
      facts={[
        ["Anggota sejak", wibDay.format(d.staff.from)],
        ...(d.staff.to ? [d.staff.active ? ["Hari kerja terakhir", lastDay!] : ["Berakhir", wibDay.format(d.staff.to)]] as [string, string][] : []),
        ...(d.clinical ? [["Kredensial", <StatusBadge key="k" tone={badge.tone}>{badge.label}</StatusBadge>] as [string, React.ReactNode]] : []),
      ]}
      status={d.staff.active ? { tone: "success", label: "Aktif" } : { tone: "neutral", label: "Berakhir" }}
      sections={all.filter((s) => TAB_OF[s.id] === tab)}
      auditHref={d.canLog && (tab === "akses" || !tabs.some(([k]) => k === "akses")) ? "/pengguna-akses?bagian=riwayat" : undefined}
    >
      <HashTab tab={tab} of={TAB_OF} />
      {tabs.length > 1 && <LinkTabs as="nav" label="Bagian data staf" items={tabs.map(([k, label]) => ({ label, count: k === "izin" ? d.credentials.filter((c) => c.state === "pending" && (d.decidable[c.id]?.ok || d.decidable[c.id]?.why === "alone")).length || undefined : undefined, href: k === first ? base : `${base}?bagian=${k}`, active: k === tab }))} />}
    </DetailPage>
  );
}

// The <main> is the frame's (../layout.tsx): from t4 the list of staff stands beside this page.
export default function StaffDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  return (
    <Announcer>
      <Announcement />
      <Suspense fallback={<LoadingList rows={4} record />}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </Announcer>
  );
}
