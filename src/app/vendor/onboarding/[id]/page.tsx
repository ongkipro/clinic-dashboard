// Konsol Vendor › Onboarding › Ceklis (UX-41, PR-59): the checklist per tenant and per branch with
// owner, status and blocker; the go-live blockers the database reports; Tandai Siap Live (platform
// owner) enabled only when nothing blocks. Platform page: item keys, vendor notes and vendor staff
// names only (vendor_console_checklist); tenant names are React text (SEC-21).
// The page rule is the menu rule (19 §3, PR-87): onboarding and platform owner only, checked before the reader runs.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../../_lib/scene";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { FormSection } from "../../../../components/templates/form-page";
import { buttonVariants } from "../../../../components/ui/button";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { Notice } from "../../../../components/ui/notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { checklist, onboardingFacts } from "../../../../modules/vendor/checklist/checklist";
import { blockerLabel, checklistPlace, counts, ITEM_LABEL } from "../../../../modules/vendor/checklist/labels";
import { isOurs, orderedBlockers } from "../../../../modules/vendor/tenants/health";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, tenantViews, whenWib } from "../../_lib/shell";
import { STATE, type State } from "../../tenant/tenant-list";
import { Progress } from "../../tenant/[id]/next-step";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { ChecklistEditor, ChecklistTable, GoLive } from "./checklist-actions";
import { MUTED, RECORD, TEXT } from "../../tenant/parts";
import { NO_NAME } from "../../../../modules/vendor/home/labels";

export const metadata: Metadata = { title: "Penyiapan Klinik" };

