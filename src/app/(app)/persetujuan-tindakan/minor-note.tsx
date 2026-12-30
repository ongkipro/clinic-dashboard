// "Pasien di bawah 18 tahun" (0271; CLINICAL-25) where a treatment is chosen (Lembar Pemeriksaan), before it starts (Ruang Tindakan) and where the consent is
// signed. A warning: it never holds anything. The filler and toxin line is PROVISIONAL until the responsible doctor confirms it (FUTURE-CHANGES.md).
import "server-only";
import { cache } from "react";
import { Notice } from "../../../components/ui/notice";
import { visitNotes } from "../../../modules/clinical/consent/rules";
import { ownRead } from "../pemeriksaan/own-read";

export const loadNotes = cache((visit: string) => ownRead("consent-notes", (db) => visitNotes(db, visit)));

export async function MinorNote({ visit }: { visit: string }) {
  const n = await loadNotes(visit);
  if (!n?.minor) return null;
  return (
    <Notice tone="safety" role="region" aria-label="Pasien di bawah 18 tahun">
      <div className="grid min-w-0 gap-1 font-normal text-foreground">
        <p className="m-0 font-medium">Pasien di bawah 18 tahun. Orang tua atau wali yang menandatangani persetujuan.</p>
        {n.cosmetic.length > 0 && <p className="m-0">{`${n.cosmetic.join(", ")}: tidak ditawarkan untuk penampilan. Bila ada alasan medis, dokter menulisnya di pemeriksaan.`}</p>}
      </div>
    </Notice>
  );
}
