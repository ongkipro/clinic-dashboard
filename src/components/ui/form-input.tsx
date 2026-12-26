"use client";

import * as React from "react";
import { cn } from "cn";
import { notWhole, wholeOf } from "../../lib/form";
import { FIELD_HINT, FIELD_INPUT } from "./form-styles";

/**
 * Global input locking contract (shadcn/ui × Apple System):
 *
 * A number is never read as another one. What is typed or pasted stays as it is: "2.5" does not become 25, "100,5" not 1005, "-50000" not fifty
 * thousand. When the field is left (or Enter is pressed) a real whole number is tidied ("1.000" → 1000, "1.000.000,00" → 1000000); anything else is
 * refused in the field (WHOLE, ui/field-check.tsx), and by every server action.
 *
 * - "digits"        : a whole number (integer rupiah, qty, counts, ages, vitals); sent without thousands points.
 * - "rupiah"        : whole rupiah; keeps the thousands points that were typed ("250.000").
 * - "digitCode"     : 0–9 only, of a number that is a name and no amount (NIK, NIB, NPWP, authenticator code, trace, account number):
 *                     its points, spaces and dashes are taken out.
 * - "decimal"       : 0–9 with at most one decimal separator ('.' or ',') for fractional qty, dose, %, ICD-9-CM.
 * - "phone"         : 0–9, optional leading '+', spaces, and '-' (Indonesian phone / WhatsApp numbers).
 * - "letters"       : Unicode letters, spaces, and Indonesian person-name punctuation (. , ' -) only.
 *                     Blocks digits 0–9 and symbols (@#$%^&*=+ etc.) on pure person-name / occupation fields.
 * - "code"          : A–Z, a–z, 0–9, '-', '_', '/', '.' (structured IDs, batch, IHS, campaign/branch codes).
 * - "uppercaseCode" : A–Z, 0–9, '-', '_' auto-uppercased (promo codes like MEMBER10, catalog/branch codes).
 * - "batch"         : A–Z, 0–9, '.', '/', '-' auto-uppercased: the batch number on a package, exactly what the stock accepts.
 * - "slug"          : a–z, 0–9, '-' auto-lowercased (public site & service URL slugs).
 * - "hex"           : Optional leading '#' + 0–9, a–f, A–F (6-char accent color hex codes).
 * - "sha256"        : 0–9, a–f, A–F only (64-char SHA-256 hex digests).
 * - "none"          : Unrestricted number + character (explicit passthrough).
 */
export type InputLockMode =
  | "digits"
  | "digitCode"
  | "signedDigits"
  | "rupiah"
  | "decimal"
  | "phone"
  | "letters"
  | "code"
  | "uppercaseCode"
  | "batch"
  | "slug"
  | "hex"
  | "sha256"
  | "none";

// "-50000", "Rp -50.000", "−50.000" (the minus of our own amounts and of a sheet). "250.000,-" has its dash behind the amount: no minus.
const MINUS = /^\s*(?:Rp\.?\s*)?[-\u2212\u2013]/i;
const signed = (raw: string, clean: string) => (MINUS.test(raw) ? `-${clean}` : clean);
const isWhole = (lock: InputLockMode) => lock === "digits" || lock === "signedDigits" || lock === "rupiah";
const WHOLE = "(?:[0-9]+|[1-9][0-9]{0,2}(?:\\.[0-9]{3})+)";
const PATTERN: Partial<Record<InputLockMode, string>> = { digits: WHOLE, rupiah: WHOLE, signedDigits: `-?${WHOLE}`, decimal: "[^\\-]*" };

/** What is wrong with the number in a locked field, in one sentence; null when nothing is, or when nothing is typed. */
export function numberFault(value: string, lock: string | undefined): string | null {
  if (lock !== "signedDigits" && value.startsWith("-")) return ["digits", "rupiah", "decimal"].includes(lock ?? "") ? "Angka tidak boleh minus." : null;
  if (lock === "rupiah") return notWhole(value) ? "Tulis rupiah bulat tanpa sen, misalnya 250.000." : null;
  return (lock === "digits" || lock === "signedDigits") && (value === "-" || notWhole(value.replace(/^-/, ""))) ? "Tulis angka bulat, misalnya 2 atau 1.000." : null;
}

