"use client";

import * as React from "react";
import { cn } from "cn";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { CHECK_FIELDS } from "./field-check";
import { onFormReset } from "./form-reset";

export type SegmentedOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

export type FormSegmentedProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  onChange?: React.ChangeEventHandler<HTMLSelectElement>;
  options: SegmentedOption[];
  allowEmpty?: boolean;
  required?: boolean;
  disabled?: boolean;
  clinical?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
};

export function FormSegmented({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  onChange,
  options,
  allowEmpty = false,
  required = false,
  disabled = false,
  clinical = false,
  className,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
}: FormSegmentedProps) {
  const isControlled = value !== undefined;
  const initial = defaultValue ?? (allowEmpty ? "" : (options.find((o) => !o.disabled)?.value ?? ""));
  // null follows the current defaultValue, as a native field follows its default until the user changes it; a form reset returns
  // to null. React resets a form after every action in the commit that carries the refreshed defaults, before this component's
  // reset listener is re-subscribed, so a reset to a captured default would show the previous stored value (HYG-AUDIT-87, the
  // FormSelect rule of HYG-AUDIT-86).
  const [internal, setInternal] = React.useState<string | null>(null);
  const [requiredInvalid, setRequiredInvalid] = React.useState(false);
  const errorId = React.useId();
  const rootRef = React.useRef<HTMLDivElement>(null);

  const current = isControlled ? value : (internal ?? initial);

  React.useEffect(() => {
    const form = rootRef.current?.closest("form");
    if (!form) return;
    const offReset = onFormReset(form, () => {
      if (!isControlled) setInternal(null);
      setRequiredInvalid(false);
    });
    const onSubmit = (e: SubmitEvent) => {
      if (required && !disabled && current === "") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRequiredInvalid(true);
        rootRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    const onCheck = () => { if (required && !disabled && current === "") setRequiredInvalid(true); };
    form.addEventListener("submit", onSubmit, true);
    form.addEventListener(CHECK_FIELDS, onCheck);
    return () => {
      offReset();
      form.removeEventListener("submit", onSubmit, true);
      form.removeEventListener(CHECK_FIELDS, onCheck);
    };
  }, [isControlled, required, disabled, current]);

  const handleChange = (next: string) => {
    if (!next && !allowEmpty) return;
    if (!isControlled) setInternal(next);
    setRequiredInvalid(false);
    onValueChange?.(next);
    if (onChange) {
      const synthetic = {
        target: { value: next, name: name ?? "" },
        currentTarget: { value: next, name: name ?? "" },
      } as unknown as React.ChangeEvent<HTMLSelectElement>;
      onChange(synthetic);
    }
  };

  const describedBy = requiredInvalid ? [errorId, ariaDescribedBy].filter(Boolean).join(" ") : ariaDescribedBy;

  return (
    <span data-slot="form-segmented-wrapper" className="inline-grid w-full min-w-0 gap-1">
      {name && <input type="hidden" name={name} value={current} disabled={disabled} />}
      <ToggleGroupPrimitive.Root
        ref={rootRef}
        id={id}
        type="single"
        value={current}
        onValueChange={handleChange}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={describedBy}
        aria-invalid={requiredInvalid || undefined}
        data-slot="form-segmented"
        className={cn(
          clinical ? "min-h-[var(--target-clinical)]" : "min-h-[var(--target)]",
          "chip-track inline-flex w-full min-w-0 flex-wrap items-stretch rounded-lg bg-muted px-[3px] text-muted-foreground [--chip-gap:3px]",
          requiredInvalid && "ring-1 ring-inset ring-destructive",
          className,
        )}
      >
        {options.map((o) => (
          <ToggleGroupPrimitive.Item
            key={o.value}
            value={o.value}
            disabled={o.disabled}
            data-option-value={o.value}
            // Each segment is itself the whole target (36 px on a fine pointer, 44 by touch, 52 clinical, DESIGN.md); the chip and the pressed fill stand 3 px inside it, as in link-tabs.tsx, and so does the focus ring.
            className={cn(clinical ? "min-h-[var(--target-clinical)]" : "min-h-[var(--target)]", "chip-item flex min-w-0 flex-1 basis-24 cursor-pointer items-center justify-center rounded-md px-2.5 py-1.5 text-center text-[length:var(--control-text)] leading-5 font-medium transition-[background-color,color] duration-[var(--dur-press)] active:duration-0 select-none hover:text-foreground before:absolute before:inset-x-0 before:inset-y-[3px] before:-z-10 before:rounded-[7px] data-[state=off]:active:before:bg-pressed focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:text-muted-foreground")}
          >
            <span className="break-words">{o.label}</span>
          </ToggleGroupPrimitive.Item>
        ))}
      </ToggleGroupPrimitive.Root>
      {requiredInvalid && (
        <span id={errorId} role="alert" className="block text-xs text-destructive">
          Pilih salah satu opsi.
        </span>
      )}
    </span>
  );
}
