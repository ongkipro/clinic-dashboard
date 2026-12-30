"use client";

import * as React from "react";
import { cn } from "cn";
import { CheckIcon, ChevronDownIcon, ChevronsUpDownIcon, SearchIcon, XIcon } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./command";
import { PickerSheet } from "./picker-sheet";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "./select";
import { CHECK_FIELDS } from "./field-check";
import { onFormReset } from "./form-reset";
import { useIsPhone } from "./use-mobile";

export type FormSelectOption = {
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  group?: string;
  keywords?: string;
};

const EMPTY_SENTINEL = "__clinic_empty__";

export function encodeSelectValue(v: string): string {
  return v === "" ? EMPTY_SENTINEL : v;
}

export function decodeSelectValue(v: string): string {
  return v === EMPTY_SENTINEL ? "" : v;
}

function flattenText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return flattenText(node.props.children);
  }
  return "";
}

type ParsedOptions = {
  items: FormSelectOption[];
  placeholder?: string;
};

export function parseFormSelectOptions(
  explicit: FormSelectOption[] | undefined,
  children: React.ReactNode,
): ParsedOptions {
  if (explicit) {
    let placeholder: string | undefined;
    const items: FormSelectOption[] = [];
    for (const o of explicit) {
      if (o.value === "" && o.disabled) {
        if (!placeholder) placeholder = o.label;
        continue;
      }
      items.push(o);
    }
    return { items, placeholder };
  }

  const items: FormSelectOption[] = [];
  let placeholder: string | undefined;

  const walk = (nodes: React.ReactNode, group?: string) => {
    React.Children.forEach(nodes, (child) => {
      if (!React.isValidElement(child)) return;
      if (child.type === React.Fragment) {
        walk((child.props as { children?: React.ReactNode }).children, group);
        return;
      }
      if (child.type === "optgroup") {
        const p = child.props as { label?: string; children?: React.ReactNode };
        walk(p.children, p.label);
        return;
      }
      if (child.type === "option") {
        const p = child.props as {
          value?: string | number;
          disabled?: boolean;
          "data-keywords"?: string;
          children?: React.ReactNode;
        };
        const label = flattenText(p.children).trim();
        const value = p.value !== undefined ? String(p.value) : label;
        const disabled = Boolean(p.disabled);
        if (value === "" && disabled) {
          if (!placeholder && label) placeholder = label;
          return;
        }
        items.push({ value, label: label || value, disabled, group, ...(p["data-keywords"] && { keywords: p["data-keywords"] }) });
      }
    });
  };

  walk(children);
  return { items, placeholder };
}

/** The one option whose keyword (a barcode) is exactly what was typed. A scanner types it and presses Enter. */
export function exactKeyword(items: FormSelectOption[], query: string): FormSelectOption | null {
  const q = query.trim().toLocaleLowerCase("id");
  const hits = q ? items.filter((o) => !o.disabled && o.keywords?.toLocaleLowerCase("id") === q) : [];
  return hits.length === 1 ? hits[0] : null;
}

