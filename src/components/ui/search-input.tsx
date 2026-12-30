"use client";
import * as React from "react";
import { cn } from "cn";
import { Search } from "lucide-react";
import { FormInput, type FormInputProps } from "./form-input";

export type SearchInputProps = Omit<FormInputProps, "type"> & {
  wrapperClassName?: string;
};

export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  { wrapperClassName, className, ...props },
  ref,
) {
  return (
    <span className={cn("relative block min-w-0", wrapperClassName)}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <FormInput ref={ref} type="search" {...props} className={cn(className, "pl-9")} />
    </span>
  );
});
