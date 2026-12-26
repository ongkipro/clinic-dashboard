"use client";
// What the browser found wrong with a form before it was sent, said under each field in our own words instead of the browser's bubble, which speaks the
// browser's language, names one field and is gone after some seconds. Mounted once per area (staff, console, sign-in); it listens to the
// `invalid` event, so every native field takes part. A picker (FormSelect, FormDatePicker, FormSegmented) has no native check: it hears CHECK_FIELDS and
// marks itself. The focus goes to the first of all of them in reading order. The server stays the judge.
import { useEffect } from "react";
import { flushSync } from "react-dom";
import { clearOfFoot } from "./foot-clear";
import { numberFault } from "./form-input";
import "./one-send"; // a page with raw buttons only has the guard too

export const CHECK_FIELDS = "check-fields";
type Checked = { type: string; validity: Partial<ValidityState>; validationMessage?: string; title?: string; minLength?: number; min?: string; max?: string; digits?: boolean; /** what is wrong with the number in it */ fault?: string | null };

/** One sentence for a refused native field. `label`: the words of its label. */
export function fieldMessage(f: Checked, label: string): string {
  const v = f.validity;
  if (v.customError) return f.validationMessage || "Periksa lagi isian ini.";
  if (v.valueMissing) {
    if (f.type === "checkbox") return "Centang dulu untuk melanjutkan.";
    if (f.type === "radio") return "Pilih salah satu.";
    if (f.type === "file") return "Pilih berkasnya dulu.";
    const name = label.replace(/\s*[*:]\s*$/, "").replace(/\s+/g, " ").trim();
    // a question or a long line is no name of a field
    if (!name || name.length > 40 || /[?.]/.test(name)) return "Bagian ini belum diisi.";
    return `Isi ${/^\p{Lu}\p{Ll}/u.test(name) ? name[0].toLowerCase() + name.slice(1) : name}.`;
  }
  if (v.badInput) return "Tulis angka saja.";
  if (v.typeMismatch) return f.type === "email" ? "Tulis alamat email yang lengkap, misalnya nama@contoh.id." : f.type === "url" ? "Tulis alamat lengkap, diawali https://." : "Periksa lagi isian ini.";
  // "huruf" for words, "karakter" for a code with digits and signs (WORDS.md 2)
  if (v.patternMismatch && f.fault) return f.fault;
  if (v.tooShort) return `Paling sedikit ${f.minLength} ${f.digits ? "angka" : f.type === "password" || /\b(kode|nomor|no|nik|referensi|kata sandi|rahasia)\b/i.test(label) ? "karakter" : "huruf"}.`;
  if (v.rangeUnderflow && /^\d+$/.test(f.min ?? "")) return `Paling sedikit ${f.min}.`;
  if (v.rangeOverflow && /^\d+$/.test(f.max ?? "")) return `Paling banyak ${f.max}.`;
  if (v.stepMismatch) return "Tulis angka bulat.";
  return f.title || "Periksa lagi isian ini.";
}

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const isControl = (e: unknown): e is Control => e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement;

function labelOf(el: Control): string {
  const own = el.getAttribute("aria-label");
  if (own) return own;
  const label = el.labels?.[0]?.cloneNode(true) as HTMLElement | undefined;
  label?.querySelectorAll("input, select, textarea, button, p, small").forEach((n) => n.remove());
  return label?.textContent ?? "";
}

type Said = { note: HTMLElement; undo: () => void };

