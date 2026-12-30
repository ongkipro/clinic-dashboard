"use client";
// Riwayat on Lembar Pemeriksaan (Row 22): earlier visits with a read-only side sheet for visits of this branch and pagination for older ones.
import { useId, useState, useTransition } from "react";
import { PersonName } from "../../../components/templates/person";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger } from "../../../components/ui/drawer";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { EarlierList, EarlierVisit } from "../../../modules/clinical/exam/exam";
import { dayAt, momentAt } from "../branch-time";
import { CHIP_LABEL } from "../pendampingan/labels";
import { RecordView } from "../ruang/record-view";
import { earlierVisitAction, type EarlierVisitDetail, olderVisitsAction } from "./earlier-actions";
import { FACT_LABEL } from "./labels";
import { Addenda, ReadOnlyExam } from "./read-only-exam";
import { PART } from "./section";

const muted = "m-0 text-sm text-muted-foreground";
const hint = "m-0 text-xs text-muted-foreground";
const h3 = "m-0 text-sm font-semibold text-foreground";

export function Timeline({ visitId, initial, tz }: { visitId: string; initial: EarlierList; tz: string }) {
  const [visits, setVisits] = useState(initial.visits);
  const [more, setMore] = useState(initial.more);
  const [olderErr, setOlderErr] = useState(false);
  const [loadingMore, startMore] = useTransition();

  const loadOlder = () => {
    const last = visits.at(-1)?.visit_id;
    if (!last || loadingMore) return;
    setOlderErr(false);
    startMore(async () => {
      const r = await olderVisitsAction(visitId, last).catch(() => null); // no connection: said here, else the page falls to its error screen with what was typed
      if (!r) { setOlderErr(true); return; }
      setVisits((old) => [...old, ...r.visits.filter((v) => !old.some((o) => o.visit_id === v.visit_id))]);
      setMore(r.more);
    });
  };

  return (
    <div className="grid min-w-0 gap-3">
      <ol className="m-0 grid min-w-0 list-none gap-3 p-0" aria-label="Kunjungan sebelumnya">
        {visits.map((x) => {
          const day = dayAt(x.checked_in_at, tz);
          return (
            <li key={x.visit_id} className="grid min-w-0 gap-0.5 border-l-2 border-border pl-3">
              <span className="font-semibold">{day} <span className={muted}>· {x.branch_name}</span></span>
              {x.complaint && <span className="[overflow-wrap:anywhere]">Keluhan: {x.complaint}</span>}
              {x.assessment && <span className="[overflow-wrap:anywhere]">Asesmen: {x.assessment}</span>}
              {x.icd10_codes && x.icd10_codes.length > 0 && <span className={muted}>{x.icd10_codes.join(", ")}</span>}
              {x.treatments.length > 0 && <span className="[overflow-wrap:anywhere]">{`Tindakan: ${x.treatments.join(", ")}`}</span>}
              {x.author_name && <span className={muted}>Diperiksa <PersonName name={x.author_name} role="Dokter" /></span>}
              {x.exam_state === "draft" && <span className={muted}>Belum ditandatangani</span>}
              {x.exam_state === "unfinished" && <span className={muted}>Ditutup tanpa tanda tangan</span>}
              {x.here ? <EarlierDrawer visit={x} day={day} tz={tz} /> : <span className={hint}>Catatan lengkapnya dibuka dari cabang itu.</span>}
            </li>
          );
        })}
      </ol>
      {olderErr && <p role="alert" className="m-0 text-sm text-destructive">Kunjungan yang lebih lama belum dapat dimuat. Coba lagi.</p>}
      {more && (
        <Button type="button" variant="ghost" className="justify-self-start" aria-disabled={loadingMore || undefined} onClick={loadOlder}>
          {loadingMore ? "Memuat…" : "Tampilkan Kunjungan Lebih Lama"}
        </Button>
      )}
    </div>
  );
}

