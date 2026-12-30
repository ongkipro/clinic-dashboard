import type { ReactNode } from "react";
import type { BranchPage, BranchView, DoctorView, TreatmentPlace, TreatmentView } from "../_contract";
import { OpenToday, WeekHours } from "./section";
import { CARD_LINK, siteButton, TEXT_LINK } from "./style";

export type TreatmentCardProps = {
  treatment: TreatmentView;
  wide?: boolean;
  hidePrice?: boolean;
  /** The first card of a page without a cover: its picture is the largest thing on the screen, so it is asked for at once; every other one when it comes near. */
  first?: boolean;
};

/** Single-link treatment card with optional 4:3 photo, category, 3-line purpose, price and duration. */
export function TreatmentCard({ treatment, wide = false, hidePrice = false, first = false }: TreatmentCardProps) {
  const showFooter = !hidePrice || Boolean(treatment.duration);

  const photo = treatment.photo ? (
    <div
      className={`aspect-[4/3] w-full overflow-hidden bg-[var(--surface-2)] ${
        wide ? "min-[700px]:h-full min-[700px]:min-h-[200px]" : ""
      }`}
    >
      <img
        src={treatment.photo.src}
        srcSet={treatment.photo.srcSet}
        sizes={wide ? "(min-width: 700px) 360px, calc(100vw - 2rem)" : "(min-width: 1024px) 340px, (min-width: 700px) 50vw, calc(100vw - 2rem)"}
        alt={treatment.photo.alt}
        loading={first ? "eager" : "lazy"}
        fetchPriority={first ? "high" : "auto"}
        className="block h-full w-full object-cover"
      />
    </div>
  ) : null;

  if (wide) {
    return (
      <a
        href={treatment.href}
        className={`${CARD_LINK} grid h-full overflow-hidden ${
          photo ? "min-[700px]:grid-cols-[minmax(0,320px)_minmax(0,1fr)]" : ""
        }`}
      >
        {photo}
        <div className={`grid min-w-0 gap-4 p-[var(--site-card-pad)] ${photo ? "min-[700px]:pl-6" : ""} min-[700px]:grid-cols-[minmax(0,1fr)_auto] min-[700px]:items-center min-[700px]:gap-8`}>
          <div className="min-w-0">
            {treatment.category ? (
              <p className="text-[0.8125rem] font-medium text-tint-ink">{treatment.category}</p>
            ) : null}
            <h3 className="mt-1">{treatment.name}</h3>
            <p className="mt-2 line-clamp-3 max-w-[60ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
              {treatment.purpose}
            </p>
          </div>
          {showFooter ? (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[0.9375rem] min-[700px]:flex-col min-[700px]:items-end min-[700px]:text-right">
              {!hidePrice ? (
                <span
                  className={
                    treatment.priced
                      ? "tabular-nums font-semibold text-[var(--label)]"
                      : "max-w-[24ch] text-[var(--label-2)]"
                  }
                >
                  {treatment.price}
                </span>
              ) : null}
              {treatment.duration ? (
                <span className="whitespace-nowrap text-[var(--label-2)]">{treatment.duration}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      </a>
    );
  }

  return (
    <a href={treatment.href} className={`${CARD_LINK} flex h-full flex-col overflow-hidden`}>
      {photo}
      <div className="flex flex-1 flex-col p-[var(--site-card-pad)]">
        {treatment.category ? (
          <p className="text-[0.8125rem] font-medium text-tint-ink">{treatment.category}</p>
        ) : null}
        <h3 className="mt-1">{treatment.name}</h3>
        <p className="mt-2 line-clamp-3 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
          {treatment.purpose}
        </p>
        {showFooter ? (
          <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pt-4 text-[0.9375rem]">
            {!hidePrice ? (
              <span
                className={
                  treatment.priced
                    ? "tabular-nums font-semibold text-[var(--label)]"
                    : "text-[var(--label-2)]"
                }
              >
                {treatment.price}
              </span>
            ) : null}
            {treatment.duration ? (
              <span className={`whitespace-nowrap text-[var(--label-2)] ${hidePrice ? "" : "ml-auto"}`}>{treatment.duration}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </a>
  );
}

export type PortraitProps = {
  doctor: DoctorView;
  size: "sm" | "md" | "lg";
};

/** Doctor photo or initials on --tint-soft in --tint-ink. */
export function Portrait({ doctor, size }: PortraitProps) {
  const frame =
    size === "sm"
      ? "h-20 w-20 shrink-0"
      : size === "lg"
        ? "aspect-[4/5] w-full max-w-[320px]"
        : "aspect-[4/5] w-full";

  if (doctor.photo) {
    return (
      <div className={`overflow-hidden rounded-[var(--site-r-photo)] bg-[var(--surface-2)] ${frame}`}>
        <img
          src={doctor.photo.src}
          srcSet={doctor.photo.srcSet}
          sizes={size === "sm" ? "80px" : size === "lg" ? "320px" : "(min-width: 1024px) 260px, 50vw"}
          loading={size === "lg" ? "eager" : "lazy"}
          fetchPriority={size === "lg" ? "high" : "auto"}
          alt={doctor.photo.alt}
          className="block h-full w-full object-cover object-top"
        />
      </div>
    );
  }

  // no photo: a round with the initials, never a large empty box
  const round = size === "sm" ? "h-20 w-20 text-[1.25rem]" : "h-28 w-28 text-[1.75rem]";
  return (
    <div aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full bg-[var(--tint-soft)] font-semibold text-tint-ink select-none ${size === "md" ? `rounded-[var(--site-r-photo)] text-[2rem] ${frame}` : round}`}>
      {doctor.initials}
    </div>
  );
}

export type DoctorCardProps = {
  doctor: DoctorView;
  wide?: boolean;
  plain?: boolean;
};

export function DoctorCard({ doctor, wide = false, plain = false }: DoctorCardProps) {
  if (wide) {
    return (
      <a
        href={doctor.href}
        className={`${CARD_LINK} flex max-w-[40rem] flex-wrap items-center gap-x-5 gap-y-4 p-[var(--site-card-pad)]`}
      >
        <Portrait doctor={doctor} size="sm" />
        <div className="min-w-[min(11rem,100%)] flex-1 [overflow-wrap:anywhere]">
          <h3>{doctor.name}</h3>
          {doctor.title ? (
            <p className="mt-1 text-[0.9375rem] font-medium text-tint-ink">{doctor.title}</p>
          ) : null}
          {doctor.practice ? (
            <p className="mt-1.5 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
              {doctor.practice}
            </p>
          ) : null}
        </div>
      </a>
    );
  }

  return (
    <a href={doctor.href} className={`group/doctor grid min-w-0 content-start gap-4 ${plain ? "max-[559px]:grid-cols-[auto_minmax(0,1fr)] max-[559px]:items-center" : ""} text-[var(--label)] no-underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ring)]`}>
      <Portrait doctor={doctor} size={plain ? "sm" : "md"} />
      <div className="min-w-0">
        <h3 className="transition-colors group-hover/doctor:text-tint-ink">{doctor.name}</h3>
        {doctor.title ? (
          <p className="mt-1 text-[0.875rem] font-medium text-tint-ink">{doctor.title}</p>
        ) : null}
        {doctor.practice ? (
          <p className="mt-1.5 text-[0.875rem] leading-relaxed text-[var(--label-2)]">
            {doctor.practice}
          </p>
        ) : null}
      </div>
    </a>
  );
}

/** Several doctors in a row. While none has a photo, a small round with the initials stands in: a big empty box would look like a missing picture. */
export function DoctorGrid({ doctors }: { doctors: DoctorView[] }) {
  if (doctors.length === 1) return <DoctorCard doctor={doctors[0]} wide />;
  const plain = doctors.every((d) => !d.photo);
  return (
    <ul className={`m-0 grid list-none gap-x-4 gap-y-8 p-0 min-[700px]:gap-x-6 min-[1024px]:grid-cols-4 ${plain ? "min-[560px]:grid-cols-2" : "grid-cols-2"}`}>
      {doctors.map((d) => <li key={d.slug} className="min-w-0"><DoctorCard doctor={d} plain={plain} /></li>)}
    </ul>
  );
}

/** The way to a branch: map and WhatsApp, both in a new tab. */
export function BranchWays({ branch, className }: { branch: Pick<BranchView, "name" | "map" | "whatsapp">; className?: string }) {
  if (!branch.map && !branch.whatsapp) return null;
  return (
    <p className={`flex flex-wrap items-center gap-x-6 gap-y-1 ${className ?? ""}`}>
      {branch.map ? <a href={branch.map} target="_blank" rel="noopener noreferrer" aria-label={`Peta ${branch.name}`} className={TEXT_LINK}>Peta</a> : null}
      {branch.whatsapp ? <a href={branch.whatsapp.href} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${branch.name}`} className={TEXT_LINK}>WhatsApp</a> : null}
    </p>
  );
}

/** The next day with other hours, said with its date: "Kamis, 1 Januari: Tutup sepanjang hari". The page of the branch lists them all. */
export function nextChange({ changes }: BranchView): string {
  const [next, ...more] = changes;
  return `${next.day}: ${next.text}${more.length > 0 ? `, dan ${more.length} perubahan lain` : ""}`;
}

/** A branch as one line of a list: name and address, today, the ways to it. Any number of them leaves no gap. */
export function BranchRow({ branch, as: Name = "h3" }: { branch: BranchView; as?: "h2" | "h3" }) {
  return (
    <li className="grid min-w-0 gap-x-10 gap-y-2 border-t border-[var(--separator)] py-6 min-[900px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] min-[900px]:items-center">
      <div className="min-w-0">
        <Name className="text-[length:var(--site-h3)]">
          <a href={branch.href} className="inline-flex min-h-[44px] items-center text-inherit no-underline hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
            {branch.name}
          </a>
        </Name>
        {branch.address ? <p className="m-0 max-w-[52ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">{branch.address}</p> : null}
      </div>
      <div className="min-w-0">
        <OpenToday text={branch.today} />
        {branch.changes.length > 0 ? <p className="m-0 mt-1 text-[0.9375rem] font-medium text-[var(--warning)]">{nextChange(branch)}</p> : null}
      </div>
      <BranchWays branch={branch} className="min-[900px]:justify-end" />
    </li>
  );
}

/** The one branch of a clinic: its address and ways at the left, the whole week at the right. */
export function OneBranch({ branch, as: Name = "h3" }: { branch: BranchView; as?: "h2" | "h3" }) {
  return (
    <div className={branch.week.length > 0 ? "grid gap-8 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] min-[900px]:items-start" : "max-w-[68ch]"}>
      <div className="min-w-0">
        <Name className="text-[length:var(--site-h3)]">
          <a href={branch.href} className="inline-flex min-h-[44px] items-center text-inherit no-underline hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">{branch.name}</a>
        </Name>
        {branch.address ? <p className="mt-1 max-w-[46ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">{branch.address}</p> : null}
        <OpenToday text={branch.today} className="mt-3" />
        {branch.changes.length > 0 ? <p className="mt-1.5 text-[0.9375rem] font-medium text-[var(--warning)]">{nextChange(branch)}</p> : null}
        <BranchWays branch={branch} className="mt-3" />
      </div>
      {branch.week.length > 0 ? <WeekHours branch={branch} /> : null}
    </div>
  );
}

/** A branch on the page of a treatment: where it is, today, the ways to it, its own price and Buat Janji. `mark` stands before the name. */
export function TreatmentPlaceRow({ branch, mark }: { branch: TreatmentPlace; mark?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-[var(--separator)] py-5">
      <div className="min-w-0">
        <div className="flex items-baseline gap-3">
          {mark}
          <h3>
            <a href={branch.href} className="inline-flex min-h-[44px] items-center text-inherit no-underline transition-colors hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] [overflow-wrap:anywhere]">{branch.name}</a>
          </h3>
        </div>
        {branch.address ? <p className="max-w-[52ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">{branch.address}</p> : null}
        <OpenToday text={branch.today} className="mt-1" />
        <BranchWays branch={branch} className="mt-1" />
      </div>
      {branch.price || branch.book ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {branch.price ? <p className="tabular-nums text-[0.9375rem] font-medium text-[var(--label)]">{branch.price}</p> : null}
          {branch.book ? <a href={branch.book} aria-label={`Buat Janji di ${branch.name}`} className={siteButton("outline", "shrink-0")}>Buat Janji</a> : null}
        </div>
      ) : null}
    </li>
  );
}

/** The treatments of a branch, one line each: the price there, or the sign that the line opens a page. */
export function BranchTreatments({ treatments, hidePrice }: { treatments: BranchPage["treatments"]; hidePrice: boolean }) {
  return (
    <ul className="m-0 list-none border-b border-[var(--separator)] p-0">
      {treatments.map((item) => (
        <li key={item.slug} className="border-t border-[var(--separator)]">
          <a href={item.href} className="flex min-h-[44px] items-baseline justify-between gap-x-6 py-4 text-[var(--label)] no-underline transition-colors hover:text-tint-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
            <h3 className="min-w-0">{item.name}</h3>
            {!hidePrice && item.price ? <span className="tabular-nums text-right text-[0.9375rem] text-[var(--label-2)]">{item.price}</span> : <span aria-hidden="true" className="text-[var(--label-2)]">›</span>}
          </a>
        </li>
      ))}
    </ul>
  );
}
