// One choice of a list filter (inside FilterFields of a GET form): Lead, Tindak Lanjut and the log of Otomasi.
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_LABEL } from "../../../components/ui/form-styles";

export function Choice({ name, label, value, options }: { name: string; label: string; value: string; options: readonly (readonly [string, string])[] }) {
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <label htmlFor={`saring-${name}`} className={FIELD_LABEL}>{label}</label>
      <FormSelect id={`saring-${name}`} name={name} defaultValue={value}>{options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>
    </div>
  );
}