// Letters and marks around the number go ("Rp ", " pcs", ",-"), and spaces in it; a mark between two digits stays, else "1/2" would be 12.
const bare = (raw: string) => signed(raw, raw.replace(MINUS, "").replace(/^\s*Rp\.?/i, "").replace(/^[^\d.,]+/, "").replace(/,?\s*-+\s*$/, "").replace(/[^\d.,]+$/, "").replace(/\s+/g, ""));

/** A number that is finished: a paste, or the field is left. Zero cents go, the points of a true thousands group too in a "digits" field. */
export function settled(value: string, lock: InputLockMode): string {
  if (!isWhole(lock)) return value;
  const sign = value.startsWith("-") ? "-" : "";
  let n = value.slice(sign.length).replace(/[.,]+$/, "").replace(/,0{1,2}$/, "").replace(/^([1-9]\d{3,})\.0{1,2}$/, "$1");
  if (/^[1-9]\d{0,2}(?:,\d{3}){2,}$/.test(n)) n = n.replaceAll(",", ""); // "1,000,000" from a sheet; "1,000" alone could be one with decimals
  if (lock !== "rupiah" && !Number.isNaN(wholeOf(n))) n = n.replaceAll(".", "");
  return sign + n;
}

const LETTER_CHAR_RE = /[\p{L} .,'-]/u;

export function sanitizeLockedInput(raw: string, lock: InputLockMode): string {
  if (!raw || lock === "none") return raw;
  switch (lock) {
    case "digits":
    case "signedDigits":
    case "rupiah":
      return bare(raw);
    case "digitCode":
      return raw.replace(/\D+/g, "");
    case "decimal": {
      let seenSep = false;
      let out = "";
      for (const ch of raw) {
        if (ch >= "0" && ch <= "9") {
          out += ch;
        } else if ((ch === "." || ch === ",") && !seenSep) {
          seenSep = true;
          out += ch;
        }
      }
      return signed(raw, out);
    }
    case "phone": {
      let out = "";
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if ((ch >= "0" && ch <= "9") || ch === " " || ch === "-") {
          out += ch;
        } else if (ch === "+" && out.length === 0) {
          out += ch;
        }
      }
      return out;
    }
    case "letters": {
      let out = "";
      for (const ch of raw) {
        if (LETTER_CHAR_RE.test(ch)) out += ch;
      }
      return out;
    }
    case "code":
      return raw.replace(/[^A-Za-z0-9\-_/.]+/g, "");
    case "uppercaseCode":
      return raw.toUpperCase().replace(/[^A-Z0-9\-_]+/g, "");
    case "batch":
      return raw.toUpperCase().replace(/[^A-Z0-9./-]+/g, "");
    case "slug":
      return raw.toLowerCase().replace(/[^a-z0-9-]+/g, "");
    case "hex": {
      const hasHash = raw.startsWith("#");
      const body = raw.replace(/[^0-9a-fA-F]+/g, "").slice(0, 6);
      return hasHash ? `#${body}` : body;
    }
    case "sha256":
      return raw.replace(/[^0-9a-fA-F]+/g, "").slice(0, 64);
  }
}

