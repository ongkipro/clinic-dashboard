// Paket & Saldo › Jadi Member (MF-5, 0517): choose a level, take its deposit through Isi Saldo. The deposit stays the patient's Saldo.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FormColumns, FormGuide, FormSection } from "../../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../../components/templates/templates";
import { EmptyState, LoadingList } from "../../../../../../components/ui/states";
import { link, Main, muted, NotOkState } from "../../../frame";
import { day, PAYERS, rp } from "../../../labels";
import type { Role } from "../../../../../../auth/policy";
import { loadMember } from "../../data";
import { TopUpForm } from "../../forms";
import { MemberPeriods } from "../../member-line";

export const metadata: Metadata = { title: "Jadi Member" };
type Props = { params: Promise<{ patientId: string }>; searchParams: Promise<{ level?: string | string[] }> };

async function Body({ params, searchParams }: Props) {
  const { patientId } = await params;
  const { level } = await searchParams;
  const d = await loadMember(patientId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Jadi Member" page="/kasir/paket-saldo" roles={[...PAYERS] as Role[]} missing="Pasien tidak ditemukan." />;
  const now = d.m.periods.find((x) => x.state === "now"), next = d.m.periods.find((x) => x.state === "next");
  const pick = d.m.levels.find((x) => x.id === level) ?? d.m.levels.find((x) => x.id === now?.level_id) ?? d.m.levels[0];
  const stop = d.m.levels.length === 0 ? "Belum ada level member. Owner membuatnya di Program Member." : !d.ctx.b ? "Pilih cabang dulu: uang deposit masuk laci cabang itu." : null;
  return (
    <>
      <PageTitle title="Jadi Member" subtitle={[d.name ?? "Pasien", d.mrn].filter(Boolean).join(" · ")} back={{ label: "Paket & Saldo", href: `/kasir/paket-saldo/${patientId}` }} />
      <FormColumns side={(
        <>
          <FormGuide title="Yang perlu pasien tahu" items={["Deposit menjadi Saldo pasien dan bisa dipakai bayar apa pun.", "Potongan berlaku untuk tindakan yang ditagih selama masa member, satu potongan untuk tiap baris.", "Saldo tidak hangus saat masa member habis.", "Kalau Saldo dicairkan, keanggotaan berhenti hari itu juga."]} />
          {d.m.periods.length > 0 && <FormSection title="Masa member" stacked><MemberPeriods periods={d.m.periods} /></FormSection>}
        </>
      )}>
        {stop ? <EmptyState message={stop} /> : (
          <>
            <FormSection title="Level" stacked>
              <ul aria-label="Pilih level" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3 p-0">
                {d.m.levels.map((x) => (
                  <li key={x.id} className="grid min-w-0">
                    <Link href={`/kasir/paket-saldo/${patientId}/member?level=${x.id}`} replace scroll={false} aria-current={x.id === pick.id ? "true" : undefined}
                      className={`press grid min-w-0 content-start gap-0.5 rounded-lg border px-4 py-3 text-sm no-underline ${x.id === pick.id ? "border-transparent bg-tint-select text-tint-ink forced-colors:border-[Highlight]" : "border-border bg-background text-foreground hover:bg-accent"}`}>
                      <span className="font-medium [overflow-wrap:anywhere]">{x.name}</span>
                      <span className="tabular-nums">{`Deposit ${rp(x.deposit)}`}</span>
                      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{`Potongan ${x.percent}% selama ${x.days} hari untuk ${x.items.length === 0 ? "semua tindakan" : x.items.length <= 3 ? x.items.join(", ") : `${x.items.slice(0, 2).join(", ")}, dan ${x.items.length - 2} tindakan lain`}`}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </FormSection>
            <FormSection title={`Terima deposit ${pick.name}`} stacked>
              {next ? <p className={muted}>{`Masa member berikutnya sudah dibayar, mulai ${day(next.starts_on)}. Perpanjang lagi setelah masa itu berjalan.`} <Link className={link} href={`/kasir/struk/${next.receipt_id}`}>Lihat Struk</Link></p> : (
                <>
                  {now && <p className={muted}>{now.level_id === pick.id ? `Masa baru mulai ${day(new Date(new Date(`${now.ends_on}T00:00:00Z`).getTime() + 86_400_000).toISOString())}, sesudah masa yang berjalan.` : `Level ${now.name} berhenti hari ini dan ${pick.name} mulai hari ini. Saldo yang ada tidak berubah.`}</p>}
                  <TopUpForm key={pick.id} ctx={d.ctx} patient={patientId} branch={d.ctx.b!} prominent paylater={d.takesPaylater} level={{ id: pick.id, name: pick.name, deposit: pick.deposit }} helping={d.helping} />
                </>
              )}
            </FormSection>
          </>
        )}
      </FormColumns>
    </>
  );
}

export default function JadiMemberPage({ params, searchParams }: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} searchParams={searchParams} /></Suspense></Main>;
}
