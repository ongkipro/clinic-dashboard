"use client";
// The choices of Halaman Masuk with a drawing of the page as it will be, before anything is saved.
import { useActionState, startTransition, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { clinicInitials } from "../../../../components/templates/person";
import { TwoStacks } from "../../../../components/templates/settings-frame";
import { Button } from "../../../../components/ui/button";
import { CopyText } from "../../../../components/ui/copy-text";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_HINT } from "../../../../components/ui/form-styles";
import { Switch } from "../../../../components/ui/switch";
import { useTrackUnsaved } from "../../../../components/ui/unsaved";
import { MANIFEST_ICONS } from "../../../../lib/icons";
import { PRODUCT } from "../../../../lib/product";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { SignInLookView } from "../../../../modules/org/sign-in-look/look";
import { SIGN_IN_ICON_SIDES } from "../../../../modules/org/sign-in-look/sizes";
import { checkAccent, COLORS, contrast, readableAccent } from "../../../../styles/tokens";
import { ConfirmSubmit } from "../../kasir/confirm";
import { type LookState, renewLinkAction, saveLookAction } from "./actions";
import { drawIcons, drawLogo, PictureError } from "./pictures";

const HEX = /^#[0-9A-F]{6}$/;
const own = (file: string | null) => file && `/situs/pratinjau/berkas/${file}`; // the clinic's own pictures, also before anybody else sees them
type Choice = "keep" | "site" | "none" | "new";
type Drawn = { blobs: Blob[]; url: string; small: string } | null; // small: the last size, for the browser tab

/** A picture the person just chose; its address is given back when another takes its place. */
function useDrawn() {
  const [drawn, setDrawn] = useState<Drawn>(null);
  useEffect(() => () => { if (drawn) [drawn.url, drawn.small].forEach((u) => URL.revokeObjectURL(u)); }, [drawn]);
  return [drawn, (blobs: Blob[] | null) => setDrawn(blobs && { blobs, url: URL.createObjectURL(blobs[0]), small: URL.createObjectURL(blobs[blobs.length - 1]) })] as const;
}

function Preview({ on, name, accent, logo, icon, tab }: { on: boolean; name: string; accent: string; logo: string | null; icon: string | null; tab: string | null }) {
  const shown = on ? name || "Nama klinik" : PRODUCT;
  const ours = MANIFEST_ICONS[0].src;
  const mark = on && icon ? icon : ours;
  /* eslint-disable @next/next/no-img-element -- pictures of this clinic behind its own session, or just chosen on this device */
  return (
    <div role="img" aria-label={`Pratinjau halaman masuk ${shown}`} style={on ? ({ "--tint": accent } as React.CSSProperties) : undefined} className="grid min-w-0 gap-4 [grid-column:1/-1]">
      <div className="min-w-0 overflow-hidden rounded-[var(--radius-field)] border border-border bg-muted">
        <div className="flex min-w-0 items-end px-2 pt-2">
          <span className="flex min-w-0 max-w-[15rem] items-center gap-2 rounded-t-md bg-white px-3 py-1.5 text-xs text-[var(--label)]">
            <img src={on && tab ? tab : ours} alt="" className="size-4 shrink-0" />
            <span className="truncate">Masuk · {shown}</span>
          </span>
        </div>
        <div className="grid min-w-0 bg-white text-[var(--label)] @min-[30rem]:grid-cols-2">
          <div className="flex min-w-0 items-start p-4 @min-[30rem]:min-h-[15rem]" style={{ background: "var(--glow)" }}>
            <span className="flex min-w-0 items-center gap-2.5">
              {on && logo
                ? <img src={logo} alt="" className="h-10 w-auto max-w-[8rem] shrink-0 object-contain" />
                : on
                  ? <span className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-field)] text-[0.8125rem] font-semibold text-[var(--on-tint)]" style={{ background: "linear-gradient(150deg, var(--s-main) 40%, var(--s-care))" }}>{clinicInitials(shown)}</span>
                  : <img src={ours} alt="" className="size-8 shrink-0 rounded-[var(--radius-field)]" />}
              <span className="grid min-w-0 text-base font-semibold leading-tight [overflow-wrap:anywhere]">
                {shown}
                {on && <span className="text-xs font-medium text-[var(--label-2)]">memakai {PRODUCT}</span>}
              </span>
            </span>
          </div>
          <div className="grid min-w-0 content-center gap-2.5 p-4">
            <span className="text-lg font-bold">Masuk</span>
            <span className="h-8 rounded-[var(--radius-field)] border border-input px-2.5 text-xs leading-8 text-[var(--label-2)]">Email</span>
            <span className="h-8 rounded-[var(--radius-field)] border border-input px-2.5 text-xs leading-8 text-[var(--label-2)]">Kata sandi</span>
            <span className="h-8 rounded-[var(--radius-field)] bg-[var(--tint)] text-center text-xs font-medium leading-8 text-[var(--on-tint)]">Masuk</span>
          </div>
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <img src={mark} alt="" className="size-14 shrink-0 rounded-[14px] border border-border" />
        <span className="grid min-w-0 text-sm"><span className="font-medium [overflow-wrap:anywhere]">{shown}</span><span className="text-xs text-muted-foreground">Di layar utama tablet dan HP</span></span>
      </div>
    </div>
  );
  /* eslint-enable @next/next/no-img-element */
}

