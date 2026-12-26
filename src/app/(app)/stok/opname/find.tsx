"use client";
// The search of Hitung Stok (0388): a name typed, or a barcode a scanner types, both ended by Enter. A barcode counts only whole; a name when one item has it.
import { useState } from "react";
import { FormInput } from "../../../../components/ui/form-input";
import { FIELD_HINT } from "../../../../components/ui/form-styles";

export function findByCode<T extends { name: string; barcode?: string }>(items: T[], text: string): T | null {
  const q = text.trim().toLocaleLowerCase("id");
  if (!q) return null;
  const code = items.find((i) => i.barcode?.toLocaleLowerCase("id") === q);
  if (code) return code;
  const named = items.filter((i) => i.name.toLocaleLowerCase("id").includes(q));
  return named.length === 1 ? named[0] : null;
}

/** `find` acts on the match and answers what it did, or null. The box is emptied after a match, ready for the next one. */
export function FindBox({ label, find }: { label: string; find: (text: string) => string | null }) {
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  return (
    <div className="grid min-w-0 gap-1">
      <FormInput type="search" aria-label={label} placeholder={label} value={text} onChange={(e) => setText(e.target.value)} className="min-[700px]:max-w-96"
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault(); // never sends the form it stands in
          const done = find(text);
          setSaid(done ?? (text.trim() ? "Tidak ada satu item yang cocok. Tulis nama lebih lengkap atau pindai lagi." : ""));
          if (done) setText("");
        }} />
      <p role="status" className={`${FIELD_HINT} empty:hidden`}>{said}</p>
    </div>
  );
}

/** On an open count: goes to the first line of the item that is still empty, else to its first line. */
export function CountFind({ lines }: { lines: { line: string; name: string; barcode?: string }[] }) {
  const items = [...new Map(lines.map((l) => [`${l.name}|${l.barcode ?? ""}`, l])).values()];
  return <FindBox label="Cari item atau pindai barcode" find={(text) => {
    const hit = findByCode(items, text);
    if (!hit) return null;
    const boxes = lines.filter((l) => l.name === hit.name && l.barcode === hit.barcode).map((l) => document.querySelector<HTMLInputElement>(`input[name="c:${l.line}"]`)).filter((b) => b !== null);
    const to = boxes.find((b) => b.value === "") ?? boxes[0];
    if (!to) return null;
    to.focus();
    return `${hit.name}, isi jumlahnya.`;
  }} />;
}