function EarlierDrawer({ visit, day, tz }: { visit: EarlierVisit; day: string; tz: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<EarlierVisitDetail | null | undefined>(undefined);
  const [loading, start] = useTransition();

  const load = () => {
    setDetail(undefined);
    start(async () => {
      setDetail(await earlierVisitAction(visit.visit_id).catch(() => null));
    });
  };
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next && detail === undefined && !loading) load();
  };

  const desc = [visit.branch_name, visit.author_name ? `Diperiksa ${visit.author_name}` : null].filter(Boolean).join(" · ");
  const exam = detail?.examination ?? null;
  const examBadge = !exam ? null
    : exam.state === "signed" ? { tone: "locked" as const, label: `Ditandatangani${exam.version ? ` · versi ${exam.version}` : ""}${exam.signed_at ? ` · ${momentAt(exam.signed_at, tz)}` : ""}` }
    : exam.state === "unfinished" ? { tone: "neutral" as const, label: "Ditutup tanpa tanda tangan" }
    : { tone: "draft" as const, label: "Belum ditandatangani" };

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={`Buka kunjungan ${day}`} className="mt-1 justify-self-start">Buka Kunjungan</Button>
      </DrawerTrigger>
      <DrawerContent className="mx-auto max-w-xl">
        <DrawerHeader>
          <DrawerTitle className="font-semibold">{day}</DrawerTitle>
          <DrawerDescription>{desc}</DrawerDescription>
        </DrawerHeader>
        <div className="flex min-h-0 flex-1 flex-col text-sm">
          <div className="grid min-h-0 min-w-0 flex-1 content-start gap-4 overflow-y-auto px-4 py-1">
            {loading || detail === undefined ? (
              <LoadingList rows={3} label="Memuat kunjungan" />
            ) : detail === null ? (
              <div className="grid min-w-0 justify-items-start gap-2">
                <p role="alert" className="m-0 text-destructive">Kunjungan ini belum dapat dibuka. Periksa koneksi, lalu coba lagi.</p>
                <Button type="button" variant="outline" size="sm" onClick={load}>Coba Lagi</Button>
              </div>
            ) : (
              <>
                {(detail.complaint || detail.facts.length > 0 || (detail.observation && (detail.observation.chips.length > 0 || detail.observation.note))) && (
                  <section aria-labelledby={`${id}-intake`} className={PART}>
                    <h3 id={`${id}-intake`} className={h3}>Catatan Beauty Consultant</h3>
                    {detail.complaint && <p className="m-0 [overflow-wrap:anywhere]"><strong>Keluhan:</strong> {detail.complaint}</p>}
                    {detail.facts.length > 0 && (
                      <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
                        {detail.facts.map((f) => (
                          <li key={f.id} className="[overflow-wrap:anywhere]"><strong>{FACT_LABEL[f.kind] ?? f.kind}:</strong> {f.value}{f.prior ? " (kunjungan lalu)" : ""}</li>
                        ))}
                      </ul>
                    )}
                    {detail.observation && (detail.observation.chips.length > 0 || detail.observation.note) && (
                      <p className="m-0 [overflow-wrap:anywhere]">
                        <strong>Observasi Kulit:</strong> {[detail.observation.chips.map((c) => CHIP_LABEL[c] ?? c.replaceAll("_", " ")).join(", "), detail.observation.note].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </section>
                )}
                <section aria-labelledby={`${id}-exam`} className={PART}>
                  <h3 id={`${id}-exam`} className={h3}>Pemeriksaan</h3>
                  {exam ? (
                    <div className="grid min-w-0 gap-2">
                      {examBadge && <StatusBadge tone={examBadge.tone} className="max-w-full items-start justify-self-start whitespace-normal text-left [overflow-wrap:anywhere]">{examBadge.label}</StatusBadge>}
                      <ReadOnlyExam exam={exam} />
                    </div>
                  ) : (
                    <p className={muted}>Tidak ada pemeriksaan dokter di kunjungan ini.</p>
                  )}
                </section>
                {detail.addenda === null ? (
                  <p role="alert" className={muted}>Adendum belum dapat dimuat.</p>
                ) : (
                  <Addenda addenda={detail.addenda} tz={tz} />
                )}
                {detail.treatments === null ? (
                  <p role="alert" className={muted}>Catatan tindakan belum dapat dimuat.</p>
                ) : detail.treatments.length > 0 && (
                  <section aria-labelledby={`${id}-tx`} className={PART}>
                    <h3 id={`${id}-tx`} className={h3}>Tindakan</h3>
                    <div className="grid min-w-0 gap-2">
                      {detail.treatments.map((t) => (
                        <Disclosure key={t.execution_id} summary={t.name}>
                          <div className="pb-1 pt-2"><RecordView r={t} /></div>
                        </Disclosure>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
          <DrawerFooter>
            <Button asChild variant="outline">
              <a href={`/pemeriksaan/${visit.visit_id}`} target="_blank" rel="noopener" className="no-underline">Buka Lembar Lengkap</a>
            </Button>
            <DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose>
          </DrawerFooter>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
