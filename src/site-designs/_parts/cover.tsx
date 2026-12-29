import type { ReactNode } from "react";
import type { Mood, Picture } from "../_contract";
import { SiteScene, type SceneKind } from "./scene";
import { longTitle, WRAP } from "./style";

export type CoverTone = "light" | "tint";

export type CoverProps = {
  mood: Mood;
  title: string;
  line?: string | null;
  picture: Picture | null;
  scene?: SceneKind;
  actions?: ReactNode | ((tone: CoverTone) => ReactNode);
  facts?: ReactNode | ((tone: CoverTone) => ReactNode);
  onlyText?: boolean;
};

/** Hero cover. This is the only component that reads `mood`. */
export function Cover({
  mood,
  title,
  line,
  picture,
  scene = "resepsi",
  actions,
  facts,
  onlyText = false,
}: CoverProps) {
  const isTegas = mood === "tegas";
  const isHangat = mood === "hangat";
  const tone: CoverTone = isTegas ? "tint" : "light";

  const renderedActions = typeof actions === "function" ? actions(tone) : actions;
  const renderedFacts = typeof facts === "function" ? facts(tone) : facts;

  const media = onlyText ? null : picture ? (
    <img
      src={picture.src}
      srcSet={picture.srcSet}
      sizes="(min-width: 700px) 560px, 100vw"
      width={1200}
      height={900}
      fetchPriority="high"
      alt={picture.alt}
      className="block h-full w-full object-cover"
    />
  ) : (
    <SiteScene kind={scene} className="block h-full w-full" />
  );

  const textBlock = (
    <div className="flex min-w-0 flex-col gap-4">
      <h1 className={longTitle(title)}>{title}</h1>
      {line ? (
        <p
          className={`max-w-[52ch] text-[1.0625rem] leading-relaxed min-[700px]:text-[1.125rem] ${
            isTegas ? "text-white/90" : "text-[var(--label-2)]"
          }`}
        >
          {line}
        </p>
      ) : null}
      {renderedFacts ? <div className="min-w-0">{renderedFacts}</div> : null}
      {renderedActions ? (
        <div className="mt-1 flex flex-wrap items-center gap-3 empty:hidden">{renderedActions}</div>
      ) : null}
    </div>
  );

  if (isTegas) {
    return (
      <section className="overflow-hidden bg-[var(--tint)] text-white">
        {onlyText ? (
          <div className={`${WRAP} py-8 min-[700px]:py-16`}>
            <div className="max-w-[68ch]">{textBlock}</div>
          </div>
        ) : (
          <div className="grid min-[700px]:min-h-[460px] min-[700px]:grid-cols-2">
            <div className="w-full max-w-[calc(var(--site-width)/2)] px-4 pt-6 pb-8 min-[700px]:px-6 min-[700px]:ml-auto min-[700px]:self-center min-[700px]:py-14 min-[700px]:pr-10 min-[1100px]:pl-8">
              {textBlock}
            </div>
            <div
              className={`min-w-0 overflow-hidden ${
                picture
                  ? "aspect-[4/3] w-full min-[700px]:aspect-auto min-[700px]:h-full"
                  : "aspect-[4/3] w-full max-[699px]:max-h-[180px] min-[700px]:aspect-auto min-[700px]:h-full"
              }`}
            >
              {media}
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="bg-[var(--site-ground)] text-[var(--label)]">
      <div className={`${WRAP} pt-6 pb-8 min-[700px]:py-14`}>
        {onlyText ? (
          <div className="max-w-[68ch]">{textBlock}</div>
        ) : isHangat ? (
          <div className="grid items-center gap-8 min-[700px]:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] min-[1000px]:gap-12">
            <div className="min-w-0 min-[700px]:self-end min-[700px]:pb-8">{textBlock}</div>
            <div
              className={`w-full max-w-[420px] overflow-hidden rounded-t-[999px] rounded-b-[var(--site-r-photo)] min-[700px]:justify-self-end ${
                picture ? "aspect-[4/5]" : "aspect-[4/5] max-[699px]:max-h-[180px]"
              }`}
            >
              {media}
            </div>
          </div>
        ) : (
          <div className="grid items-center gap-8 min-[700px]:grid-cols-[minmax(0,1fr)_minmax(0,1.04fr)] min-[1000px]:gap-12">
            {textBlock}
            <div
              className={`w-full overflow-hidden rounded-[var(--site-r-photo)] ${
                picture ? "aspect-[4/3]" : "aspect-[4/3] max-[699px]:max-h-[180px]"
              }`}
            >
              {media}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