export function FieldCheck() {
  useEffect(() => {
    const said = new Map<Control, Said>();
    const waiting = new Set<HTMLFormElement>();
    const clear = (el: Control) => {
      said.get(el)?.undo();
      said.delete(el);
    };
    // Radios of one name are one question: the first speaks for all, any of them answers it.
    const speaker = (el: Control): Control => (el instanceof HTMLInputElement && el.type === "radio" && el.form
      ? [...el.form.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.name === el.name) ?? el : el);

    const tell = (el: Control) => {
      clear(el);
      const note = document.createElement("p");
      note.id = `isi-${crypto.randomUUID()}`;
      note.className = "m-0 col-span-full basis-full text-xs text-destructive [overflow-wrap:anywhere]"; // as the line a picker draws
      note.dataset.slot = "field-check";
      note.textContent = fieldMessage({ type: el.type, validity: el.validity, validationMessage: el.validationMessage, title: el.title, minLength: "minLength" in el ? el.minLength : undefined,
        min: "min" in el ? el.min : undefined, max: "max" in el ? el.max : undefined, digits: /^digit/.test(el.dataset.lock ?? ""), fault: numberFault(el.value, el.dataset.lock) }, labelOf(el));
      const wrap = el.closest("label");
      const group = el.type === "radio" ? el.closest('fieldset, [role="radiogroup"], [role="group"]') : null;
      if (group) group.append(note);
      else if (wrap && ["checkbox", "radio"].includes(el.type)) wrap.after(note);
      else if (wrap) wrap.append(note);
      else (el.closest('[data-slot="input-group"]') ?? el).after(note);
      const before = { by: el.getAttribute("aria-describedby"), bad: el.getAttribute("aria-invalid") };
      el.setAttribute("aria-invalid", "true");
      el.setAttribute("aria-describedby", [note.id, before.by].filter(Boolean).join(" "));
      said.set(el, { note, undo: () => {
        note.remove();
        for (const [name, old] of [["aria-describedby", before.by], ["aria-invalid", before.bad]] as const) {
          if (old === null) el.removeAttribute(name);
          else el.setAttribute(name, old);
        }
      } });
    };

    const onInvalid = (e: Event) => {
      const el = e.target;
      if (!isControl(el) || !el.form) return;
      e.preventDefault(); // no bubble
      const form = el.form;
      tell(speaker(el));
      if (waiting.has(form)) return;
      waiting.add(form);
      flushSync(() => { form.dispatchEvent(new CustomEvent(CHECK_FIELDS)); }); // now, or the search below finds a later native field and not the empty picker before it
      // after the pickers have marked themselves, and after a closed part of the form has opened for its field
      requestAnimationFrame(() => {
        waiting.delete(form);
        const first = [...form.querySelectorAll<HTMLElement>('[aria-invalid="true"]')].find((x) => x.offsetParent !== null) ?? el;
        first.focus();
        first.scrollIntoView({ block: "nearest" });
        clearOfFoot(first);
      });
    };
    const onEdit = (e: Event) => {
      if (isControl(e.target)) clear(speaker(e.target));
      for (const el of said.keys()) if (!el.isConnected) clear(el); // a field that left the form takes its note along
    };
    const onReset = (e: Event) => {
      for (const el of said.keys()) if (el.form === e.target || !el.isConnected) clear(el);
    };
    // A wrong number is said when its field is left: it may be the reason why the button beside it cannot be pressed. After React has tidied the
    // value (window), and not between the two halves of a press, or the button would move away from under it.
    let down = false;
    const onDown = () => { down = true; };
    const onUp = () => { setTimeout(() => { down = false; }); };
    const afterPress = (then: () => void) => {
      if (down) window.addEventListener("pointerup", () => setTimeout(then), { once: true });
      else then();
    };
    const onLeave = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || !el.dataset.lock || el.readOnly) return;
      const say = () => { if (el.isConnected && !said.has(el) && el.validity.patternMismatch && numberFault(el.value, el.dataset.lock)) tell(el); };
      afterPress(say);
    };
    const onFocus = (e: Event) => {
      const el = e.target;
      if (el instanceof Element) afterPress(() => { if (el.isConnected) clearOfFoot(el); });
    };
    // A button beside the field can set a right value (Tambah jumlah): that is no typing, so nothing else would take the note away.
    const onPress = () => { setTimeout(() => { for (const el of said.keys()) if (el.validity.valid) clear(el); }); };
    window.addEventListener("click", onPress);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    window.addEventListener("focusout", onLeave);
    window.addEventListener("focusin", onFocus);
    document.addEventListener("invalid", onInvalid, true);
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    document.addEventListener("reset", onReset, true);
    return () => {
      window.removeEventListener("click", onPress);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("focusout", onLeave);
      window.removeEventListener("focusin", onFocus);
      document.removeEventListener("invalid", onInvalid, true);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      document.removeEventListener("reset", onReset, true);
      for (const el of said.keys()) clear(el);
    };
  }, []);
  return null;
}
