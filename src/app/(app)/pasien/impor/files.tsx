"use client";
// The CSV files of Impor Pasien (owner question 20). A file is read in the browser into a hidden field, so it stays chosen after a
// refusal; each has its own template. Any one file is enough: a patient may have come with an earlier import.
import { Download, FileText, Upload, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT } from "../../../../components/ui/form-styles";
import { OPENING_SHEETS, type OpeningSheet, templateOf } from "../../../../modules/import/opening-sheet";
import { nameHeadings, strangeHeadings, usedHeadings } from "../../../../modules/import/sheet";

const TOUCH_BTN = "[@media(pointer:coarse)]:min-h-[44px]";

export type StrangeHeading = { at: number; heading: string; near: string | null };

function countDataLines(text: string): number {
  if (!text) return 0;
  return Math.max(text.split(/\r?\n/).filter((x) => x.replace(/[,;\t\s]/g, "")).length - 1, 0);
}

function columnSummary(sheet: OpeningSheet): string {
  return sheet.columns.map((c) => (sheet.required.includes(c) ? c : `${c} (boleh kosong)`)).join(", ");
}

export function UnknownHeadings({
  strange,
  columns,
  usedInFile,
  choices,
  onPick,
}: {
  strange: readonly StrangeHeading[];
  columns: readonly string[];
  usedInFile: ReadonlySet<string>;
  choices: Readonly<Record<number, string>>;
  onPick: (at: number, value: string) => void;
}) {
  if (strange.length === 0) return null;
  return (
    <div className="grid min-w-0 gap-3 border-t border-border pt-3">
      <div className="grid min-w-0 gap-0.5">
        <p className="m-0 text-sm font-medium text-foreground">Judul kolom yang belum dikenal</p>
        <p className={`${FIELD_HINT} m-0`}>Pilih isi tiap kolom ini. Kolom yang tidak diperlukan pilih Abaikan kolom ini.</p>
      </div>
      <div className="grid min-w-0 gap-3 @min-[36rem]:grid-cols-2">
        {strange.map((h) => {
          const picked = choices[h.at] ?? "";
          const taken = new Set(Object.entries(choices).filter(([k, v]) => Number(k) !== h.at && v !== "").map(([, v]) => v));
          const available = columns.filter((col) => !usedInFile.has(col) && !taken.has(col));
          const label = h.heading ? `Kolom "${h.heading}"` : `Kolom ke-${h.at + 1} (tanpa judul)`;
          const help = h.near && picked === h.near ? "Usulan dari judulnya. Periksa dulu." : undefined;
          return (
            <Field key={h.at} label={label} help={help}>
              {(c) => (
                <FormSelect {...c} value={picked} onChange={(e) => onPick(h.at, e.target.value)}>
                  <option value="">Pilih isinya</option>
                  {available.map((col) => <option key={col} value={col}>{col}</option>)}
                  <option value={`abaikan_${h.at + 1}`}>Abaikan kolom ini</option>
                </FormSelect>
              )}
            </Field>
          );
        })}
      </div>
    </div>
  );
}

