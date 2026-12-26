import type { TreatmentsPage } from "../_contract";
import { SiteFrame } from "../_parts/frame";
import { EmptyNote } from "../_parts/section";
import { siteButton, TEXT_LINK, WITH_BAR, WRAP } from "../_parts/style";
import styles from "./design.module.css";
import { formatIndex, TreatmentIndexList } from "./pieces";

/** Editorial treatments index page for Contoh Studio. */
export function Treatments(model: TreatmentsPage) {
  const hidePrice = Boolean(model.priceNote);
  const nonEmptyGroups = model.groups.filter((group) => group.items.length > 0);

  return (
    <SiteFrame site={model.site}>
      <section className="bg-white text-[var(--label)]">
        <div className={`${WRAP} pt-8 pb-8 min-[700px]:pt-12 min-[700px]:pb-10`}>
          <div className="grid gap-6 min-[900px]:grid-cols-12 min-[900px]:items-end min-[900px]:gap-8">
            <div className="min-w-0 min-[900px]:col-span-7">
              <h1 className={styles.coverTitle}>Perawatan</h1>
            </div>
            {model.intro || model.site.book ? (
              <div className="grid min-w-0 content-start gap-5 min-[900px]:col-span-5">
                {model.intro ? (
                  <p className="m-0 text-[1.0625rem] leading-relaxed text-[var(--label-2)]">
                    {model.intro}
                  </p>
                ) : null}
                {model.site.book ? (
                  <div>
                    <a href={model.site.book} className={siteButton("default", WITH_BAR)}>
                      Buat Janji
                    </a>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {model.categories.length > 0 ? (
            <nav
              aria-label="Kategori perawatan"
              className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-[var(--separator)] pt-4"
            >
              {model.categories.map((category) => (
                <a
                  key={category.href}
                  href={category.href}
                  aria-current={category.current ? "page" : undefined}
                  className={
                    category.current
                      ? "inline-flex min-h-[44px] items-center text-[0.9375rem] font-semibold text-tint-ink underline decoration-2 underline-offset-8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      : "inline-flex min-h-[44px] items-center text-[0.9375rem] font-medium text-[var(--label-2)] no-underline transition-colors hover:text-tint-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                  }
                >
                  {category.label}
                </a>
              ))}
            </nav>
          ) : null}
        </div>
      </section>

      <section className="border-t border-[var(--separator)] bg-white">
        <div className={`${WRAP} py-[calc(var(--site-gap)/2)]`}>
          {model.priceNote ? (
            <p className="mb-8 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
              {model.priceNote}
            </p>
          ) : null}

          {nonEmptyGroups.length === 0 ? (
            <EmptyNote>
              Daftar perawatan sedang disiapkan.
              {model.site.whatsapp ? (
                <>
                  {" "}
                  <a
                    href={model.site.whatsapp.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={TEXT_LINK}
                  >
                    {model.site.whatsapp.label}
                  </a>
                </>
              ) : null}
            </EmptyNote>
          ) : (
            <div className="grid gap-14 min-[900px]:gap-16">
              {nonEmptyGroups.map((group, groupIdx) => {
                const start = nonEmptyGroups.slice(0, groupIdx).reduce((n, g) => n + g.items.length, 0); // numbers run on through the groups

                return (
                  <div key={group.label ?? `group-${groupIdx}`}>
                    {group.label ? (
                      <div className="mb-6 flex items-baseline gap-4">
                        <span
                          aria-hidden="true"
                          className={`${styles.numeral} shrink-0 text-[0.9375rem]`}
                        >
                          {formatIndex(groupIdx)}
                        </span>
                        <h2>{group.label}</h2>
                      </div>
                    ) : null}
                    <TreatmentIndexList
                      treatments={group.items}
                      hidePrice={hidePrice}
                      startIndex={start}
                      itemHeading={group.label ? "h3" : "h2"}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </SiteFrame>
  );
}