export function isAllowedLockKey(key: string, currentValue: string, selectionStart: number | null, selectionEnd: number | null, lock: InputLockMode): boolean {
  if (lock === "none") return true;
  // Allow control/navigation/IME keys (length > 1)
  if (key.length > 1) return true;

  if (key === "-" && (isWhole(lock) || lock === "decimal")) {
    const start = selectionStart ?? 0;
    const end = selectionEnd ?? start;
    const remaining = currentValue.slice(0, start) + currentValue.slice(end);
    return start === 0 && !remaining.includes("-");
  }

  switch (lock) {
    case "digitCode":
      return key >= "0" && key <= "9";
    // The point and the comma are seen: a key that does nothing would leave "25" of "2.5".
    case "digits":
    case "signedDigits":
    case "rupiah":
      return (key >= "0" && key <= "9") || key === "." || key === ",";
    case "decimal": {
      if (key >= "0" && key <= "9") return true;
      if (key === "." || key === ",") {
        // Allow separator if none exists outside the currently selected range
        const start = selectionStart ?? currentValue.length;
        const end = selectionEnd ?? start;
        const remaining = currentValue.slice(0, start) + currentValue.slice(end);
        return !remaining.includes(".") && !remaining.includes(",");
      }
      return false;
    }
    case "phone": {
      if ((key >= "0" && key <= "9") || key === " " || key === "-") return true;
      if (key === "+") {
        const start = selectionStart ?? 0;
        const end = selectionEnd ?? start;
        const remaining = currentValue.slice(0, start) + currentValue.slice(end);
        return start === 0 && !remaining.includes("+");
      }
      return false;
    }
    case "letters":
      return LETTER_CHAR_RE.test(key);
    case "code":
      return /[A-Za-z0-9\-_/.]/.test(key);
    case "uppercaseCode":
      return /[A-Za-z0-9\-_]/.test(key);
    case "batch":
      return /[A-Za-z0-9./-]/.test(key);
    case "slug":
      return /[A-Za-z0-9-]/.test(key);
    case "hex": {
      if (/[0-9a-fA-F]/.test(key)) return true;
      if (key === "#") {
        const start = selectionStart ?? 0;
        return start === 0 && !currentValue.includes("#");
      }
      return false;
    }
    case "sha256":
      return /[0-9a-fA-F]/.test(key);
  }
}

function defaultInputMode(lock: InputLockMode): React.HTMLAttributes<HTMLInputElement>["inputMode"] {
  switch (lock) {
    case "digits":
    case "digitCode":
    case "signedDigits":
    case "rupiah":
      return "numeric";
    case "decimal":
      return "decimal";
    case "phone":
      return "tel";
    default:
      return undefined;
  }
}

// Display only (system review L-UX4-D §3.1, UX4D-18; UI-6): from four digits on, a line under a money input repeats the typed amount as
// "Rp120.000". The posted value, the lock and the server's parsers are unchanged; no line under what is no whole amount.
const IDR = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export function rupiahPreview(raw: string): string | null {
  const n = wholeOf(raw);
  return n >= 1000 ? IDR.format(n).replace(/\s/g, "") : null;
}

