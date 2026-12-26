import type { BranchesPage } from "../_contract";
import { BranchRow, OneBranch } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { EmptyNote, INTRO, PageHead } from "../_parts/section";
import { WRAP } from "../_parts/style";

/** Default branch list page of the public clinic site. */
export function Branches(model: BranchesPage) {
  const singleBranch = model.branches.length === 1 ? model.branches[0] : null;

  const head = (
    <PageHead>
      <h1>Cabang</h1>
      {model.intro ? (
        <p className={INTRO}>
          {model.intro}
        </p>
      ) : null}
    </PageHead>
  );

  return (
    <SiteFrame site={model.site} cover={head}>
      <section aria-label="Daftar cabang" className="bg-white">
        <div className={`${WRAP} py-[calc(var(--site-gap)/2)]`}>
          {model.branches.length === 0 ? (
            <EmptyNote>Informasi cabang belum tersedia.</EmptyNote>
          ) : singleBranch ? (
            <OneBranch branch={singleBranch} as="h2" />
          ) : (
            <ul className="m-0 list-none border-b border-[var(--separator)] p-0">
              {model.branches.map((branch) => (
                <BranchRow key={branch.slug} branch={branch} as="h2" />
              ))}
            </ul>
          )}
        </div>
      </section>
    </SiteFrame>
  );
}