function resolveLabelForTrigger(el: HTMLButtonElement | null): string | null {
  if (!el) return null;
  const ariaLabel = el.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;
  if (el.id) {
    const lbl = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`);
    const txt = lbl?.textContent?.trim();
    if (txt) return txt;
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const clone = wrapping.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("button, input, select, textarea, [data-slot='form-select-wrapper']").forEach((n) => n.remove());
    const txt = clone.textContent?.trim();
    if (txt) return txt;
  }
  return null;
}

export type FormSelectProps = {
  id?: string;
  name?: string;
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  onValueChange?: (value: string) => void;
  onChange?: React.ChangeEventHandler<HTMLSelectElement>;
  options?: FormSelectOption[];
  children?: React.ReactNode;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  sheetTitle?: string;
  searchable?: boolean | "auto";
  clinical?: boolean;
  required?: boolean;
  /** Copy shown when a required field is left empty (default "Pilih salah satu opsi."). */
  requiredMessage?: string;
  disabled?: boolean;
  className?: string;
  wrapperClassName?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling";
};

function toScalar(v: string | number | readonly string[] | undefined): string | undefined {
  if (v === undefined) return undefined;
  if (Array.isArray(v)) return v[0] !== undefined ? String(v[0]) : "";
  return String(v);
}

function groupOptions(items: FormSelectOption[]): { group: string | undefined; items: FormSelectOption[] }[] {
  const buckets: { group: string | undefined; items: FormSelectOption[] }[] = [];
  for (const item of items) {
    const last = buckets[buckets.length - 1];
    if (last && last.group === item.group) {
      last.items.push(item);
    } else {
      buckets.push({ group: item.group, items: [item] });
    }
  }
  return buckets;
}

export function FormSelect({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  onChange,
  options,
  children,
  placeholder,
  searchPlaceholder = "Cari pilihan…",
  emptyText = "Tidak ditemukan.",
  sheetTitle,
  searchable = "auto",
  clinical = false,
  required = false,
  requiredMessage = "Pilih salah satu opsi.",
  disabled = false,
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: FormSelectProps) {
  const isMobile = useIsPhone();
  const listboxId = React.useId();
  const errorId = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [autoSheetTitle, setAutoSheetTitle] = React.useState<string | null>(null);
  const [requiredInvalid, setRequiredInvalid] = React.useState(false);

  const parsed = React.useMemo(() => parseFormSelectOptions(options, children), [options, children]);
  const items = parsed.items;
  // A placeholder, given as a prop or as a disabled empty option, leaves nothing chosen: the first option is never sent unseen.
  const lead = placeholder ?? parsed.placeholder;
  const effectivePlaceholder = lead ?? "Pilih…";

  const controlledScalar = toScalar(value);
  const defaultScalar = toScalar(defaultValue);
  const isControlled = controlledScalar !== undefined;

  const initialUncontrolled = React.useMemo(() => {
    if (defaultScalar !== undefined) return defaultScalar;
    if (lead) return "";
    return items.find((o) => !o.disabled)?.value ?? "";
  }, [defaultScalar, lead, items]);

  // null follows the current defaultValue, as a native field follows its default until the user changes it; a form reset
  // returns to null. React resets a form after every action in the commit that carries the refreshed defaults, before this
  // component's reset listener is re-subscribed, so a reset to a captured default would show the previous stored value.
  const [internalValue, setInternalValue] = React.useState<string | null>(null);
  const resetEvent = React.useRef<Event | null>(null);

  const rawValue = isControlled ? controlledScalar : internalValue ?? initialUncontrolled;
  const hasMatch = items.some((o) => o.value === rawValue);
  const resolvedValue = React.useMemo(() => {
    if (isControlled) return rawValue;
    if (rawValue === "" && (lead || items.some((o) => o.value === ""))) return "";
    if (hasMatch) return rawValue;
    if (defaultScalar !== undefined && items.some((o) => o.value === defaultScalar)) return defaultScalar;
    if (lead) return "";
    return items.find((o) => !o.disabled)?.value ?? "";
  }, [isControlled, rawValue, hasMatch, defaultScalar, lead, items]);

  const selectedOption = items.find((o) => o.value === resolvedValue);
  const hasEmptyOption = items.some((o) => o.value === "" && !o.disabled);
  const useSearch = searchable === true || (searchable === "auto" && items.length > 10);

  // Sync native <form> reset and client-side required guard
  React.useEffect(() => {
    const form = triggerRef.current?.closest("form");
    if (!form) return;

    // Radix Select resets itself too, to the value it had at mount, through onValueChange. A controlled picker took that as a pick
    // on every reset, and an uncontrolled one whenever Radix's listener ran after this one (an Activity reconnect, Back, re-adds it):
    // a save then wrote the mount value back. A capture listener on the document runs before every listener on the form and keeps
    // the reset event; a pick that arrives while it is still being dispatched (eventPhase not NONE) is that reset, not the user,
    // whether React's form reset or a reset button fired it.
    const doc = form.ownerDocument;
    const onResetStart = (e: Event) => {
      if (e.target === form) resetEvent.current = e;
    };
    const offReset = onFormReset(form, () => {
      if (!isControlled) setInternalValue(null);
      setRequiredInvalid(false);
    });

    const onSubmit = (e: SubmitEvent) => {
      if (required && !disabled && resolvedValue === "") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRequiredInvalid(true);
        triggerRef.current?.focus();
      }
    };

    doc.addEventListener("reset", onResetStart, true);
    const onCheck = () => { if (required && !disabled && resolvedValue === "") setRequiredInvalid(true); };
    form.addEventListener("submit", onSubmit, true);
    form.addEventListener(CHECK_FIELDS, onCheck);
    return () => {
      doc.removeEventListener("reset", onResetStart, true);
      offReset();
      form.removeEventListener("submit", onSubmit, true);
      form.removeEventListener(CHECK_FIELDS, onCheck);
    };
  }, [isControlled, required, disabled, resolvedValue]);

  const handleSelect = React.useCallback(
    (next: string) => {
      if (resetEvent.current && resetEvent.current.eventPhase !== Event.NONE) return; // Radix's own reset, not a pick (see the reset effect)
      if (!isControlled) setInternalValue(next);
      setRequiredInvalid(false);
      onValueChange?.(next);
      if (onChange) {
        const synthetic = {
          target: { value: next, name: name ?? "" },
          currentTarget: { value: next, name: name ?? "" },
        } as unknown as React.ChangeEvent<HTMLSelectElement>;
        onChange(synthetic);
      }
      setOpen(false);
      setQuery("");
    },
    [isControlled, onValueChange, onChange, name],
  );

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const hit = e.key === "Enter" ? exactKeyword(items, e.currentTarget.value) : null;
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    handleSelect(hit.value);
  };

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (nextOpen && isMobile && !sheetTitle) {
        setAutoSheetTitle(resolveLabelForTrigger(triggerRef.current));
      }
      setOpen(nextOpen);
      if (!nextOpen) setQuery("");
    },
    [isMobile, sheetTitle],
  );

  const isInvalid = Boolean(
    requiredInvalid || (ariaInvalid !== undefined && ariaInvalid !== false && ariaInvalid !== "false"),
  );
  // "Pilih cabang" on a field that must be filled is not a value yet, so it looks like one that is still open.
  const unset = !selectedOption || (required && resolvedValue === "");
  const displayLabel = selectedOption ? selectedOption.label : effectivePlaceholder;
  const triggerBaseClass = cn(
    clinical ? "min-h-[var(--target-clinical)]" : "min-h-[var(--target)]",
    "flex w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-left text-[length:var(--control-text)] leading-5 text-foreground shadow-xs transition-[border-color,box-shadow,background-color] outline-none select-none hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none aria-invalid:border-destructive data-placeholder:text-muted-foreground",
    className,
  );

  const hiddenInput = name ? (
    <input type="hidden" name={name} value={resolvedValue} disabled={disabled} />
  ) : null;

  const describedBy = requiredInvalid ? [errorId, ariaDescribedBy].filter(Boolean).join(" ") : ariaDescribedBy;
  const invalidNote = requiredInvalid ? (
    <span id={errorId} role="alert" className="block text-xs text-destructive">
      {requiredMessage}
    </span>
  ) : null;

  // Mobile (< 768px): Apple iOS Bottom Sheet Picker (grabber, 44px+ touch rows, safe-area inset)
  if (isMobile) {
    const normalizedQuery = query.trim().toLocaleLowerCase("id");
    const filtered = normalizedQuery
      ? items.filter((o) =>
          `${o.label} ${o.hint ?? ""} ${o.keywords ?? ""}`.toLocaleLowerCase("id").includes(normalizedQuery),
        )
      : items;
    const grouped = groupOptions(filtered);
    const titleText = sheetTitle ?? autoSheetTitle ?? effectivePlaceholder;

    return (
      <span
        data-slot="form-select-wrapper"
        className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}
      >
        {hiddenInput}
        <button
          ref={triggerRef}
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          aria-required={required || undefined}
          aria-invalid={isInvalid || undefined}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={describedBy}
          disabled={disabled}
          onClick={() => handleOpenChange(true)}
          data-slot={useSearch ? "combobox-trigger" : "select-trigger"}
          data-placeholder={unset ? "" : undefined}
          className={triggerBaseClass}
        >
          <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{displayLabel}</span>
          {useSearch ? (
            <ChevronsUpDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          )}
        </button>
        <PickerSheet
          slot="picker-sheet"
          open={open}
          onOpenChange={handleOpenChange}
          title={titleText}
          description="Pilih salah satu opsi dari daftar."
          onCloseAutoFocus={(e) => {
            if (triggerRef.current?.isConnected) {
              e.preventDefault();
              triggerRef.current.focus();
            }
          }}
          className="max-h-[82dvh]"
        >
          {useSearch && (
            <div className="border-b border-border bg-[var(--bg-grouped)] px-4 py-2.5">
              <div className="flex items-center gap-2 rounded-[10px] bg-[var(--surface-2)] px-3">
                <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <input
                  type="text"
                  inputMode="search"
                  enterKeyHint="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onSearchKey}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  autoComplete="off"
                  className="min-h-[44px] w-full min-w-0 border-0 bg-transparent text-base text-foreground outline-none focus-visible:shadow-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Hapus pencarian"
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-background/70"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
          <div id={listboxId} role="listbox" aria-label={titleText} className="overflow-y-auto px-4 py-3">
            {filtered.length === 0 ? (
              <p className="m-0 py-8 text-center text-sm text-muted-foreground">{emptyText}</p>
            ) : (
              <div className="grid gap-3">
                {grouped.map((bucket, idx) => (
                  <div key={bucket.group ?? `g-${idx}`} className="grid gap-1.5">
                    {bucket.group && (
                      <p className="m-0 px-2 text-xs font-medium text-muted-foreground">
                        {bucket.group}
                      </p>
                    )}
                    <div className="overflow-hidden rounded-[var(--radius-group)] border border-border bg-card divide-y divide-border">
                      {bucket.items.map((o) => {
                        const active = o.value === resolvedValue;
                        return (
                          <button
                            key={`${o.group ?? ""}:${o.value}`}
                            type="button"
                            role="option"
                            aria-selected={active}
                            data-option-value={o.value}
                            disabled={o.disabled}
                            onClick={() => handleSelect(o.value)}
                            className={cn(
                              clinical ? "min-h-[var(--target-clinical)]" : "min-h-[44px]",
                              "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-base leading-5 transition-colors duration-[var(--dur-press)] active:duration-0 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:text-muted-foreground",
                              "text-foreground hover:bg-accent active:bg-pressed",
                            )}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block break-words">{o.label}</span>
                              {o.hint && (
                                <span className="block text-xs font-normal text-muted-foreground tabular">
                                  {o.hint}
                                </span>
                              )}
                            </span>
                            {active && <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </PickerSheet>
        {invalidNote}
      </span>
    );
  }

  // Desktop (>= 768px) searchable Combobox (Popover + Command)
  if (useSearch) {
    const grouped = groupOptions(items);
    return (
      <span
        data-slot="form-select-wrapper"
        className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}
      >
        {hiddenInput}
        <Popover open={open} onOpenChange={handleOpenChange}>
          <PopoverTrigger asChild>
            <button
              ref={triggerRef}
              type="button"
              id={id}
              role="combobox"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-haspopup="listbox"
              aria-required={required || undefined}
              aria-invalid={isInvalid || undefined}
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              aria-describedby={describedBy}
              disabled={disabled}
              data-slot="combobox-trigger"
              data-placeholder={unset ? "" : undefined}
              className={triggerBaseClass}
            >
              <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{displayLabel}</span>
              <ChevronsUpDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            onClick={(e) => e.stopPropagation()}
            className="w-auto min-w-[max(var(--radix-popover-trigger-width),18rem)] max-w-[min(32rem,calc(100vw-2rem))] p-0"
          >
            <Command>
              <CommandInput placeholder={searchPlaceholder} value={query} onValueChange={setQuery} onKeyDown={onSearchKey} />
              <CommandList id={listboxId} label="Pilihan">
                <CommandEmpty>{emptyText}</CommandEmpty>
                {grouped.map((bucket, idx) => (
                  <CommandGroup key={bucket.group ?? `cg-${idx}`} heading={bucket.group}>
                    {bucket.items.map((o) => {
                      const active = o.value === resolvedValue;
                      return (
                        <CommandItem
                          key={`${o.group ?? ""}:${o.value}`}
                          value={`${o.label} ${o.hint ?? ""} ${o.keywords ?? ""} ${o.value}`}
                          disabled={o.disabled}
                          data-checked={active ? "true" : undefined}
                          data-option-value={o.value}
                          onSelect={() => handleSelect(o.value)}
                          className={cn(
                            clinical ? "min-h-[44px]" : "min-h-8",
                            "py-1.5",
                          )}
                        >
                          <span className="min-w-0 flex-1 leading-snug break-words">{o.label}</span>
                          {o.hint && (
                            <span className="shrink-0 text-xs text-muted-foreground tabular">{o.hint}</span>
                          )}
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                ))}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {invalidNote}
      </span>
    );
  }

  // Desktop (>= 768px) structured Select (Radix Select)
  const radixValue =
    resolvedValue === "" ? (hasEmptyOption ? encodeSelectValue("") : "") : encodeSelectValue(resolvedValue);
  const grouped = groupOptions(items);

  return (
    <span
      data-slot="form-select-wrapper"
      className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}
    >
      {hiddenInput}
      <Select
        open={open}
        onOpenChange={handleOpenChange}
        value={radixValue}
        onValueChange={(next) => handleSelect(decodeSelectValue(next))}
        disabled={disabled}
      >
        <SelectTrigger
          ref={triggerRef}
          id={id}
          clinical={clinical}
          aria-required={required || undefined}
          aria-invalid={isInvalid || undefined}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={describedBy}
          {...(unset && { "data-placeholder": "" })}
          className={className}
        >
          <SelectValue placeholder={effectivePlaceholder} />
        </SelectTrigger>
        <SelectContent position="popper" onClick={(e) => e.stopPropagation()}>
          {items.length === 0 ? (
            <p className="m-0 px-2 py-3 text-center text-sm text-muted-foreground">{emptyText}</p>
          ) : (
            grouped.map((bucket, idx) => (
              <SelectGroup key={bucket.group ?? `sg-${idx}`}>
                {bucket.group && <SelectLabel>{bucket.group}</SelectLabel>}
                {bucket.items.map((o) => (
                  <SelectItem
                    key={`${o.group ?? ""}:${o.value}`}
                    value={encodeSelectValue(o.value)}
                    disabled={o.disabled}
                    data-option-value={o.value}
                    className={clinical ? "min-h-[44px]" : undefined}
                  >
                    {o.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))
          )}
        </SelectContent>
      </Select>
      {invalidNote}
    </span>
  );
}

export function FormCombobox(props: Omit<FormSelectProps, "searchable">) {
  return <FormSelect {...props} searchable={true} />;
}
