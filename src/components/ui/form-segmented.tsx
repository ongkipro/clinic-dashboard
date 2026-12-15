"use client";

import * as React from "react";
import { cn } from "cn";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";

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
  const rootRef = React.useRef<HTMLDivElement>(null);

  const current = isControlled ? value : (internal ?? initial);

  React.useEffect(() => {
    const form = rootRef.current?.closest("form");
    if (!form) return;
    const onReset = () => {
      if (!isControlled) setInternal(null);
      setRequiredInvalid(false);
    };
    const onSubmit = (e: SubmitEvent) => {
      if (required && !disabled && current === "") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRequiredInvalid(true);
        rootRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    form.addEventListener("reset", onReset);
    form.addEventListener("submit", onSubmit, true);
    return () => {
      form.removeEventListener("reset", onReset);
      form.removeEventListener("submit", onSubmit, true);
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
        aria-describedby={ariaDescribedBy}
        aria-invalid={requiredInvalid || undefined}
        data-slot="form-segmented"
        className={cn(
          clinical ? "min-h-[var(--target-clinical)]" : "min-h-[var(--target)]",
          "inline-flex w-full min-w-0 flex-wrap items-stretch gap-1 rounded-[10px] bg-[var(--surface-2)] p-1 ring-1 ring-inset ring-black/[0.05]",
          requiredInvalid && "ring-destructive",
          className,
        )}
      >
        {options.map((o) => (
          <ToggleGroupPrimitive.Item
            key={o.value}
            value={o.value}
            disabled={o.disabled}
            data-option-value={o.value}
            // Compact (< 768 px, the --target breakpoint) and coarse pointers: each segment is itself a 44 px target, not the 36 px inside the padded track; a clinical segment is a 52 px cell (DESIGN.md).
            className={cn(clinical ? "min-h-[var(--target-clinical)]" : "max-md:min-h-[var(--target)] pointer-coarse:min-h-[var(--target)]", "flex min-w-0 flex-1 basis-24 cursor-pointer items-center justify-center rounded-[7px] px-2.5 py-1 text-center text-[length:var(--control-text)] leading-5 font-medium text-muted-foreground transition-[background-color,color,box-shadow] outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=on]:bg-background data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-xs data-[state=on]:ring-1 data-[state=on]:ring-black/[0.06] disabled:pointer-events-none disabled:opacity-50")}
          >
            <span className="break-words">{o.label}</span>
          </ToggleGroupPrimitive.Item>
        ))}
      </ToggleGroupPrimitive.Root>
      {requiredInvalid && (
        <span role="alert" className="block text-xs text-destructive">
          Pilih salah satu opsi.
        </span>
      )}
    </span>
  );
}
