"use client";

import * as React from "react";
import { cn } from "cn";
import { Dialog as DialogPrimitive } from "radix-ui";
import { CheckIcon, ChevronDownIcon, ChevronsUpDownIcon, SearchIcon, XIcon } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./command";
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
import { useIsMobile } from "./use-mobile";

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
          children?: React.ReactNode;
        };
        const label = flattenText(p.children).trim();
        const value = p.value !== undefined ? String(p.value) : label;
        const disabled = Boolean(p.disabled);
        if (value === "" && disabled) {
          if (!placeholder && label) placeholder = label;
          return;
        }
        items.push({ value, label: label || value, disabled, group });
      }
    });
  };

  walk(children);
  return { items, placeholder };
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
  const isMobile = useIsMobile();
  const listboxId = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [autoSheetTitle, setAutoSheetTitle] = React.useState<string | null>(null);
  const [requiredInvalid, setRequiredInvalid] = React.useState(false);

  const parsed = React.useMemo(() => parseFormSelectOptions(options, children), [options, children]);
  const items = parsed.items;
  const effectivePlaceholder = placeholder ?? parsed.placeholder ?? "Pilih…";

  const controlledScalar = toScalar(value);
  const defaultScalar = toScalar(defaultValue);
  const isControlled = controlledScalar !== undefined;

  const initialUncontrolled = React.useMemo(() => {
    if (defaultScalar !== undefined) return defaultScalar;
    if (parsed.placeholder) return "";
    return items.find((o) => !o.disabled)?.value ?? "";
  }, [defaultScalar, parsed.placeholder, items]);

  // null follows the current defaultValue, as a native field follows its default until the user changes it; a form reset
  // returns to null. React resets a form after every action in the commit that carries the refreshed defaults, before this
  // component's reset listener is re-subscribed, so a reset to a captured default would show the previous stored value.
  const [internalValue, setInternalValue] = React.useState<string | null>(null);
  const resetEvent = React.useRef<Event | null>(null);

  const rawValue = isControlled ? controlledScalar : internalValue ?? initialUncontrolled;
  const hasMatch = items.some((o) => o.value === rawValue);
  const resolvedValue = React.useMemo(() => {
    if (isControlled) return rawValue;
    if (rawValue === "" && (parsed.placeholder || items.some((o) => o.value === ""))) return "";
    if (hasMatch) return rawValue;
    if (defaultScalar !== undefined && items.some((o) => o.value === defaultScalar)) return defaultScalar;
    if (parsed.placeholder) return "";
    return items.find((o) => !o.disabled)?.value ?? "";
  }, [isControlled, rawValue, hasMatch, defaultScalar, parsed.placeholder, items]);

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
    const onReset = () => {
      if (!isControlled) setInternalValue(null);
      setRequiredInvalid(false);
    };

    const onSubmit = (e: SubmitEvent) => {
      if (required && !disabled && resolvedValue === "") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRequiredInvalid(true);
        triggerRef.current?.focus();
      }
    };

    doc.addEventListener("reset", onResetStart, true);
    form.addEventListener("reset", onReset);
    form.addEventListener("submit", onSubmit, true);
    return () => {
      doc.removeEventListener("reset", onResetStart, true);
      form.removeEventListener("reset", onReset);
      form.removeEventListener("submit", onSubmit, true);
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
  const displayLabel = selectedOption ? selectedOption.label : effectivePlaceholder;
  const triggerBaseClass = cn(
    clinical ? "min-h-[var(--target-clinical)]" : "min-h-[var(--target)]",
    "flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 py-1.5 text-left text-[length:var(--control-text)] leading-5 text-foreground shadow-xs transition-[border-color,box-shadow,background-color] outline-none select-none hover:border-foreground/30 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground",
    className,
  );

  const hiddenInput = name ? (
    <input type="hidden" name={name} value={resolvedValue} disabled={disabled} />
  ) : null;

  const invalidNote = requiredInvalid ? (
    <span role="alert" className="block text-xs text-destructive">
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
        <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
          <DialogPrimitive.Trigger asChild>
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
              aria-describedby={ariaDescribedBy}
              disabled={disabled}
              data-slot={useSearch ? "combobox-trigger" : "select-trigger"}
              data-placeholder={!selectedOption ? "" : undefined}
              className={triggerBaseClass}
            >
              <span className="truncate">{displayLabel}</span>
              {useSearch ? (
                <ChevronsUpDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              )}
            </button>
          </DialogPrimitive.Trigger>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 transition-opacity" />
            <DialogPrimitive.Content
              data-slot="picker-sheet"
              onClick={(e) => e.stopPropagation()}
              onCloseAutoFocus={(e) => {
                if (triggerRef.current?.isConnected) {
                  e.preventDefault();
                  triggerRef.current.focus();
                }
              }}
              className="fixed inset-x-0 bottom-0 z-50 flex max-h-[82dvh] flex-col rounded-t-[var(--radius-sheet)] bg-[var(--bg-grouped)] text-foreground shadow-xl ring-1 ring-black/[0.08] outline-none pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            >
              <div
                aria-hidden="true"
                className="mx-auto mt-2.5 mb-1 h-[5px] w-9 shrink-0 rounded-full bg-[var(--label-3)]"
              />
              <div className="flex items-center justify-between gap-3 border-b border-border/80 bg-[var(--bg-grouped)] px-4 py-2.5">
                <DialogPrimitive.Title className="truncate text-base font-semibold text-foreground">
                  {titleText}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="sr-only">
                  Pilih salah satu opsi dari daftar.
                </DialogPrimitive.Description>
                <DialogPrimitive.Close
                  type="button"
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg px-2 text-sm font-semibold text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring outline-none"
                >
                  Tutup
                </DialogPrimitive.Close>
              </div>
              {useSearch && (
                <div className="border-b border-border/60 bg-[var(--bg-grouped)] px-4 py-2.5">
                  <div className="flex items-center gap-2 rounded-[10px] bg-[var(--surface-2)] px-3">
                    <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <input
                      type="text"
                      inputMode="search"
                      enterKeyHint="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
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
                          <p className="m-0 px-2 text-xs font-medium text-muted-foreground uppercase tracking-wide">
                            {bucket.group}
                          </p>
                        )}
                        <div className="overflow-hidden rounded-[var(--radius-group)] border border-border/70 bg-card divide-y divide-border/60">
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
                                  "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-base leading-5 transition-colors outline-none focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50",
                                  active ? "bg-accent/70 font-semibold text-accent-foreground" : "text-foreground active:bg-muted/70",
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
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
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
              aria-describedby={ariaDescribedBy}
              disabled={disabled}
              data-slot="combobox-trigger"
              data-placeholder={!selectedOption ? "" : undefined}
              className={triggerBaseClass}
            >
              <span className="truncate">{displayLabel}</span>
              <ChevronsUpDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            onClick={(e) => e.stopPropagation()}
            className="w-auto min-w-[max(var(--radix-popover-trigger-width),18rem)] max-w-[min(32rem,calc(100vw-2rem))] p-0"
          >
            <Command>
              <CommandInput placeholder={searchPlaceholder} />
              <CommandList id={listboxId}>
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
                            clinical ? "min-h-[44px]" : "min-h-[34px]",
                            "rounded-lg py-1.5 pr-8 pl-2.5",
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
          aria-describedby={ariaDescribedBy}
          className={className}
        >
          <SelectValue placeholder={effectivePlaceholder} />
        </SelectTrigger>
        <SelectContent position="popper" onClick={(e) => e.stopPropagation()}>
          {items.length === 0 ? (
            <p className="m-0 px-2.5 py-3 text-center text-sm text-muted-foreground">{emptyText}</p>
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
