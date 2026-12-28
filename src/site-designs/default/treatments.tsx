import type { TreatmentsPage, TreatmentView } from "../_contract";
import { TreatmentCard } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { EmptyNote, INTRO, PageHead } from "../_parts/section";
import { TEXT_LINK, WRAP } from "../_parts/style";

function renderCards(items: TreatmentView[], hidePrice: boolean, top: boolean) {
  if (items.length === 1) {
    return <TreatmentCard treatment={items[0]} wide hidePrice={hidePrice} first={top} />;
  }

  const gridClass =
    items.length === 2 || items.length === 4
      ? "grid gap-6 min-[700px]:grid-cols-2"
      : "grid gap-6 min-[700px]:grid-cols-2 min-[1024px]:grid-cols-3";

  return (
    <div className={gridClass}>
      {items.map((treatment, i) => (
        <TreatmentCard key={treatment.slug} treatment={treatment} hidePrice={hidePrice} first={top && i === 0} />
      ))}
    </div>
  );
}

/** Default treatment list page of the public clinic site. */
export function Treatments(model: TreatmentsPage) {
  const groups = model.groups;
  const hideCardPrice = Boolean(model.priceNote);
  const hasVisibleHeadings = groups.some((group) => group.label !== null);

  const head = (
    <PageHead>
      <h1>Perawatan</h1>
      {model.intro ? (
        <p className={INTRO}>
          {model.intro}
        </p>
      ) : null}
      {model.categories.length > 0 ? (
        <nav aria-label="Kategori perawatan" className="mt-6">
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {model.categories.map((category) => (
              <li key={category.href}>
                <a
                  href={category.href}
                  aria-current={category.current ? "page" : undefined}
                  className={
                    category.current
                      ? "inline-flex min-h-[44px] items-center rounded-[var(--site-r-button)] border border-[var(--tint)] bg-[var(--tint-soft)] px-4 text-[0.9375rem] font-semibold text-tint-ink no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      : "inline-flex min-h-[44px] items-center rounded-[var(--site-r-button)] border border-[var(--separator)] bg-white px-4 text-[0.9375rem] font-medium text-[var(--label)] no-underline transition-colors hover:border-[var(--tint)] hover:text-tint-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                  }
                >
                  {category.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </PageHead>
  );

  return (
    <SiteFrame site={model.site} cover={head}>
      <section
        aria-label={hasVisibleHeadings ? "Daftar perawatan" : undefined}
        aria-labelledby={hasVisibleHeadings ? undefined : "daftar-perawatan"}
        className="bg-white"
      >
        <div className={`${WRAP} py-[calc(var(--site-gap)/2)]`}>
          {!hasVisibleHeadings ? (
            <h2 id="daftar-perawatan" className="sr-only">
              Daftar perawatan
            </h2>
          ) : null}
          {model.priceNote ? (
            <p className="mb-6 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
              {model.priceNote}
            </p>
          ) : null}
          {groups.length === 0 ? (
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
          ) : hasVisibleHeadings ? (
            <div className="space-y-12">
              {groups.map((group, index) => {
                const headingId = `kategori-perawatan-${index + 1}`;
                return (
                  <div key={group.label ?? headingId}>
                    {group.label ? (
                      <h2 id={headingId} className="mb-6">
                        {group.label}
                      </h2>
                    ) : null}
                    {/* the heading names the category already */}
                    {renderCards(group.items.map((t) => ({ ...t, category: null })), hideCardPrice, index === 0)}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-10">
              {groups.map((group, index) => (
                <div key={index}>{renderCards(group.items, hideCardPrice, index === 0)}</div>
              ))}
            </div>
          )}
        </div>
      </section>
    </SiteFrame>
  );
}