function Colour({ hex, set, error }: { hex: string; set: (v: string) => void; error?: string }) {
  const valid = HEX.test(hex);
  const check = valid ? checkAccent(hex) : null;
  const better = check && !check.ok ? check.suggestion : null;
  return (
    <Field label="Warna utama" error={check?.ok ? undefined : error} help={
      check?.ok ? `Tulisan putih di atasnya terbaca jelas, kontras ${contrast(hex, COLORS.bg).toFixed(1).replace(".", ",")} banding 1.`
        : valid ? <span className="text-[var(--warning)]">Terlalu terang, tulisan putih di atasnya sulit dibaca.{better && ` Pratinjau memakai ${better}.`}</span>
        : `Kode warna, contoh ${COLORS.tint}.`
    }>{(c) => (
      <div className="grid min-w-0 justify-items-start gap-2">
      <div className="flex min-w-0 max-w-xs items-center gap-2">
        {/* the picker only fills the field beside it; the field is what is posted */}
        <input type="color" aria-label="Pilih warna utama" value={valid ? hex.toLowerCase() : COLORS.tint.toLowerCase()} onChange={(e) => set(e.target.value.toUpperCase())}
          className="size-9 max-md:size-[44px] pointer-coarse:size-[44px] shrink-0 cursor-pointer rounded-md border border-input bg-background p-1" />
        <FormInput {...c} name="aksen" lock="hex" maxLength={7} value={hex} onChange={(e) => set(e.target.value.toUpperCase())} placeholder={COLORS.tint} required />
      </div>
      {better && <Button type="button" variant="outline" size="sm" onClick={() => set(better)}><span aria-hidden="true" className="size-4 rounded border border-border" style={{ background: better }} />Pakai {better}</Button>}
      </div>
    )}</Field>
  );
}

function PictureRow({ label, help, shown, state, busy, locked, error, onFile, children }: {
  label: string; help: string; shown: string | null; state: string; busy: boolean; locked: boolean; error?: string; onFile: (f: File | undefined) => void; children?: React.ReactNode;
}) {
  const id = useId();
  return (
    <FormRow label={label} help={help} htmlFor={id}>
      <div className="grid min-w-0 justify-items-start gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- as in Preview */}
          {shown && <img src={shown} alt="" className="h-12 w-auto max-w-[10rem] rounded-md border border-border bg-white object-contain p-1" />}
          <span className="min-w-0 text-sm text-muted-foreground">{state}</span>
        </div>
        <FileInput id={id} name="pick" accept="image/jpeg,image/png,image/webp" disabled={locked} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : undefined}
          onChange={(e) => onFile(e.currentTarget.files?.[0])} />
        {busy && <p role="status" className={FIELD_HINT}>Menyiapkan gambar…</p>}
        {error && <p id={`${id}-e`} role="alert" className="m-0 text-sm text-destructive">{error}</p>}
        <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">{children}</div>
      </div>
    </FormRow>
  );
}

