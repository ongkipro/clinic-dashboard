"use client";

import * as React from "react";
import { cn } from "cn";
import { FIELD_HINT, FIELD_INPUT } from "./form-styles";

/**
 * Global input locking contract (shadcn/ui × Apple System):
 *
 * - "digits"        : 0–9 only (integer rupiah, qty, counts, ages, NIK, NIB, NPWP, TOTP, trace, vitals).
 *                     Blocks e/E/+/- and all letters/symbols; eliminates browser number-input quirks.
 * - "rupiah"        : 0–9 and '.' (rupiah amounts where users may paste thousand-dot strings like 250.000).
 * - "decimal"       : 0–9 with at most one decimal separator ('.' or ',') for fractional qty, dose, %, ICD-9-CM.
 * - "phone"         : 0–9, optional leading '+', spaces, and '-' (Indonesian phone / WhatsApp numbers).
 * - "letters"       : Unicode letters, spaces, and Indonesian person-name punctuation (. , ' -) only.
 *                     Blocks digits 0–9 and symbols (@#$%^&*=+ etc.) on pure person-name / occupation fields.
 * - "code"          : A–Z, a–z, 0–9, '-', '_', '/', '.' (structured IDs, batch, IHS, campaign/branch codes).
 * - "uppercaseCode" : A–Z, 0–9, '-', '_' auto-uppercased (promo codes like MEMBER10, catalog/branch codes).
 * - "slug"          : a–z, 0–9, '-' auto-lowercased (public site & service URL slugs).
 * - "hex"           : Optional leading '#' + 0–9, a–f, A–F (6-char accent color hex codes).
 * - "sha256"        : 0–9, a–f, A–F only (64-char SHA-256 hex digests).
 * - "none"          : Unrestricted number + character (explicit passthrough).
 */
export type InputLockMode =
  | "digits"
  | "signedDigits"
  | "rupiah"
  | "decimal"
  | "phone"
  | "letters"
  | "code"
  | "uppercaseCode"
  | "slug"
  | "hex"
  | "sha256"
  | "none";

// A pasted amount may carry cents ("1.000.000,00" from a bank statement or a sheet). Dropping only the comma would make it a hundred times
// more, so the cents go with it; "1,000,000" has three digits after its last comma and keeps them.
const withoutCents = (raw: string) => raw.replace(/,\d{1,2}(?=\D*$)/, "");

const LETTER_CHAR_RE = /[\p{L} .,'-]/u;

export function sanitizeLockedInput(raw: string, lock: InputLockMode): string {
  if (!raw || lock === "none") return raw;
  switch (lock) {
    case "digits":
      return withoutCents(raw).replace(/\D+/g, "");
    case "signedDigits": {
      const neg = raw.trimStart().startsWith("-");
      const body = withoutCents(raw).replace(/\D+/g, "");
      return neg ? `-${body}` : body;
    }
    case "rupiah":
      return withoutCents(raw).replace(/[^\d.]+/g, "");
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
      return out;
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

  switch (lock) {
    case "digits":
      return key >= "0" && key <= "9";
    case "signedDigits": {
      if (key >= "0" && key <= "9") return true;
      if (key === "-") {
        const start = selectionStart ?? 0;
        const end = selectionEnd ?? start;
        const remaining = currentValue.slice(0, start) + currentValue.slice(end);
        return start === 0 && !remaining.includes("-");
      }
      return false;
    }
    case "rupiah":
      return (key >= "0" && key <= "9") || key === ".";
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
// "Rp120.000". The posted value, the lock and the server's parsers are unchanged; the line reads the digits only ("250.000" is 250000).
const IDR = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export function rupiahPreview(raw: string): string | null {
  const digits = raw.replace(/\D+/g, "").replace(/^0+/, "");
  return digits.length >= 4 ? IDR.format(BigInt(digits)).replace(/\s/g, "") : null;
}

export type FormInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & {
  lock?: InputLockMode;
  type?: "text" | "tel" | "email" | "password" | "search" | "url";
  unstyled?: boolean;
  /** "rupiah": the amount line under the input (display only; linked by aria-describedby, no live region). */
  preview?: "rupiah";
};

export const FormInput = React.forwardRef<HTMLInputElement, FormInputProps>(function FormInput(
  { lock = "none", type = "text", unstyled = false, preview, className, inputMode, onChange, onKeyDown, ...rest },
  ref,
) {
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
    }
    onKeyDown?.(e);
  };

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (e) => {
    if (lock !== "none") {
      const el = e.currentTarget;
      const raw = el.value;
      const clean = sanitizeLockedInput(raw, lock);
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
    onChange?.(e);
  };

  const resolvedInputMode = inputMode ?? defaultInputMode(lock);

  const input = (
    <input
      ref={ref}
      type={type}
      inputMode={resolvedInputMode}
      data-slot="form-input"
      data-lock={lock === "none" ? undefined : lock}
      onKeyDown={handleKeyDown}
      onChange={handleChange}
      className={unstyled ? className : cn(FIELD_INPUT, className)}
      {...rest}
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
