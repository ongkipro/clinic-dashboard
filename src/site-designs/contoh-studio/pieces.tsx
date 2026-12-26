import type { ReactNode } from "react";
import type { DoctorView, Link, TreatmentView } from "../_contract";
import { TEXT_LINK, WRAP } from "../_parts/style";
import styles from "./design.module.css";

/** Two-digit editorial index numeral: 01, 02, 03. */
export function formatIndex(index: number): string {
  return String(index + 1).padStart(2, "0");
}

export type EditorialSectionProps = {
  id: string;
  indexLabel?: string;
  title: string;
  more?: Link | null;
  tone?: "plain" | "ground";
  children: ReactNode;
};

/** Asymmetric editorial section band with optional index numeral, hairline header, and right link. */
export function EditorialSection({
  id,
  indexLabel,
  title,
  more,
  tone = "plain",
  children,
}: EditorialSectionProps) {
  return (
    <section
      aria-labelledby={id}
      className={
        tone === "ground"
          ? "border-t border-[var(--separator)] bg-[var(--site-ground)]"
          : "border-t border-[var(--separator)] bg-white"
      }
    >
      <div className={`${WRAP} py-[calc(var(--site-gap)/2)]`}>
        <div className="mb-8 grid gap-4 pb-5 min-[900px]:mb-10 min-[900px]:grid-cols-12 min-[900px]:items-end">
          <div className="flex min-w-0 items-baseline gap-4 min-[900px]:col-span-8">
            {indexLabel ? (
              <span aria-hidden="true" className={`${styles.numeral} shrink-0 text-[0.9375rem]`}>
                {indexLabel}
              </span>
            ) : null}
            <h2 id={id}>{title}</h2>
          </div>
          {more ? (
            <div className="min-[900px]:col-span-4 min-[900px]:justify-self-end">
              <a href={more.href} className={`${TEXT_LINK} text-[0.9375rem]`}>
                {more.label}
              </a>
            </div>
          ) : null}
        </div>
        {children}
      </div>
    </section>
  );
}

/** Editorial architectural SVG field in --tint and white when no cover picture is published. */
export function CoverArtwork() {
  return (
    <div className={`${styles.coverArt} h-full w-full overflow-hidden`} aria-hidden="true">
      <svg
        viewBox="0 0 1200 520"
        preserveAspectRatio="xMidYMid slice"
        className="block h-full w-full"
        focusable="false"
      >
        <rect x="0" y="0" width="1200" height="520" className={styles.artPlane1} />
        <polygon points="0,0 560,0 410,520 0,520" className={styles.artPlane2} />
        <path d="M 740 0 A 420 420 0 0 0 1160 420 L 1200 420 L 1200 0 Z" className={styles.artPlaneWhite} />
        <path d="M 160 520 A 360 360 0 0 1 880 520 Z" className={styles.artPlane3} />
        <circle cx="940" cy="140" r="240" strokeWidth="1.5" className={styles.artStrokeLight} />
        <circle cx="520" cy="520" r="360" strokeWidth="1.25" className={styles.artStrokeMid} />
        <line x1="0" y1="340" x2="1200" y2="340" strokeWidth="1" className={styles.artStrokeLight} />
        <line x1="480" y1="0" x2="480" y2="520" strokeWidth="1" className={styles.artStrokeLight} />
      </svg>
    </div>
  );
}

export type TreatmentIndexListProps = {
  treatments: TreatmentView[];
  hidePrice?: boolean;
  startIndex?: number;
  itemHeading?: "h2" | "h3";
};

