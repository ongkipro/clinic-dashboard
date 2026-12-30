// Above the draft of a letter (N12): what the saved text still misses, before the doctor types a signing code. A part "[isi: ...]" blocks the
// signature (signLetter); a line with only a dash had nothing in the record (template_fill) and needs a look.
import { Notice } from "../../../components/ui/notice";
import { blanksIn } from "../../../lib/draft-text";

export const emptyLines = (body: string): string[] =>
  [...new Set(body.split(/\r?\n/).flatMap((l) => { const m = /^\s*([\p{L}][^:]*):\s*-\s*$/u.exec(l); return m ? [m[1].trim()] : []; }))];

export function LetterGaps({ body }: { body: string }) {
  const blanks = [...new Set(blanksIn(body))];
  const empty = emptyLines(body);
  if (!blanks.length && !empty.length) return null;
  return (
    <Notice tone="todo">
      <div className="grid min-w-0 gap-1 font-normal text-foreground">
        {blanks.length > 0 && <p className="m-0">{`Belum ditulis: ${blanks.join(", ")}. Ganti tulisan [isi: …] dengan isinya, simpan, lalu tanda tangani.`}</p>}
        {empty.length > 0 && <p className="m-0">{`Kosong di data: ${empty.join(", ")}. Lengkapi, atau hapus barisnya bila tidak perlu.`}</p>}
      </div>
    </Notice>
  );
}