/** Puts a value in the input as if it was typed, so the state of the page and the form hear it. */
function put(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export type FormInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & {
  lock?: InputLockMode;
  type?: "text" | "tel" | "email" | "password" | "search" | "url";
  unstyled?: boolean;
  /** "rupiah": the amount line under the input (display only; linked by aria-describedby, no live region). */
  preview?: "rupiah";
};

export const FormInput = React.forwardRef<HTMLInputElement, FormInputProps>(function FormInput(
  { lock = "none", type = "text", unstyled = false, preview, className, inputMode, onChange, onKeyDown, onBlur, maxLength, ...rest },
  ref,
) {
  // The browser cuts a paste at maxlength before the spaces and dots are taken out: "123 456" of an authenticator lost its last digit. So the digit locks count
  // here, after the cleaning (AU-people-settings-18).
  const ownMax = lock === "digits" || lock === "signedDigits" || lock === "digitCode" ? maxLength : undefined;
  // A page that keeps a number (`value={2}`) would write 2 back over "2." and make 25 of the next key. What is typed stands here until the field is
  // left, and longer when it is refused; the page keeps its last number meanwhile, and a new number of its own (a + button) comes first.
  const counts = typeof rest.value === "number";
  const [draft, setDraft] = React.useState<{ text: string; at?: unknown } | null>(null);
  const shown = counts && draft && (draft.at === undefined || draft.at === rest.value) ? { value: draft.text } : {};
  const settle = (el: HTMLInputElement) => {
    const done = settled(el.value, lock);
    if (done !== el.value) put(el, done);
  };
  // preview: what the user typed (null: the input still shows its value or defaultValue); a form reset (React resets the form after
  // its action) returns to null unless the form stops the reset. Listened for from the first edit, the only time it can differ.
  const [typed, setTyped] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<HTMLFormElement | null>(null);
  const previewId = React.useId();
  React.useEffect(() => {
    if (!form) return;
    const onReset = (e: Event) => setTimeout(() => { if (!e.defaultPrevented) setTyped(null); });
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [form]);
  const amount = preview === "rupiah" ? rupiahPreview(String(rest.value ?? typed ?? rest.defaultValue ?? "")) : null;
  const describedBy = [rest["aria-describedby"], amount ? previewId : undefined].filter(Boolean).join(" ") || undefined;

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    if (lock !== "none" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (!isAllowedLockKey(e.key, el.value, start, end, lock)) {
        e.preventDefault();
        return;
      }
      if (ownMax !== undefined && e.key >= "0" && e.key <= "9" && start === end && /^-?\d*$/.test(el.value) && el.value.length >= ownMax) {
        e.preventDefault();
        return;
      }
    }
    if (e.key === "Enter") settle(e.currentTarget); // it may send the form
    onKeyDown?.(e);
  };

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (e) => {
    if (lock !== "none") {
      const el = e.currentTarget;
      const raw = el.value;
      const { inputType = "", data } = e.nativeEvent as InputEvent;
      const byKey = /^(insertComposition|delete)/.test(inputType) || (inputType === "insertText" && (data ?? "").length < 2);
      const kept = sanitizeLockedInput(raw, lock);
      const done = byKey ? kept : settled(kept, lock);
      const clean = /^-?\d*$/.test(done) ? done.slice(0, ownMax) : done;
      if (clean !== raw) {
        const prevPos = el.selectionStart;
        const nextPos = prevPos !== null ? sanitizeLockedInput(raw.slice(0, prevPos), lock).length : null;
        el.value = clean;
        if (nextPos !== null) {
          try {
            el.setSelectionRange(nextPos, nextPos);
          } catch {
            // Input types that disallow selectionRange (e.g. email) safely ignore cursor restoration.
          }
        }
      }
    }
    if (preview) {
      setTyped(e.currentTarget.value);
      setForm(e.currentTarget.form);
    }
    if (counts) {
      setDraft({ text: e.currentTarget.value });
      if (numberFault(e.currentTarget.value, lock)) return;
    }
    onChange?.(e);
  };

  const handleBlur: React.FocusEventHandler<HTMLInputElement> = (e) => {
    const el = e.currentTarget;
    settle(el);
    if (draft) setDraft(numberFault(el.value, lock) ? { text: el.value, at: rest.value } : null);
    onBlur?.(e);
  };

  const resolvedInputMode = inputMode ?? defaultInputMode(lock);

  const input = (
    <input
      ref={ref}
      type={type}
      inputMode={resolvedInputMode}
      data-slot="form-input"
      maxLength={ownMax === undefined ? maxLength : undefined}
      data-lock={lock === "none" ? undefined : lock}
      pattern={PATTERN[lock]}
      onKeyDown={handleKeyDown}
      onChange={handleChange}
      onBlur={handleBlur}
      className={unstyled ? className : cn(FIELD_INPUT, className)}
      {...rest}
      {...shown}
      aria-describedby={describedBy}
    />
  );
  if (!preview) return input;
  return (
    <>
      {input}
      {amount && <p id={previewId} data-slot="rupiah-preview" className={cn(FIELD_HINT, "tabular-nums")}>{amount}</p>}
    </>
  );
});
