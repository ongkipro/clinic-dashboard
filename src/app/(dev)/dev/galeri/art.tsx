// Own icons, scenes and portraits (src/components/art) for browser checks: every drawing at the sizes it is used in and
// large, and each area icon on a real control so hover, keyboard focus and tap can be tried.
import { AREA_ICON, KosongIcon } from "@/components/art/icons";
import * as portraits from "@/components/art/portraits";
import * as scenes from "@/components/art/scenes";
import { NAV } from "@/components/shell/nav";
import { personTone, Tile } from "@/components/ui/tile";

const LABEL: Record<string, string> = { ...Object.fromEntries(NAV.map((g) => [g.id, g.label])), saya: "Saya" };
const PERSON: Record<keyof typeof portraits, string> = {
  FrontDeskPortrait: "Resepsionis",
  DoctorPortrait: "Dokter",
  TherapistPortrait: "Terapis",
  OwnerPortrait: "Pemilik",
  PharmacistPortrait: "Apoteker",
};
const spaced = (name: string) => name.replace(/Scene$/, "").replace(/([a-z])([A-Z])/g, "$1 $2");

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-labelledby={title}>
      <h2 id={title} className="m-0 text-[1.18rem] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function ArtGallery() {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8" data-gallery="art">
      <Part title="Bidang">
        {/* The layer of styles/layer.css without a part of its own: tile, chip, press, soft button and a box that is one link. */}
        <nav aria-label="Contoh menu" className="chip-track grid max-w-[16rem] rounded-[var(--radius-group)] bg-sidebar p-2">
          {NAV.map((g, i) => (
            <a key={g.id} href="#Bidang" aria-current={i === 0 ? "page" : undefined} className="chip-item flex min-h-[var(--target)] min-w-0 items-center gap-2 rounded-md px-1 text-sm text-foreground no-underline">
              <Tile icon={AREA_ICON[g.id as keyof typeof AREA_ICON]} subject={g.subject} size="sm" />
              {g.label}
            </a>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-3">
          {(["main", "office", "care", "goods", undefined] as const).map((subject) => (
            <span key={subject ?? "netral"} className="flex flex-wrap items-center gap-2 text-sm">
              <Tile icon={KosongIcon} subject={subject} />
              <Tile icon={KosongIcon} subject={subject} size="lg" solid />
              <Tile icon={KosongIcon} subject={subject} size="xl" />
              {subject ?? "netral"}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="press soft-button inline-flex min-h-[var(--target)] items-center rounded-md px-4 text-sm font-medium">Langkah berikut</button>
          <button type="button" disabled className="press soft-button inline-flex min-h-[var(--target)] items-center rounded-md border px-4 text-sm font-medium">Belum bisa</button>
          {Object.values(PERSON).map((name) => (
            <span key={name} aria-hidden="true" className={`person-mark size-8 text-xs ${personTone(name)}`}>{name.slice(0, 2).toUpperCase()}</span>
          ))}
        </div>
      </Part>
      <Part title="Ikon area">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-2">
          {Object.entries(AREA_ICON).map(([id, Icon]) => (
            <button
              key={id}
              type="button"
              className="flex min-h-[var(--target)] min-w-0 items-center gap-2 rounded-[var(--radius-field)] border border-border bg-card px-3 text-left text-sm hover:bg-accent"
            >
              <Icon className="size-4" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{LABEL[id] ?? id}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-4 rounded-[var(--radius-group)] border border-border bg-card p-4">
          {[...Object.entries(AREA_ICON), ["kosong", KosongIcon] as const].map(([id, Icon]) => (
            <span key={id} className="flex items-end gap-2">
              <Icon className="size-5" />
              <Icon className="size-16" />
            </span>
          ))}
        </div>
      </Part>
      <Part title="Rekan klinik">
        {Object.entries(portraits).map(([name, Portrait]) => (
          <div key={name} className="@container rounded-[var(--radius-group)] border border-border bg-card p-4">
            <div className="flex min-w-0 items-center gap-3">
              <Portrait />
              <p className="m-0 min-w-0 text-sm">Selamat pagi. ({PERSON[name as keyof typeof portraits]})</p>
            </div>
          </div>
        ))}
      </Part>
      <Part title="Adegan">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3">
          {Object.entries(scenes).map(([name, Scene]) => (
            <div key={name} className="@container min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-4">
              <div className="flex min-w-0 items-center gap-4">
                <Scene />
                <p className="m-0 min-w-0 text-sm text-muted-foreground">{spaced(name)}</p>
              </div>
            </div>
          ))}
        </div>
      </Part>
    </div>
  );
}
