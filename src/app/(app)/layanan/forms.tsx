"use client";
// Master Layanan form (UX-25, PR-88, T-034): one version of a service, grouped as the 19 row's tabs
// that exist now. The button names what will happen: Simpan (active at once) or Minta Review naming
// the review(s) the change needs (clinical: facility head; recipe: pharmacist; DEC-047). The staff
// options offer only modes inside the legal floor for the chosen category; the database decides.
import { useActionState, useMemo, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { FormColumns, FormSection } from "../../../components/templates/form-page";
import { PersonName } from "../../../components/templates/person";
import { Field } from "../../../components/ui/field";
import { allowedModes, type Category, CATEGORIES, MODE_RANK, type Profession, PROFESSIONS } from "../../../modules/catalog/service/floor";
import { CATEGORY_LABEL, CATEGORY_NOTE, DEVICE_LABEL, MODE_LABEL, PROFESSION_LABEL, ROOM_LABEL } from "../../../modules/catalog/service/labels";
import type { RecipeItem } from "../../../modules/catalog/catalog";
import type { RenderedContext } from "../../../modules/org/context/context";
import { FormEnd, OptionalGroup, RupiahField, ScopeTicks, TextField, Tick } from "../katalog/form-parts";
import { CONSENT_HINT, CONSENT_LABEL, CONSENT_STANDARD } from "../katalog/labels";
import { aftercareStarter } from "../../../modules/catalog/service/aftercare-starters";
import { beforeStarter } from "../../../modules/catalog/service/before-starters";
import { AftercareStarter } from "./aftercare-starter";
import { ConsentStarter } from "./consent-starter";
import { type LayananState, publishServiceAction, withdrawServiceAction } from "./actions";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FIELD_HINT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import { TaxFields } from "../katalog/tax-fields";
import { DP_HELP } from "../katalog/limits";
import { formatQtyId, parseQtyId } from "../../../modules/import/sheet";

const TWO = "grid min-w-0 items-start gap-4 min-[700px]:grid-cols-2";
const MAX_RECIPE = 50;
const FREE = "free"; // a recipe row in own words

export type Recipe = { material: string; qty: number; unit: string; stock_item_id?: string }[]; // stock_item_id (GW-5): chosen from stock; without it written in own words
export type Elig = { role: string | null; staffId: string | null; mode: string }[];
export type ServiceInitial = {
  name: string; tax_category: string; tax_basis: string; normal_price: string; control_count: string; control_validity_days: string;
  booking_dp_enabled: boolean; booking_dp_amount: string; booking_dp_new_only?: boolean; min_dp_pct: string; installments_allowed: boolean; validity_days: string; commission_scope: string[];
  indications: string; contraindications: string; consent_template: string; delegation: string; aftercare_text: string; before_text: string; before_days: string;
  category: string; prep_min: string; treatment_min: string; buffer_min: string; online_bookable: boolean; recall_after_days: string;
  resources: string[]; eligibility: Elig; recipe: Recipe;
};
// What the active version holds: the review baseline (DEC-047: always the active version).
export type Baseline = { clinical: Record<(typeof CLINICAL)[number], string>; eligibility: Elig; recipe: Recipe };
export type StaffOption = { id: string; name: string; roles: string[] };

const CLINICAL = ["indications", "contraindications", "consent_template", "delegation", "aftercare_text", "before_text", "before_days"] as const;
const eligKey = (e: Elig) => e.map((x) => `${x.role ?? ""}|${x.staffId ?? ""}|${x.mode}`).sort().join(";");
const recipeKey = (r: Recipe) => JSON.stringify(r.map((x) => [x.material.trim(), Number(x.qty), x.unit.trim(), x.stock_item_id ?? ""]));

// `hidden`: named rows of the version for staff the viewer cannot read (a manager and other-branch staff, 0151) that a save
// keeps; `dropped`: how many such rows a save drops (member no longer active). The form never posts them; catalog_publish keeps
// or drops them by the same rule (0154 catalog_eligibility_kept), so the review decision below matches the server's.
export function ServiceForm({ ctx, itemId, initial, baseline, staff, hidden = [], dropped = 0, pkp = false, cancelHref, seen, openRecipe = false, stock = [] }: {
  /** the stock items a recipe row can name */ stock?: RecipeItem[];
  /** the recipe comes with a proposed quantity (GF-4) */ openRecipe?: boolean; seen?: number; ctx: RenderedContext; itemId: string | null; cancelHref: string; initial: ServiceInitial; baseline: Baseline; staff: StaffOption[]; hidden?: Elig; dropped?: number; pkp?: boolean;
}) {
  const [state, action, pending] = useActionState<LayananState, FormData>(publishServiceAction, {});
  const sv = state.values;
  const v = (k: keyof ServiceInitial) => (sv?.[k] ?? String(initial[k] ?? ""));
  const bad = (k: string) => state.fields?.[k];
  const on = (k: string, init: boolean) => (sv ? sv[k] === "1" : init);
  const [category, setCategory] = useState<string>(sv?.category ?? initial.category);
  const [dp, setDp] = useState(on("booking_dp_enabled", initial.booking_dp_enabled));
  const [online, setOnline] = useState(on("online_bookable", initial.online_bookable));
  const [clinical, setClinical] = useState<Record<string, string>>(() => Object.fromEntries(CLINICAL.map((k) => [k, sv?.[k] ?? initial[k]])));
  const initialElig = useMemo(() => {
    if (!sv) return initial.eligibility;
    const out: Elig = [];
    for (const [k, m] of Object.entries(sv)) {
      if (!m) continue;
      if (k.startsWith("elig_role_")) out.push({ role: k.slice(10), staffId: null, mode: m });
      if (k.startsWith("elig_staff_")) out.push({ role: null, staffId: k.slice(11), mode: m });
    }
    return out;
  }, [sv, initial.eligibility]);
  const [elig, setElig] = useState<Elig>(initialElig);
  // The rows start as the stored recipe; "Tambah bahan" adds one. Names stay contiguous (bhp_*_0, 1, …): the action stops at a gap.
  const [recipe, setRecipe] = useState<{ key: number; item: string; material: string; qty: string; unit: string }[]>(() =>
    (sv ? Array.from({ length: Object.keys(sv).filter((k) => k.startsWith("bhp_material_")).length }, (_, i) => ({ item: sv[`bhp_item_${i}`] ?? FREE, material: sv[`bhp_material_${i}`] ?? "", qty: sv[`bhp_qty_${i}`] ?? "", unit: sv[`bhp_unit_${i}`] ?? "" }))
      : initial.recipe.map((r) => ({ item: r.stock_item_id ?? FREE, material: r.material, qty: formatQtyId(r.qty), unit: r.unit }))).map((r, key) => ({ key, ...r })));
  const [added, setAdded] = useState(-1); // the row just added takes the focus
  const addButton = useRef<HTMLButtonElement>(null);
  const addRow = () => {
    const key = Math.max(-1, ...recipe.map((r) => r.key)) + 1;
    setAdded(key);
    setRecipe((cur) => [...cur, { key, item: stock.length ? "" : FREE, material: "", qty: "", unit: "" }]);
  };
  const resources = sv ? (sv.resource ?? "").split("\n").filter(Boolean) : initial.resources;
  const scopes = sv ? (sv.commission_scope ?? "").split("\n").filter(Boolean) : initial.commission_scope;

  const cat = (CATEGORIES as readonly string[]).includes(category) ? (category as Category) : null;
  const modeOf = (role: string | null, staffId: string | null) => elig.find((e) => e.role === role && e.staffId === staffId)?.mode ?? "";
  const setMode = (role: string | null, staffId: string | null, mode: string) =>
    setElig((cur) => [...cur.filter((e) => !(e.role === role && e.staffId === staffId)), ...(mode ? [{ role, staffId, mode }] : [])]);
  const staffModes = (s: StaffOption) => {
    if (!cat) return [];
    const best = s.roles.filter((r): r is Profession => (PROFESSIONS as readonly string[]).includes(r))
      .reduce((m, r) => Math.max(m, ...allowedModes(cat, r).map((x) => MODE_RANK[x])), 0);
    return (["performs", "supervised", "assists"] as const).filter((m) => MODE_RANK[m] <= best);
  };

  // Review round 1 (Argon): what the form will actually post. A row outside the floor for the chosen
  // category, or for a staff member no longer offered (ended membership), renders as "not set" and is
  // not posted, so the review decision and the button follow the posted rows, not the raw state.
  const eligNow: Elig = cat
    ? [...hidden, ...elig.filter((e) => e.role
        ? (PROFESSIONS as readonly string[]).includes(e.role) && allowedModes(cat, e.role as Profession).includes(e.mode as never)
        : staff.some((s) => s.id === e.staffId && staffModes(s).includes(e.mode as never)))]
    : [];
  const recipeNow: Recipe = recipe.filter((r) => r.material.trim() || r.qty.trim() || r.unit.trim())
    .map((r) => ({ material: r.material, qty: Number(parseQtyId(r.qty, 3) ?? NaN), unit: r.unit, ...(r.item && r.item !== FREE ? { stock_item_id: r.item } : {}) }));
  const clinicalChanged = CLINICAL.some((k) => (clinical[k] ?? "").trim() !== (baseline.clinical[k] ?? "").trim()) || eligKey(eligNow) !== eligKey(baseline.eligibility);
  const recipeChanged = recipeKey(recipeNow) !== recipeKey(baseline.recipe);
  const label = clinicalChanged && recipeChanged ? "Minta Review Klinis & BHP" : clinicalChanged ? "Minta Review Klinis" : recipeChanged ? "Minta Review BHP" : "Simpan";

  const clinicalFields = (keys: readonly (readonly [(typeof CLINICAL)[number], string])[]) => keys.map(([k, l]) => (
    <div key={k} className="grid min-w-0 gap-2">
    <Field label={l} help={k === "consent_template" ? CONSENT_HINT : undefined} error={bad(k)}>
      {(c) => <textarea {...c} className={FIELD_TEXTAREA} name={k} value={clinical[k]} placeholder={k === "consent_template" ? CONSENT_STANDARD : `Tulis ${l.toLowerCase()}`} onChange={(e) => setClinical((cur) => ({ ...cur, [k]: e.target.value }))} />}
    </Field>
    {k === "consent_template" && <ConsentStarter category={category} reason={clinical.indications ?? ""} value={clinical[k]} onChange={(text) => setClinical((cur) => ({ ...cur, [k]: text }))} />}
    {k === "before_text" && <AftercareStarter starter={beforeStarter(category)} given="Pasien menerima tulisan ini sebelum datang" value={clinical[k]} onChange={(text) => setClinical((cur) => ({ ...cur, [k]: text }))} />}
    {k === "aftercare_text" && <AftercareStarter starter={aftercareStarter(category)} given="Pasien membawa pulang tulisan ini" value={clinical[k]} onChange={(text) => setClinical((cur) => ({ ...cur, [k]: text }))} />}
    </div>
  ));
  const filled = (keys: (typeof CLINICAL)[number][]) => (keys.some((k) => clinical[k].trim()) ? "terisi" : "belum diisi");
  const resourceTicks = (title: string, kind: string, options: Record<string, string>) => (
    <fieldset className="grid min-w-0 gap-1 border-0 p-0">
      <legend className="text-sm font-medium">{title}</legend>
      <div className="flex flex-wrap gap-x-5">
        {Object.entries(options).map(([k, l]) => <Tick key={k} name="resource" value={`${kind}:${k}`} defaultChecked={resources.includes(`${kind}:${k}`)}>{l}</Tick>)}
      </div>
    </fieldset>
  );

  return (
    // The answer keeps what was typed and ticked: React's reset after an action would put ticks back to the stored ones.
    <form action={action} onReset={(e) => e.preventDefault()} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" aria-label={itemId ? "Ubah layanan" : "Layanan baru"}>
      <ContextFields ctx={ctx} />
      {itemId ? <><input type="hidden" name="item" value={itemId} /><input type="hidden" name="seen" value={seen ?? ""} /></> : null}
      <FormColumns side={(
        <>
          <FormSection id="pajak" title="Pajak" description="Menentukan apakah layanan ini kena PPN." stacked>
            <TaxFields kind="service" category={category} tax={v("tax_category")} basis={v("tax_basis")} by={sv?.tax_by} pkp={pkp} isNew={!itemId} bad={bad} />
          </FormSection>
          <FormSection id="kontrol" title="Kontrol & pengingat" description="Yang dilakukan setelah tindakan selesai." stacked>
            <TextField name="control_count" label="Kontrol gratis (kali)" value={v("control_count")} placeholder="0" lock="digits" error={bad("control_count")} />
            <TextField name="control_validity_days" label="Masa berlaku kontrol (hari)" value={v("control_validity_days")} placeholder="Contoh: 14" lock="digits" error={bad("control_validity_days")} />
            <TextField name="recall_after_days" label="Pengingat perawatan ulang (hari)" value={v("recall_after_days")} placeholder="Contoh: 90" lock="digits" error={bad("recall_after_days")}
              help="BC mendapat tugas menghubungi pasien sekian hari setelah tindakan, 1 sampai 730. Kosongkan bila tidak dipakai." />
          </FormSection>
          <OptionalGroup id="booking" title="Booking Online & DP" filled holds={[online && "bisa dibooking online", dp && "pakai DP"].filter(Boolean).join(", ") || "belum aktif"} open={!!bad("booking_dp_amount")}>
            <Tick name="online_bookable" value="1" defaultChecked={on("online_bookable", initial.online_bookable)} onChange={(e) => setOnline(e.target.checked)}>Bisa dibooking online</Tick>
            {/* The amount follows its checkbox (audit V-R2 P2): shown, indented, only while DP booking is on (ignored when off). */}
            <div className="grid min-w-0 gap-2">
              <Tick name="booking_dp_enabled" value="1" defaultChecked={dp} onChange={(e) => setDp(e.target.checked)}>DP booking</Tick>
              <div hidden={!dp} className="grid gap-2 pl-7"><RupiahField name="booking_dp_amount" label="Nominal DP booking (Rp)" value={v("booking_dp_amount")} placeholder="Contoh: 100.000" help={DP_HELP} error={bad("booking_dp_amount")} />
                <Tick name="booking_dp_new_only" value="1" defaultChecked={on("booking_dp_new_only", initial.booking_dp_new_only ?? false)}>Hanya pasien baru yang membayar DP</Tick></div>
            </div>
          </OptionalGroup>
          {itemId && (
            <FormSection title="Catatan perubahan" stacked>
              <TextField name="reason" label="Alasan perubahan" value={sv?.reason ?? ""} placeholder="Contoh: Durasi disesuaikan" help="Tersimpan di riwayat layanan." error={bad("reason")} />
            </FormSection>
          )}
        </>
      )}>
        <FormSection id="umum" title="Umum" description="Nama, kategori, dan harga layanan ini." stacked>
          {!itemId && <TextField name="code" label="Kode" lock="uppercaseCode" value={sv?.code ?? ""} placeholder="Contoh: LASER-TONING" help="Huruf besar, angka, tanda hubung; tidak bisa diubah." error={bad("code")} />}
          <TextField name="name" label="Nama layanan" value={v("name")} placeholder="Tulis nama layanan" error={bad("name")} />
          <div className={TWO}>
            <Field label="Kategori" help={["Menentukan siapa yang boleh mengerjakan layanan ini menurut hukum.", CATEGORY_NOTE[category]].filter(Boolean).join(" ")} error={bad("category")}>
              {(fc) => (
                <FormSelect {...fc} name="category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Pilih kategori">
                  {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
                </FormSelect>
              )}
            </Field>
            <RupiahField name="normal_price" label="Harga normal (Rp)" value={v("normal_price")} placeholder="Contoh: 500.000" help="Harga per cabang diatur di Harga Cabang." error={bad("normal_price")} />
          </div>
          <ScopeTicks value={scopes} />
        </FormSection>
        <FormSection id="durasi" title="Durasi & Sumber Daya" description="Layanan hanya bisa dijadwalkan di cabang yang punya ruang dan alatnya." stacked>
          <div className="grid min-w-0 items-start gap-4 min-[700px]:grid-cols-3">
            <TextField name="prep_min" label="Persiapan (menit)" value={v("prep_min")} placeholder="Contoh: 10" lock="digits" help="0 sampai 120" error={bad("prep_min")} />
            <TextField name="treatment_min" label="Tindakan (menit)" value={v("treatment_min")} placeholder="Contoh: 30" lock="digits" help="5 sampai 480" error={bad("treatment_min")} />
            <TextField name="buffer_min" label="Jeda setelahnya (menit)" value={v("buffer_min")} placeholder="Contoh: 10" lock="digits" help="0 sampai 120" error={bad("buffer_min")} />
          </div>
          {resourceTicks("Ruang yang dibutuhkan", "room", ROOM_LABEL)}
          {resourceTicks("Alat yang dibutuhkan", "device", DEVICE_LABEL)}
        </FormSection>
        <FormSection id="staf" title="Staf & Delegasi" description="Perubahan di sini berlaku setelah direview Penanggung Jawab Klinik. Pilihannya mengikuti batas hukum kategori layanan." stacked>
          {!cat ? (
            <p className="m-0 text-sm text-muted-foreground">Pilih kategori di bagian Umum dulu.</p>
          ) : (
            <>
              {PROFESSIONS.map((r) => {
                const modes = allowedModes(cat, r);
                return (
                  <Field key={r} label={PROFESSION_LABEL[r]}>
                    {(c) => (
                      <FormSelect {...c} name={`elig_role_${r}`} value={modes.includes(modeOf(r, null) as never) ? modeOf(r, null) : ""} onChange={(e) => setMode(r, null, e.target.value)} disabled={modes.length === 0}>
                        <option value="">{modes.length === 0 ? "Tidak boleh untuk kategori ini" : "Tidak ditetapkan"}</option>
                        {modes.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                      </FormSelect>
                    )}
                  </Field>
                );
              })}
              {staff.length > 0 && (
                // Opened once with named staff (or by the user); never snapped shut by a selection change.
                <Disclosure summary="Staf tertentu" open={initialElig.some((e) => e.staffId)}>
                  <div className="grid min-w-0 gap-3 pt-2">
                    {staff.map((s) => {
                      const modes = staffModes(s);
                      const roles = s.roles.map((r) => PROFESSION_LABEL[r] ?? r).join(", ");
                      return (
                        <Field key={s.id} label={<><PersonName name={s.name} role={roles} /> <span className="font-normal text-muted-foreground">· {roles}</span></>}>
                          {(c) => (
                            <FormSelect {...c} name={`elig_staff_${s.id}`} value={modes.includes(modeOf(null, s.id) as never) ? modeOf(null, s.id) : ""} onChange={(e) => setMode(null, s.id, e.target.value)} disabled={modes.length === 0}>
                              <option value="">{modes.length === 0 ? "Tidak boleh untuk kategori ini" : "Tidak ditetapkan"}</option>
                              {modes.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                            </FormSelect>
                          )}
                        </Field>
                      );
                    })}
                  </div>
                </Disclosure>
              )}
              {!eligNow.some((e) => e.mode !== "assists") && <p className="m-0 text-sm font-medium">Belum ada yang ditetapkan untuk mengerjakan layanan ini. Selama kosong, layanan bisa dijual tetapi tindakannya tidak bisa dimulai.</p>}
              {hidden.length > 0 && (
                <p className={FIELD_HINT}>{hidden.length} staf cabang lain juga ditetapkan untuk layanan ini. Anda tidak dapat mengubahnya; penetapan itu tetap berlaku selama staf tersebut masih aktif.</p>
              )}
              {dropped > 0 && (
                <p className={FIELD_HINT}>{dropped} staf cabang lain sudah tidak aktif. Penetapannya dihapus saat menyimpan, jadi perubahan ini direview Penanggung Jawab Klinik.</p>
              )}
            </>
          )}
        </FormSection>
        {/* Optional groups: closed, their values posted all the same. */}
        <OptionalGroup id="bhp" title="Resep BHP" filled holds={recipeNow.length ? `${recipeNow.length} bahan` : "belum ada bahan"}
          open={openRecipe || Object.keys(state.fields ?? {}).some((k) => k.startsWith("bhp_"))} note="Bahan habis pakai per tindakan. Bahan yang dipilih dari stok langsung terhubung. Perubahan resep berlaku setelah direview Apoteker.">
          {recipe.map((r, i) => (
            <fieldset key={r.key} className="grid min-w-0 gap-2 border-0 p-0 min-[700px]:grid-cols-[minmax(0,1fr)_14rem_auto] min-[700px]:items-end">
              <legend className="sr-only">Baris resep {i + 1}</legend>
              {(() => {
                const cell = (k: "material" | "qty" | "unit", label: string, placeholder: string) => (
                  <Field label={label} error={bad(`bhp_${k}_${i}`)}>
                    {(c) => <FormInput {...c} lock="none" inputMode={k === "qty" ? "decimal" : undefined} name={`bhp_${k}_${i}`} value={r[k]} placeholder={placeholder} autoFocus={k === "material" && r.key === added && !stock.length}
                      onChange={(e) => setRecipe((cur) => cur.map((x) => (x.key === r.key ? { ...x, [k]: e.target.value } : x)))} />}
                  </Field>
                );
                return (
                  <>
                    <div className="grid min-w-0 gap-2">
                      {(stock.length > 0 || r.item !== FREE) && <Field label={`Bahan ${i + 1}`} error={bad(`bhp_item_${i}`)}>{(c) => (
                        <FormCombobox {...c} name={`bhp_item_${i}`} value={r.item} searchPlaceholder="Cari barang di stok…" onChange={(e) => {
                          const id = e.target.value; const s = stock.find((x) => x.id === id);
                          setRecipe((cur) => cur.map((x) => (x.key !== r.key ? x : s ? { ...x, item: id, material: s.name, unit: s.unit } : { ...x, item: id })));
                        }}>
                          <option value="" disabled>Pilih bahan</option>
                          <option value={FREE}>Tulis sendiri</option>
                          {r.item && r.item !== FREE && !stock.some((x) => x.id === r.item) && <option value={r.item}>{`${r.material} (tidak dipakai lagi)`}</option>}
                          {stock.map((x) => <option key={x.id} value={x.id}>{`${x.name} (${x.unit})`}</option>)}
                        </FormCombobox>
                      )}</Field>}
                      {r.item === FREE ? cell("material", stock.length ? `Nama bahan ${i + 1}` : `Bahan ${i + 1}`, "Contoh: Krim anestesi") : <input type="hidden" name={`bhp_material_${i}`} value={r.material} />}
                    </div>
                    <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))] gap-2">
                      {cell("qty", "Jumlah", "Contoh: 1")}
                      {r.item === FREE ? cell("unit", "Satuan", "Contoh: ml") : <><input type="hidden" name={`bhp_unit_${i}`} value={r.unit} />{r.unit && <p className="m-0 self-end pb-2.5 text-sm text-muted-foreground">{r.unit}</p>}</>}
                    </div>
                  </>
                );
              })()}
              <Button type="button" variant="ghost" className="justify-self-start text-destructive" aria-label={`Hapus baris ${i + 1}`}
                onClick={() => { setRecipe((cur) => cur.filter((x) => x.key !== r.key)); addButton.current?.focus(); }}>Hapus</Button>
            </fieldset>
          ))}
          <Button ref={addButton} type="button" variant="outline" className="justify-self-start" aria-disabled={recipe.length >= MAX_RECIPE || undefined}
            onClick={() => { if (recipe.length < MAX_RECIPE) addRow(); }}>Tambah bahan</Button>
          {recipe.length >= MAX_RECIPE && <p className={FIELD_HINT}>Satu resep paling banyak {MAX_RECIPE} bahan.</p>}
        </OptionalGroup>

        <OptionalGroup id="persetujuan-tindakan" title="Persetujuan Tindakan" filled holds={filled(["indications", "contraindications", "consent_template", "delegation"])}
          open={(["indications", "contraindications", "consent_template", "delegation"] as const).some((k) => bad(k))}
          note={itemId ? "Data klinis berlaku setelah direview Penanggung Jawab Klinik. Sampai disetujui, data yang sekarang tetap dipakai."
            : "Boleh dikosongkan. Bila diisi, layanan baru bisa dijual setelah direview Penanggung Jawab Klinik."}>
          {clinicalFields([["indications", "Indikasi"], ["contraindications", "Kontraindikasi"], ["consent_template", CONSENT_LABEL], ["delegation", "Catatan delegasi"]])}
        </OptionalGroup>

        <OptionalGroup id="sebelum" title="Sebelum Tindakan" filled holds={filled(["before_text"])} open={!!bad("before_text") || !!bad("before_days")}
          note="Disalin atau dicetak dari halaman janji. Pesan agar tidak menghentikan obat dari dokter selalu ikut di bawahnya.">
          {clinicalFields([["before_text", "Petunjuk sebelum tindakan"]])}
          <Field label="Mulai berapa hari sebelumnya" optional error={bad("before_days")} help="Ditetapkan dokter penanggung jawab. Resepsionis diberi tahu bila tanggal janji lebih dekat dari ini.">
            {(c) => <FormInput {...c} lock="digits" maxLength={2} name="before_days" value={clinical.before_days} onChange={(e) => setClinical((cur) => ({ ...cur, before_days: e.target.value }))} />}
          </Field>
        </OptionalGroup>

        <OptionalGroup id="aftercare" title="Aftercare" filled holds={filled(["aftercare_text"])} open={!!bad("aftercare_text")}>
          {clinicalFields([["aftercare_text", "Petunjuk setelah tindakan"]])}
        </OptionalGroup>
      </FormColumns>

      {/* Package fields stay with the Katalog form; kept unchanged here. */}
      <input type="hidden" name="min_dp_pct" value={v("min_dp_pct")} />
      <input type="hidden" name="validity_days" value={v("validity_days")} />
      {initial.installments_allowed && <input type="hidden" name="installments_allowed" value="1" />}
      {!itemId && <input type="hidden" name="reason" value="Layanan baru" />}
      <FormEnd answer={state} cancelHref={cancelHref} pending={pending}
        note={clinicalChanged && recipeChanged ? "Perlu review Penanggung Jawab Klinik dan Apoteker; aktif setelah keduanya menyetujui." : clinicalChanged ? "Perlu review Penanggung Jawab Klinik sebelum aktif."
          : recipeChanged ? "Perlu review Apoteker sebelum aktif." : undefined}>{label}</FormEnd>
    </form>
  );
}

export function WithdrawReview({ ctx, itemId, approvalId }: { ctx: RenderedContext; itemId: string; approvalId: string }) {
  const [state, action, pending] = useActionState<LayananState, FormData>(withdrawServiceAction, {});
  return (
    <form action={action} className="grid gap-2" aria-label="Tarik ajuan perubahan layanan">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="item" value={itemId} />
      <input type="hidden" name="approval" value={approvalId} />
      <div><SubmitButton variant="outline" pendingLabel="Menarik…" aria-disabled={pending}>Tarik Ajuan</SubmitButton></div>
      <FormNotice answer={state} />
    </form>
  );
}
