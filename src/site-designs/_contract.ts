// What a design of the public clinic site gets (CLINIC-SITE.md 1, 5, 6): plain data, ready to show. The default design and every custom design draw
// the same models; modules/public-site/pages.ts builds them from the published copy. A new field is added here first, for all designs. Nothing in here
// is a database id, a price the clinic does not publish, or anything about a patient.
export const CONTRACT = 1;

export const MOODS = ["tenang", "hangat", "tegas"] as const;
export type Mood = (typeof MOODS)[number];
export const SECTIONS = ["perawatan", "dokter", "cabang", "cara"] as const;
export type SectionId = (typeof SECTIONS)[number];
export const COVERS = ["foto", "gambar"] as const;

export type Link = { href: string; label: string };
export type WhatsApp = Link | null; // "Tanya lewat WhatsApp"; opens in a new tab
export type Picture = { src: string; alt: string; srcSet?: string; caption?: string | null };

export type SiteInfo = {
  brand: string;
  line: string | null; // the clinic's one line
  city: string | null; // only when every branch is in one city
  logo: string | null;
  mood: Mood;
  home: string;
  menu: { label: string; href: string; current: boolean }[]; // only the sections the clinic shows
  legal: Link[]; // the three policies, always in the footer
  branches: BranchView[]; // every branch, for the footer; [] when the clinic hides its branches
  book: string | null; // Buat Janji of this page; null while booking, and while the clinic cannot take a booking online: then `whatsapp` is the main button
  whatsapp: WhatsApp; // the number that fits this page; null: no button at all, the address and the hours stand for it
};

export type BranchView = {
  slug: string;
  name: string;
  href: string;
  address: string | null;
  map: string | null; // outside link, new tab
  whatsapp: WhatsApp;
  book: string | null; // null: no booking online now
  zone: string; // WIB, WITA, WIT
  today: string | null; // "Buka hari ini 09.00 sampai 18.00", "Hari ini tutup"; null when no hours are known
  week: { day: string; hours: string; today: boolean }[]; // Monday first; [] when no hours are known
  changes: { day: string; text: string }[]; // closures of the next 30 days
  licence: string | null; // licence number, only when the clinic shows it
};

export type TreatmentView = {
  slug: string;
  name: string;
  href: string;
  purpose: string;
  category: string | null; // label
  duration: string | null;
  price: string; // the published price ("Mulai dari Rp..." when branches differ), or the sentence that it is explained at the consultation; never shortened
  priced: boolean; // false: `price` is that sentence
  photo: Picture | null;
};

/** A branch on the page of a treatment: its own exact price; `book` only with several branches. */
export type TreatmentPlace = Pick<BranchView, "slug" | "name" | "href" | "address" | "map" | "whatsapp" | "today"> & { price: string | null; book: string | null };

export type DoctorView = {
  slug: string;
  name: string;
  href: string;
  title: string | null;
  photo: Picture | null;
  initials: string;
  practice: string | null; // "Praktik di Cabang BSD dan Cabang Senopati"
  focus: string[];
  schedule: string | null;
  sip: { branch: string; number: string }[];
  book: string | null; // null: no booking online now
};

type Base = { site: SiteInfo };
export type HomePage = Base & {
  page: "home";
  cover: Picture | null; // null: draw a SiteScene
  sections: SectionId[]; // in the clinic's order, only those with something to show: no treatment, no "perawatan"; no booking online, no "cara"
  treatments: TreatmentView[]; // at most 6
  treatmentCount: number;
  treatmentsHref: string | null; // null: the clinic hides the page, or nothing stands on it yet
  priceNote: string | null; // said once when no price is published
  doctors: DoctorView[]; // at most 4
  doctorCount: number;
  doctorsHref: string;
  branches: BranchView[];
  branchesHref: string;
  steps: { title: string; text: string }[];
};
export type TreatmentsPage = Base & {
  page: "treatments";
  intro: string;
  categories: { label: string; href: string; current: boolean }[]; // [] with fewer than two
  groups: { label: string | null; items: TreatmentView[] }[];
  priceNote: string | null;
};
export type TreatmentPage = Base & {
  page: "treatment";
  back: Link;
  treatment: TreatmentView;
  facts: { label: string; value: string }[];
  caution: string | null; // must be shown in full
  priceDetail: string | null; // what the price includes
  result: string; // must be shown: "Hasil setiap orang berbeda."
  book: string | null; // null: not bookable online
  branches: TreatmentPlace[]; // where it is given; [] when the clinic hides its branches
  doctors: DoctorView[]; // practise at a branch that offers it; not "perform it"
};
export type DoctorsPage = Base & { page: "doctors"; intro: string; doctors: DoctorView[] };
export type DoctorPage = Base & { page: "doctor"; back: Link; doctor: DoctorView; branches: BranchView[] }; // branches: where they practise
export type BranchesPage = Base & { page: "branches"; intro: string; branches: BranchView[] };
export type BranchPage = Base & {
  page: "branch";
  back: Link;
  branch: BranchView;
  treatments: { slug: string; name: string; href: string; price: string | null }[];
  priceNote: string | null;
  doctors: DoctorView[];
};

export type PageModel = HomePage | TreatmentsPage | TreatmentPage | DoctorsPage | DoctorPage | BranchesPage | BranchPage;
export type PageId = PageModel["page"];
export type PageOf<K extends PageId> = Extract<PageModel, { page: K }>;
export type Design = { [K in PageId]: (model: PageOf<K>) => React.ReactNode };
