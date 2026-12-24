"use client";
// The five CSV files of Impor Pasien (owner question 20). A file is read in the browser into a hidden field, so it stays chosen after a
// refusal; each has its own template. Every file but Pasien is optional.
import { cn } from "cn";
import { Download, X } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FIELD_HINT } from "../../../../components/ui/form-styles";
import { OPENING_SHEETS, type OpeningSheet, templateOf } from "../../../../modules/import/opening-sheet";

function OpeningFile({ sheet, branch, onText }: { sheet: OpeningSheet; branch?: string; onText: () => void }) {
  const [text, setText] = useState("");
  const [n, setN] = useState(0); // a new file input after Kosongkan: a file input cannot be emptied by its value
  const lines = text ? text.split(/\r?\n/).filter((x) => x.replace(/[,;\t\s]/g, "")).length - 1 : 0;
  const set = (v: string) => { setText(v); onText(); };
  return (
    // the patients come first and alone in their row: the other four are optional and stand two by two
    <div className={cn("grid min-w-0 content-start gap-2 rounded-lg border border-border p-4", sheet.entity === "patients" && "@min-[44rem]:col-span-2")}>
      <input type="hidden" name={sheet.field} value={text} />
      <Field label={`Berkas ${sheet.label}${sheet.entity === "patients" ? "" : " (opsional)"}`} help={sheet.note}>
        {(c) => (
          <FileInput key={n} {...c} accept=".csv,text/csv,.txt" onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) set(await file.text());
          }} />
        )}
      </Field>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2.5">
          <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(templateOf(sheet, branch))}`} download={sheet.file} className="no-underline"><Download aria-hidden="true" />Unduh Templat<span className="sr-only">{` ${sheet.label}`}</span></a>
        </Button>
        {text && (
          <>
            <span role="status" className="text-sm tabular-nums">{`${Math.max(lines, 0)} baris dibaca`}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => { set(""); setN((x) => x + 1); }}><X aria-hidden="true" />Kosongkan<span className="sr-only">{` ${sheet.label}`}</span></Button>
          </>
        )}
      </div>
      <Disclosure summary="Judul kolom"><p className={`${FIELD_HINT} [overflow-wrap:anywhere]`}>{sheet.columns.map((c) => (sheet.required.includes(c) ? c : `${c} (boleh kosong)`)).join(", ")}</p></Disclosure>
    </div>
  );
}

export function OpeningFiles({ branches, onText }: { branches: readonly { code: string; name: string }[]; onText: () => void }) {
  return (
    <div className="@container grid min-w-0 gap-2">
      <p className="m-0 pt-2 text-sm font-medium text-foreground">Berkas CSV</p>
      {branches.length > 0 && <p className={`${FIELD_HINT} m-0 pb-1 [overflow-wrap:anywhere]`}>{`Isi kolom kode_cabang dengan ${branches.map((b) => `${b.code} (${b.name})`).join(" atau ")}.`}</p>}
      <div className="grid min-w-0 gap-3 @min-[44rem]:grid-cols-2">
        {OPENING_SHEETS.map((s) => <OpeningFile key={s.field} sheet={s} branch={branches[0]?.code} onText={onText} />)}
      </div>
    </div>
  );
}
