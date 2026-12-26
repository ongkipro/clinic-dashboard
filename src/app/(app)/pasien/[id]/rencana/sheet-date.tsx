"use client";
// The date of the plan sheet, in the address (?sampai=), so the sheet can be printed again as it was.
import { FormDatePicker } from "../../../../../components/ui/form-date";
import type { FieldControl } from "../../../../../components/ui/field";

export const SheetDate = ({ value, min, max, ...control }: FieldControl & { value?: string; min: string; max: string }) => <FormDatePicker {...control} name="sampai" defaultValue={value} min={min} max={max} />;