/** Table-of-contents treatment list: numeral, display name, purpose, duration, price, optional square photo. */
export function TreatmentIndexList({
  treatments,
  hidePrice = false,
  startIndex = 0,
  itemHeading = "h3",
}: TreatmentIndexListProps) {
  if (treatments.length === 0) return null;
  const Heading = itemHeading;

  return (
    <ol className="m-0 list-none border-t border-[var(--separator)] p-0">
      {treatments.map((treatment, idx) => {
        const number = formatIndex(startIndex + idx);
        const hasPhoto = Boolean(treatment.photo);

        return (
          <li key={treatment.slug} className="border-b border-[var(--separator)]">
            <a
              href={treatment.href}
              className={`${styles.tocLink} group/row grid min-h-[44px] grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3 py-5 text-[var(--label)] no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] min-[900px]:grid-cols-12 min-[900px]:items-baseline min-[900px]:gap-x-6 min-[900px]:py-6`}
            >
              {/* Numeral and title column */}
              <div
                className={`min-w-0 ${
                  hasPhoto ? "min-[900px]:col-span-5" : "min-[900px]:col-span-6"
                }`}
              >
                <div className="flex items-baseline gap-3 min-[900px]:gap-4">
                  <span aria-hidden="true" className={`${styles.numeral} shrink-0 text-[0.875rem]`}>
                    {number}
                  </span>
                  <div className="min-w-0">
                    {treatment.category ? (
                      <p className={`${styles.kicker} m-0 mb-1`}>{treatment.category}</p>
                    ) : null}
                    <Heading
                      className={`${styles.display} m-0 text-[length:var(--site-h3)] text-[var(--label)] transition-colors group-hover/row:text-tint-ink`}
                    >
                      {treatment.name}
                    </Heading>
                  </div>
                </div>
                <p className="mt-2 pl-7 text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere] min-[900px]:pl-8">
                  {treatment.purpose}
                </p>
              </div>

              {/* Mobile square photo aligned right beside title */}
              {treatment.photo ? (
                <div className="h-16 w-16 shrink-0 overflow-hidden bg-[var(--surface-2)] min-[900px]:hidden">
                  <img
                    loading="lazy"
                    src={treatment.photo.src}
                    srcSet={treatment.photo.srcSet}
                    sizes="64px"
                    alt={treatment.photo.alt}
                    className="block h-full w-full object-cover"
                  />
                </div>
              ) : null}

              {/* Duration and price columns */}
              <div
                className={`col-span-2 flex flex-wrap items-baseline gap-x-6 gap-y-1 pl-7 text-[0.9375rem] min-[900px]:col-span-2 min-[900px]:block min-[900px]:pl-0 ${
                  treatment.duration ? "" : "max-[899px]:hidden"
                }`}
              >
                {treatment.duration ? (
                  <span className="whitespace-nowrap text-[var(--label-2)]">
                    {treatment.duration}
                  </span>
                ) : null}
                {!hidePrice ? (
                  <span
                    className={`min-[900px]:hidden ${
                      treatment.priced
                        ? "tabular-nums font-medium text-[var(--label)]"
                        : "text-[var(--label-2)]"
                    } [overflow-wrap:anywhere]`}
                  >
                    {treatment.price}
                  </span>
                ) : null}
              </div>

              {!hidePrice ? (
                <div
                  className={`hidden min-w-0 text-[0.9375rem] min-[900px]:block min-[900px]:text-right ${
                    hasPhoto ? "min-[900px]:col-span-3" : "min-[900px]:col-span-4"
                  }`}
                >
                  <span
                    className={`${
                      treatment.priced
                        ? "tabular-nums font-medium text-[var(--label)]"
                        : "text-[var(--label-2)]"
                    } [overflow-wrap:anywhere]`}
                  >
                    {treatment.price}
                  </span>
                </div>
              ) : (
                <div
                  className={
                    hasPhoto ? "hidden min-[900px]:col-span-3 min-[900px]:block" : "hidden min-[900px]:col-span-4 min-[900px]:block"
                  }
                />
              )}

              {/* Mobile price when duration is absent */}
              {!hidePrice && !treatment.duration ? (
                <div className="col-span-2 pl-7 text-[0.9375rem] min-[900px]:hidden">
                  <span
                    className={`${
                      treatment.priced
                        ? "tabular-nums font-medium text-[var(--label)]"
                        : "text-[var(--label-2)]"
                    } [overflow-wrap:anywhere]`}
                  >
                    {treatment.price}
                  </span>
                </div>
              ) : null}

              {/* Desktop square photo at right of row */}
              {treatment.photo ? (
                <div className="hidden min-[900px]:col-span-2 min-[900px]:flex min-[900px]:justify-end min-[900px]:self-center">
                  <div className="h-20 w-20 shrink-0 overflow-hidden bg-[var(--surface-2)]">
                    <img
                      loading="lazy"
                      src={treatment.photo.src}
                      srcSet={treatment.photo.srcSet}
                      sizes="80px"
                      alt={treatment.photo.alt}
                      className="block h-full w-full object-cover"
                    />
                  </div>
                </div>
              ) : null}
            </a>
          </li>
        );
      })}
    </ol>
  );
}

