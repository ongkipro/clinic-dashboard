// The four subjects of DESIGN.md. In a file of its own: a part that runs in the browser needs these words, not the colour maths of tokens.ts.
/** What a menu area, a page tile or a figure is about (DESIGN.md Subjects). Never a status. */
export type Subject = "main" | "office" | "care" | "goods";
/** The class that gives an element the subject's colours: --c, --c-soft, --c-foot, --c-line, --c-lit, --e-lift (tokens.css). */
export const SUBJECT_CLASS: Record<Subject, "f1" | "f2" | "f3" | "f4"> = { main: "f1", office: "f2", care: "f3", goods: "f4" };