type Shared = { ctx: RenderedContext; look: SignInLookView };
type Run = { state: LookState; action: (f: FormData) => void; pending: boolean };
function LookForm({ ctx, look, link, save, renew }: Shared & { link: string | null; save: Run; renew: Run }) {
  const { state, action, pending } = save;
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved("halaman-masuk", form, state);
  const first = look.version === 0;
  const [on, setOn] = useState(first || look.enabled);
  const [name, setName] = useState(look.now.name);
  const [hex, setHex] = useState((look.now.accent ?? COLORS.tint).toUpperCase());
  const startLogo: Choice = first && look.now.logo ? "site" : "keep";
  const [logo, setLogo] = useState<Choice>(startLogo);
  const [icon, setIcon] = useState<Choice>("keep");
  const [logoDrawn, drawnLogo] = useDrawn();
  const [iconDrawn, drawnIcon] = useDrawn();
  const [busy, setBusy] = useState<"logo" | "icon" | null>(null);
  const [error, setError] = useState<{ logo?: string; icon?: string }>({});
  const logoUrl = { keep: own(look.logo), site: own(look.now.logo), none: null, new: logoDrawn?.url ?? null }[logo];
  const iconUrl = icon === "new" ? (iconDrawn?.url ?? null) : icon === "keep" ? own(look.icon) : null;
  const tabUrl = icon === "new" ? (iconDrawn?.small ?? null) : icon === "keep" ? own(look.icon48) : null;
  const accent = HEX.test(hex) ? readableAccent(hex).accent : COLORS.tint;

  async function pick(what: "logo" | "icon", file: Blob | undefined) {
    if (!file || busy) return;
    setBusy(what);
    setError((e) => ({ ...e, [what]: undefined }));
    try {
      if (what === "logo") {
        drawnLogo([await drawLogo(file)]);
        setLogo("new");
      } else {
        drawnIcon(await drawIcons(file));
        setIcon("new");
      }
    } catch (e) {
      setError((now) => ({ ...now, [what]: e instanceof PictureError ? e.message : "Gambar ini tidak bisa disiapkan. Pilih gambar lain." }));
    } finally {
      setBusy(null);
    }
  }
  // A choice without a file: the file field starts empty again, and what was wrong with the last file is gone.
  const [turn, setTurn] = useState({ logo: 0, icon: 0 });
  function choose(what: "logo" | "icon", v: Choice) {
    (what === "logo" ? setLogo : setIcon)(v);
    setError((e) => ({ ...e, [what]: undefined }));
    setTurn((t) => ({ ...t, [what]: t[what] + 1 }));
  }
  const iconFromLogo = async () => {
    if (busy) return;
    setBusy("icon");
    const from = logo === "new" ? logoDrawn?.blobs[0] : logoUrl ? await fetch(logoUrl).then((r) => (r.ok ? r.blob() : undefined), () => undefined) : undefined;
    setBusy(null);
    if (from) await pick("icon", from);
    else setError((e) => ({ ...e, icon: "Logonya belum bisa dibaca. Coba lagi." }));
  };
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || busy) return;
    const f = new FormData(e.currentTarget);
    f.delete("pick");
    if (logo === "new" && logoDrawn) f.set("logo_file", logoDrawn.blobs[0], "logo.png");
    if (icon === "new" && iconDrawn) iconDrawn.blobs.forEach((b, i) => f.set(`ikon_${SIGN_IN_ICON_SIDES[i]}`, b, `ikon-${SIGN_IN_ICON_SIDES[i]}.png`));
    startTransition(() => action(f));
  }
  // What was changed elsewhere since the Owner last saved: the sign-in pages wait for this save.
  const changed = first || !look.enabled ? [] : [
    look.now.name !== look.name && "nama",
    (look.now.accent ?? "").toUpperCase() !== (look.accent ?? "").toUpperCase() && "warna",
  ].filter((x) => x !== false);
  const newLogo = !first && look.enabled && look.logo !== null && look.now.logo !== null && look.now.logo !== look.logo && logo === "keep";
  const touched = busy !== null || on !== (first || look.enabled) || name !== look.now.name || hex !== (look.now.accent ?? COLORS.tint).toUpperCase() || logo !== startLogo || icon !== "keep";
  return (
    <TwoStacks
      left={
        <form ref={form} method="post" onSubmit={submit} aria-label="Halaman masuk klinik" className="grid min-w-0">
          <ContextFields ctx={ctx} />
          <input type="hidden" name="seen" value={look.version} />
          <input type="hidden" name="tampil" value={on ? "on" : "off"} />
          <input type="hidden" name="logo" value={logo} />
          <input type="hidden" name="nama_lama" value={look.now.name} />
          <input type="hidden" name="aksen_lama" value={look.now.accent ?? ""} />
          <input type="hidden" name="logo_situs" value={look.now.logo ?? ""} />
          <input type="hidden" name="ikon" value={icon} />
          <FormSection title="Tampilan" description="Hanya Owner yang dapat mengubahnya."
            foot={<div className="grid min-w-0 gap-3"><FormNotice answer={state} /><FormFoot><Button type="submit" aria-disabled={pending || busy !== null || undefined} aria-busy={pending || undefined}>{pending ? "Menyimpan…" : "Simpan"}</Button></FormFoot></div>}>
            {changed.length > 0 && <p className="m-0 text-sm text-[var(--warning)] [grid-column:1/-1]">{`Sudah berubah sejak terakhir disimpan di sini: ${changed.join(", ")}. Halaman masuk memakainya setelah Anda menyimpan.`}</p>}
            {newLogo && <p className="m-0 text-sm text-[var(--warning)] [grid-column:1/-1]">Logo di Situs Klinik sudah diganti. Pilih Pakai Logo Situs Klinik untuk memakainya di sini.</p>}
            <FormRow label="Tampilkan identitas klinik" help="Bila mati, halaman masuk memakai tampilan KlinikMu." htmlFor="tampil-klinik">
              <Switch id="tampil-klinik" checked={on} onCheckedChange={setOn} />
            </FormRow>
            <PictureRow key={`logo-${turn.logo}`} locked={busy !== null} label="Logo" help="JPEG, PNG, atau WebP. Latar transparan boleh. Tampil juga di menu aplikasi dan di surat atau lembar A4 klinik selama identitas klinik ditampilkan. Dipakai juga sebagai logo di Situs Klinik setelah situs diterbitkan." shown={logoUrl}
              state={{ keep: look.logo ? "Terpasang" : "Belum ada. Yang tampil inisial klinik.", site: "Logo dari Situs Klinik", none: "Tanpa logo. Yang tampil inisial klinik.", new: "Logo baru, belum disimpan" }[logo]}
              busy={busy === "logo"} error={error.logo} onFile={(f) => void pick("logo", f)}>
              {look.now.logo && logo !== "site" && (logo !== "keep" || look.now.logo !== look.logo) && <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => choose("logo", "site")}>Pakai Logo Situs Klinik</Button>}
              {logoUrl && <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => choose("logo", "none")}>Tanpa Logo</Button>}
              {(logo !== startLogo || error.logo) && <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => choose("logo", startLogo)}>Batalkan</Button>}
            </PictureRow>
            <PictureRow key={`ikon-${turn.icon}`} locked={busy !== null} label="Ikon" help="Tampil di tab peramban dan di layar utama tablet atau HP. Paling bagus gambar persegi, minimal 512 piksel." shown={iconUrl}
              state={iconUrl ? (icon === "new" ? "Ikon baru, belum disimpan" : "Terpasang") : "Belum ada. Yang tampil ikon KlinikMu."}
              busy={busy === "icon"} error={error.icon} onFile={(f) => void pick("icon", f)}>
              {logoUrl && <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void iconFromLogo()}>Buat dari Logo</Button>}
              {iconUrl && <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => choose("icon", "none")}>Pakai Ikon KlinikMu</Button>}
              {(icon !== "keep" || error.icon) && <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => choose("icon", "keep")}>Batalkan</Button>}
            </PictureRow>
            <Field label="Nama klinik" error={state.fields?.nama} help="Nama yang sama dipakai di menu, struk, surat, dan pesan untuk pasien.">
              {(c) => <FormInput {...c} name="nama" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={60} required autoComplete="off" />}
            </Field>
            <Colour hex={hex} set={setHex} error={state.fields?.aksen} />
          </FormSection>
        </form>
      }
      right={<>
        <FormSection title="Pratinjau" stacked description="Belum dilihat staf sampai disimpan.">
          <div className="@container min-w-0 [grid-column:1/-1]"><Preview on={on} name={name} accent={accent} logo={logoUrl} icon={iconUrl} tab={tabUrl} /></div>
        </FormSection>
        <LinkCard ctx={ctx} look={look} link={link} renew={renew} touched={touched} />
      </>}
    />
  );
}