export type SimpleTreatmentItem = {
  slug: string;
  name: string;
  href: string;
  price: string | null;
};

export type SimpleTreatmentIndexListProps = {
  treatments: SimpleTreatmentItem[];
  hidePrice?: boolean;
};

/** Compact table-of-contents list for branch pages (name and optional price). */
export function SimpleTreatmentIndexList({
  treatments,
  hidePrice = false,
}: SimpleTreatmentIndexListProps) {
  if (treatments.length === 0) return null;

  return (
    <ol className="m-0 list-none border-t border-[var(--separator)] p-0">
      {treatments.map((treatment, idx) => (
        <li key={treatment.slug} className="border-b border-[var(--separator)]">
          <a
            href={treatment.href}
            className={`${styles.tocLink} group/row grid min-h-[44px] gap-x-6 gap-y-2 py-5 text-[var(--label)] no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] min-[700px]:grid-cols-12 min-[700px]:items-baseline`}
          >
            <div className="flex min-w-0 items-baseline gap-4 min-[700px]:col-span-8">
              <span aria-hidden="true" className={`${styles.numeral} shrink-0 text-[0.875rem]`}>
                {formatIndex(idx)}
              </span>
              <h3
                className={`${styles.display} m-0 text-[length:var(--site-h3)] text-[var(--label)] transition-colors group-hover/row:text-tint-ink`}
              >
                {treatment.name}
              </h3>
            </div>
            {!hidePrice && treatment.price ? (
              <div className="pl-8 text-[0.9375rem] tabular-nums text-[var(--label-2)] [overflow-wrap:anywhere] min-[700px]:col-span-4 min-[700px]:pl-0 min-[700px]:text-right">
                {treatment.price}
              </div>
            ) : null}
          </a>
        </li>
      ))}
    </ol>
  );
}

export type DoctorIndexListProps = {
  doctors: DoctorView[];
  itemHeading?: "h2" | "h3";
};

/** Editorial row list of doctors with display name, title, practice, and small square portrait or initials. */
export function DoctorIndexList({ doctors, itemHeading = "h3" }: DoctorIndexListProps) {
  if (doctors.length === 0) return null;
  const Heading = itemHeading;

  return (
    <ul className="m-0 list-none border-t border-[var(--separator)] p-0">
      {doctors.map((doctor) => (
        <li key={doctor.slug} className="border-b border-[var(--separator)]">
          <a
            href={doctor.href}
            className={`${styles.tocLink} group/doc grid min-h-[44px] grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-2 py-5 text-[var(--label)] no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] min-[900px]:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] min-[900px]:gap-x-6`}
          >
            <div>
              {doctor.photo ? (
                <div className="h-14 w-14 shrink-0 overflow-hidden bg-[var(--surface-2)] min-[700px]:h-16 min-[700px]:w-16">
                  <img
                    loading="lazy"
                    src={doctor.photo.src}
                    srcSet={doctor.photo.srcSet}
                    sizes="64px"
                    alt={doctor.photo.alt}
                    className="block h-full w-full object-cover object-top"
                  />
                </div>
              ) : (
                <div
                  aria-hidden="true"
                  className={`${styles.display} flex h-14 w-14 shrink-0 select-none items-center justify-center bg-[var(--tint-soft)] text-[1.125rem] text-tint-ink min-[700px]:h-16 min-[700px]:w-16`}
                >
                  {doctor.initials}
                </div>
              )}
            </div>

            <div className="min-w-0">
              <Heading
                className={`${styles.display} m-0 text-[length:var(--site-h3)] text-[var(--label)] transition-colors group-hover/doc:text-tint-ink`}
              >
                {doctor.name}
              </Heading>
              {doctor.title ? (
                <p className="mt-1 text-[0.9375rem] font-medium text-tint-ink [overflow-wrap:anywhere]">
                  {doctor.title}
                </p>
              ) : null}
            </div>

            {doctor.practice ? (
              <p className="col-span-2 m-0 text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere] min-[900px]:col-span-1 min-[900px]:text-right">
                {doctor.practice}
              </p>
            ) : null}
          </a>
        </li>
      ))}
    </ul>
  );
}
