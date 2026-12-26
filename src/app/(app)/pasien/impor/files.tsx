"use client";
// The CSV files of Impor Pasien (owner question 20). A file is read in the browser into a hidden field, so it stays chosen after a
// refusal; each has its own template. Any one file is enough: a patient may have come with an earlier import.
import { Download, FileText, Upload, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FIELD_HINT } from "../../../../components/ui/form-styles";
import { OPENING_SHEETS, type OpeningSheet, templateOf } from "../../../../modules/import/opening-sheet";

const TOUCH_BTN = "[@media(pointer:coarse)]:min-h-[44px]";

function countDataLines(text: string): number {
  if (!text) return 0;
  return Math.max(text.split(/\r?\n/).filter((x) => x.replace(/[,;\t\s]/g, "")).length - 1, 0);
}

function columnSummary(sheet: OpeningSheet): string {
  return sheet.columns.map((c) => (sheet.required.includes(c) ? c : `${c} (boleh kosong)`)).join(", ");
}

function RequiredPatientFile({
  sheet,
  branch,
  onText,
  onCount,
}: {
  sheet: OpeningSheet;
  branch?: string;
  onText: () => void;
  onCount: (d: number) => void;
}) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [n, setN] = useState(0); // a new file input after Kosongkan: a file input cannot be emptied by its value
  const inputRef = useRef<HTMLInputElement>(null);
  const lines = countDataLines(text);

  const update = (nextText: string, nextName: string) => {
    setText(nextText);
    setFileName(nextName);
    onCount(Number(nextText !== "") - Number(text !== ""));
    onText();
  };

  return (
    <div className="grid min-w-0 content-start gap-3 rounded-lg border border-border bg-muted/25 p-4">
      <input type="hidden" name={sheet.field} value={text} />
      <Field label={`Berkas ${sheet.label}`} help={sheet.note}>
        {(c) => (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              key={n}
              {...c}
              type="file"
              accept=".csv,text/csv,.txt"
              tabIndex={-1}
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) update(await file.text(), file.name);
              }}
            />
            <Button type="button" variant="outline" size="sm" className={TOUCH_BTN} onClick={() => inputRef.current?.click()}>
              <Upload aria-hidden="true" />
              {fileName ? "Ganti Berkas" : "Pilih Berkas"}
              <span className="sr-only">{` ${sheet.label}`}</span>
            </Button>
            <Button asChild variant="ghost" size="sm" className={TOUCH_BTN}>
              <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(templateOf(sheet, branch))}`} download={sheet.file} className="no-underline">
                <Download aria-hidden="true" />
                Unduh Templat
                <span className="sr-only">{` ${sheet.label}`}</span>
              </a>
            </Button>
            {fileName && (
              <Button type="button" variant="ghost" size="sm" className={TOUCH_BTN} onClick={() => { update("", ""); setN((x) => x + 1); }}>
                <X aria-hidden="true" />
                Kosongkan
                <span className="sr-only">{` ${sheet.label}`}</span>
              </Button>
            )}
          </div>
        )}
      </Field>
      {fileName ? (
        <div role="status" className="flex min-w-0 items-center gap-2 text-sm text-foreground">
          <FileText aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 truncate font-medium">{fileName}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{`(${lines} baris dibaca)`}</span>
        </div>
      ) : (
        <p className="m-0 text-xs text-muted-foreground">Belum ada berkas yang dipilih.</p>
      )}
      <Disclosure summary="Judul kolom">
        <p className={`${FIELD_HINT} m-0 pt-1 [overflow-wrap:anywhere]`}>{columnSummary(sheet)}</p>
      </Disclosure>
    </div>
  );
}

function OptionalFileRow({ sheet, branch, onText, onCount }: { sheet: OpeningSheet; branch?: string; onText: () => void; onCount: (d: number) => void }) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [n, setN] = useState(0);
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const lines = countDataLines(text);

  const update = (nextText: string, nextName: string) => {
    setText(nextText);
    setFileName(nextName);
    onCount(Number(nextText !== "") - Number(text !== ""));
    onText();
  };

  return (
    <div className="grid min-w-0 gap-2 px-4 py-3">
      <input type="hidden" name={sheet.field} value={text} />
      <input
        ref={inputRef}
        key={n}
        id={inputId}
        type="file"
        accept=".csv,text/csv,.txt"
        tabIndex={-1}
        className="sr-only"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) update(await file.text(), file.name);
        }}
      />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-[1_1_14rem] gap-0.5">
          <label htmlFor={inputId} className="cursor-pointer text-sm font-medium text-foreground [overflow-wrap:anywhere]">
            {sheet.label}
          </label>
          <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{sheet.note}</p>
          {fileName && (
            <div role="status" className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-foreground">
              <FileText aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <span className="min-w-0 truncate font-medium">{fileName}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">{`(${lines} baris)`}</span>
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button asChild variant="ghost" size="sm" className={TOUCH_BTN}>
            <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(templateOf(sheet, branch))}`} download={sheet.file} className="no-underline">
              <Download aria-hidden="true" />
              Unduh Templat
              <span className="sr-only">{` ${sheet.label}`}</span>
            </a>
          </Button>
          <Button type="button" variant="outline" size="sm" className={TOUCH_BTN} onClick={() => inputRef.current?.click()}>
            {fileName ? "Ganti Berkas" : "Pilih Berkas"}
            <span className="sr-only">{` ${sheet.label}`}</span>
          </Button>
          {fileName && (
            <Button type="button" variant="ghost" size="sm" className={TOUCH_BTN} onClick={() => { update("", ""); setN((x) => x + 1); }}>
              <X aria-hidden="true" />
              Kosongkan
              <span className="sr-only">{` ${sheet.label}`}</span>
            </Button>
          )}
        </div>
      </div>
      <Disclosure summary="Judul kolom">
        <p className={`${FIELD_HINT} m-0 pt-1 [overflow-wrap:anywhere]`}>{columnSummary(sheet)}</p>
      </Disclosure>
    </div>
  );
}

export function OpeningFiles({
  branches,
  onText,
  onCount,
}: {
  branches: readonly { code: string; name: string }[];
  onText: () => void;
  onCount: (d: number) => void; // +1 a file chosen, -1 a file taken away
}) {
  const patientSheet = OPENING_SHEETS.find((s) => s.entity === "patients");
  const optionalSheets = OPENING_SHEETS.filter((s) => s.entity !== "patients");
  const firstBranch = branches[0]?.code;

  return (
    <div className="@container grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-1 pt-1">
        <p className="m-0 text-sm font-medium text-foreground">Berkas data</p>
        <p className={`${FIELD_HINT} m-0 [overflow-wrap:anywhere]`}>
          Simpan berkas dari spreadsheet dalam format CSV UTF-8.
          {branches.length > 0 ? ` Isi kolom kode_cabang dengan ${branches.map((b) => `${b.code} (${b.name})`).join(" atau ")}.` : ""}
        </p>
      </div>
      {patientSheet && (
        <RequiredPatientFile sheet={patientSheet} branch={firstBranch} onText={onText} onCount={onCount} />
      )}
      {optionalSheets.length > 0 && (
        <div className="grid min-w-0 gap-1.5">
          <div className="grid min-w-0 gap-0.5">
            <p className="m-0 text-sm font-medium text-foreground">Berkas tambahan (opsional)</p>
            <p className={`${FIELD_HINT} m-0`}>Pilih hanya berkas yang perlu Anda bawa dari sistem lama.</p>
          </div>
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            {optionalSheets.map((s) => (
              <OptionalFileRow key={s.field} sheet={s} branch={firstBranch} onText={onText} onCount={onCount} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