function LinkCard({ ctx, look, link, touched, renew: { state, action, pending } }: Shared & { link: string | null; touched: boolean; renew: Run }) {
  return (
    <FormSection title="Tautan masuk klinik" stacked description="Buka sekali di setiap komputer atau tablet klinik. Setelah itu halaman masuk di perangkat itu memakai tampilan klinik. Perangkat yang pernah dipakai masuk juga mengingatnya.">
      <div className="grid min-w-0 gap-3 [grid-column:1/-1]">
        {link ? (
          <>
            <p className="m-0 min-w-0 rounded-[var(--radius-field)] border border-border bg-muted/50 px-3 py-2 text-sm [overflow-wrap:anywhere]" data-sign-in-link="">{link}</p>
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              <CopyText text={link} name="tautan masuk" label="Salin Tautan" />
              {touched ? <p className={FIELD_HINT}>Simpan dulu perubahan di atas, baru tautannya bisa diganti.</p> : <form action={action} className="grid min-w-0 justify-items-start gap-3">
                <ContextFields ctx={ctx} />
                <input type="hidden" name="seen" value={look.version} />
                <ConfirmSubmit label="Ganti Tautan" variant="outline" pending={pending}
                  ask="Ganti tautan? Tautan lama dan perangkat yang memakainya kembali ke tampilan KlinikMu sampai ada staf yang masuk lagi di sana. Masuk tetap bisa." />
              </form>}
            </div>
            <p className={FIELD_HINT}>Tautan ini hanya mengubah tampilan. Untuk masuk tetap perlu email, kata sandi, dan kode.</p>
          </>
        ) : <p className="m-0 text-sm text-muted-foreground">Tautannya muncul setelah tampilan klinik disimpan dan dinyalakan.</p>}
        <FormNotice answer={state} />
      </div>
    </FormSection>
  );
}

/** The form starts again from what is stored after every save; the answers stay. */
export function SignInLookPanel({ ctx, look, link }: Shared & { link: string | null }) {
  const [saved, saveAction, saving] = useActionState<LookState, FormData>(saveLookAction, {});
  const [renewed, renewAction, renewing] = useActionState<LookState, FormData>(renewLinkAction, {});
  return <LookForm key={look.version} ctx={ctx} look={look} link={link} save={{ state: saved, action: saveAction, pending: saving }} renew={{ state: renewed, action: renewAction, pending: renewing }} />;
}