function useSheetFile(sheet: OpeningSheet, onText: () => void, onCount: (d: number) => void) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [n, setN] = useState(0); // a new file input after Kosongkan: a file input cannot be emptied by its value
  const strange = text ? strangeHeadings(text, sheet.columns) : [];
  const usedInFile = text ? usedHeadings(text, sheet.columns) : new Set<string>();
  const posted = text ? nameHeadings(text, choices) : "";

  const update = (nextText: string, nextName: string) => {
    const nextStrange = nextText ? strangeHeadings(nextText, sheet.columns) : [];
    const nextChoices: Record<number, string> = {};
    for (const h of nextStrange) if (h.near) nextChoices[h.at] = h.near;
    setText(nextText);
    setFileName(nextName);
    setChoices(nextChoices);
    onCount(Number(nextText !== "") - Number(text !== ""));
    onText();
  };
  const pick = (at: number, value: string) => {
    setChoices((cur) => ({ ...cur, [at]: value }));
    onText();
  };
  const clear = () => {
    update("", "");
    setN((x) => x + 1);
  };

  return { posted, fileName, n, lines: countDataLines(text), strange, usedInFile, choices, update, pick, clear };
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
  const f = useSheetFile(sheet, onText, onCount);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="grid min-w-0 content-start gap-3 rounded-lg border border-border bg-muted/25 p-4">
      <input type="hidden" name={sheet.field} value={f.posted} />
      <Field label={`Berkas ${sheet.label}`} help={sheet.note}>
        {(c) => (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              key={f.n}
              {...c}
              type="file"
              accept=".csv,text/csv,.txt"
              tabIndex={-1}
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) f.update(await file.text(), file.name);
              }}
            />
            <Button type="button" variant="outline" size="sm" className={TOUCH_BTN} onClick={() => inputRef.current?.click()}>
              <Upload aria-hidden="true" />
              {f.fileName ? "Ganti Berkas" : "Pilih Berkas"}
              <span className="sr-only">{` ${sheet.label}`}</span>
            </Button>
            <Button asChild variant="ghost" size="sm" className={TOUCH_BTN}>
              <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(templateOf(sheet, branch))}`} download={sheet.file} className="no-underline">
                <Download aria-hidden="true" />
                Unduh Templat
                <span className="sr-only">{` ${sheet.label}`}</span>
              </a>
            </Button>
            {f.fileName && (
              <Button type="button" variant="ghost" size="sm" className={TOUCH_BTN} onClick={f.clear}>
                <X aria-hidden="true" />
                Kosongkan
                <span className="sr-only">{` ${sheet.label}`}</span>
              </Button>
            )}
          </div>
        )}
      </Field>
      {f.fileName ? (
        <div role="status" className="flex min-w-0 items-center gap-2 text-sm text-foreground">
          <FileText aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 truncate font-medium">{f.fileName}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{`(${f.lines} baris dibaca)`}</span>
        </div>
      ) : (
        <p className="m-0 text-xs text-muted-foreground">Belum ada berkas yang dipilih.</p>
      )}
      <UnknownHeadings strange={f.strange} columns={sheet.columns} usedInFile={f.usedInFile} choices={f.choices} onPick={f.pick} />
      <Disclosure summary="Judul kolom">
        <p className={`${FIELD_HINT} m-0 pt-1 [overflow-wrap:anywhere]`}>{columnSummary(sheet)}</p>
      </Disclosure>
    </div>
  );
}

function OptionalFileRow({ sheet, branch, onText, onCount }: { sheet: OpeningSheet; branch?: string; onText: () => void; onCount: (d: number) => void }) {
  const f = useSheetFile(sheet, onText, onCount);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  return (
    <div className="grid min-w-0 gap-2 px-4 py-3">
      <input type="hidden" name={sheet.field} value={f.posted} />
      <input
        ref={inputRef}
        key={f.n}
        id={inputId}
        type="file"
        accept=".csv,text/csv,.txt"
        tabIndex={-1}
        className="sr-only"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) f.update(await file.text(), file.name);
        }}
      />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-[1_1_14rem] gap-0.5">
          <label htmlFor={inputId} className="cursor-pointer text-sm font-medium text-foreground [overflow-wrap:anywhere]">
            {sheet.label}
          </label>
          <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{sheet.note}</p>
          {f.fileName && (
            <div role="status" className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-foreground">
              <FileText aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <span className="min-w-0 truncate font-medium">{f.fileName}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">{`(${f.lines} baris)`}</span>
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
            {f.fileName ? "Ganti Berkas" : "Pilih Berkas"}
            <span className="sr-only">{` ${sheet.label}`}</span>
          </Button>
          {f.fileName && (
            <Button type="button" variant="ghost" size="sm" className={TOUCH_BTN} onClick={f.clear}>
              <X aria-hidden="true" />
              Kosongkan
              <span className="sr-only">{` ${sheet.label}`}</span>
            </Button>
          )}
        </div>
      </div>
      <UnknownHeadings strange={f.strange} columns={sheet.columns} usedInFile={f.usedInFile} choices={f.choices} onPick={f.pick} />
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