const HREF = "/vendor/onboarding";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function ChecklistPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  if (!mayOpen(gate.user.roles, HREF)) {
    return (
      <ConsoleShell user={gate.user} current={HREF}>
        <PermissionState title="Penyiapan Klinik" href={HREF} art={<PintuKhususScene />} />
      </ConsoleShell>
    );
  }
  const r = await checklist(await vendorPool(), gate.caller, id);
  if (!r.ok && r.code === "ERR_NOT_FOUND") notFound();
  if (!r.ok) throw new Error("vendor_console_checklist refused");
  const t = r.data;
  const roles = t.my_roles ?? [];
  const editable = t.state === "onboarding" && (roles.includes("onboarding") || roles.includes("platform_owner"));
  const state = STATE[t.state as State];
  const items = [...t.items].sort((a, b) => checklistPlace(a.item) - checklistPlace(b.item));
  const blockers = orderedBlockers(t.blockers);
  // Counts beside each point (0402); without the clinic's permission, or once it is open, the checklist stands without them.
  const f = editable ? await onboardingFacts(await vendorPool(), gate.caller, t.id) : null;
  const facts = f?.ok ? f.data : null;
  // The same count as the board and the clinic's record (vendor_clinic_stage): the points, the agreement and the clinic's own papers.
  const total = facts ? t.items.filter((i) => counts(i.item)).length + Object.keys(facts.papers).length : null;
  const closed = total === null ? 0 : total - t.blockers.filter((b) => !b.startsWith("vendor:")).length;
  // The open points stand on their cards; beside them only what has no card here: the clinic's papers and our own profile.
  const papers = blockers.filter((b) => !b.startsWith("checklist:") || b === "checklist:not_seeded");
  const cards = blockers.length - papers.length;
  const left = items.filter((i) => !counts(i.item) && i.status === "open").map((i) => ITEM_LABEL[i.item]);
  const known = Object.keys(ROLE_LABEL).filter((x) => facts?.roles?.includes(x));
  const teach = (known.length > 0 ? known : Object.keys(ROLE_LABEL)).map((x) => ROLE_LABEL[x as keyof typeof ROLE_LABEL]);
  const tenantItems = items.filter((i) => !i.branch_id);
  const branches = [...new Map(t.items.filter((i) => i.branch_id).map((i) => [i.branch_id!, i])).values()];
  const name = t.name ?? NO_NAME;
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={name}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead
          href={HREF}
          title={name}
          badge={state && <StatusBadge tone={state.badgeTone}>{state.label}</StatusBadge>}
          lead={t.state === "onboarding" ? "Centang setiap bagian setelah diperiksa bersama Owner." : "Daftar penyiapan klinik ini."}
        />
        <LinkTabs label="Data klinik" items={tenantViews(gate.user.roles, t.id, HREF)} as="nav" />
        {t.items.length === 0 ? (
          <ListEmpty
            title="Daftar penyiapan belum ada."
            action={
              <Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href={`/vendor/tenant/${t.id}`}>
                Buka Ringkasan
              </Link>
            }
          >
            Daftar dibuat setelah Mulai Penyiapan dipilih di Ringkasan klinik ini.
          </ListEmpty>
        ) : (
          <div className={RECORD.first}>
            <div className={RECORD.side}>
            <FormSection id="golive" title="Mulai beroperasi" stacked>
              {t.go_live_at ? (
                <div className="grid min-w-0 gap-2" role="status">
                  <p className={TEXT}>
                    <strong>Aktif sejak {whenWib(t.go_live_at)}.</strong> Tanggal ini menjadi awal tagihan biaya server.
                  </p>
                  <p className={MUTED}>Daftar penyiapan terkunci setelah klinik aktif.</p>
                </div>
              ) : t.blockers.length > 0 ? (
                <div className="grid min-w-0 gap-3">
                  {total !== null && <Progress done={closed} total={total} label="Kemajuan penyiapan" />}
                  <p id="golive-belum" className={TEXT}>
                    <strong>Belum bisa mulai beroperasi.</strong> {cards > 0 && `${cards} bagian di daftar ini belum selesai.`}
                  </p>
                  {[{ who: "Dikerjakan klinik", list: papers.filter((b) => !isOurs(b)) }, { who: "Dikerjakan KlinikMu", list: papers.filter(isOurs) }].filter((x) => x.list.length > 0).map((x) => (
                    <div key={x.who} className="grid gap-1">
                      <p className={MUTED}>{x.who}</p>
                      <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0" aria-label={`Yang masih menghalangi, ${x.who.toLowerCase()}`}>
                        {x.list.map((b) => <li key={b} className="py-2 text-sm [overflow-wrap:anywhere]">{blockerLabel(b)}</li>)}
                      </ul>
                    </div>
                  ))}
                  {roles.includes("platform_owner") && t.state === "onboarding" && <GoLive tenantId={t.id} ready={false} />}
                </div>
              ) : (
                <div className="grid min-w-0 gap-3">
                  <p className={TEXT}>
                    <strong>Semua syarat terpenuhi.</strong> Pemilik Platform dapat menandai klinik mulai beroperasi; tanggalnya menjadi awal tagihan.
                  </p>
                  {roles.includes("platform_owner") && t.state === "onboarding" ? (
                    <>
                      {left.length > 0 && <Notice tone="warning">Belum selesai, tetapi tidak menghalangi: {left.join(", ")}.</Notice>}
                      <GoLive tenantId={t.id} ready left={left} />
                    </>
                  ) : (
                    <p className={MUTED}>Hanya Pemilik Platform yang dapat menandai klinik mulai beroperasi.</p>
                  )}
                </div>
              )}
            </FormSection>
            </div>
            <div className={RECORD.main}>
            {f && !facts && <Notice tone="warning">Izin KlinikMu untuk membantu penyiapan klinik ini sudah berakhir, jadi isian klinik tidak ditampilkan. Periksa bersama Owner.</Notice>}
            {editable ? (
              <>
                {branches.map((b) => (
                  <FormSection key={b.branch_id} id={`cabang-${b.branch_code}`} title={`Cabang · ${b.branch_name ?? b.branch_code}`} stacked>
                    <ChecklistEditor tenantId={t.id} items={t.items.filter((i) => i.branch_id === b.branch_id)} staff={t.staff} facts={facts} label={`Penyiapan cabang ${b.branch_name ?? b.branch_code}`} />
                  </FormSection>
                ))}
                <FormSection id="klinik" title="Seluruh klinik" stacked>
                  <ChecklistEditor tenantId={t.id} items={tenantItems} staff={t.staff} facts={facts} roles={teach} label="Penyiapan seluruh klinik" />
                </FormSection>
              </>
            ) : (
              <SectionCard id="ceklis" title="Daftar penyiapan">
                <ChecklistTable items={items} />
              </SectionCard>
            )}
            </div>
          </div>
        )}
      </div>
    </ConsoleShell>
  );
}
