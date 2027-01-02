"use client";
// Shared mood context and stage wrapper for the sign-in reception drawing.
// Split state/setter contexts keep form components from re-rendering when the mood changes.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { type DayHour, type FocusTarget, type FormPhase, type Mood, moodWord } from "./mood-word";

const noop = () => undefined;
const MoodStateContext = createContext<Mood>("idle");
const MoodSetContext = createContext<(next: Mood) => void>(noop);

export function MoodProvider({ children }: { children: React.ReactNode }) {
  const [mood, setMood] = useState<Mood>("idle");
  return (
    <MoodSetContext.Provider value={setMood}>
      <MoodStateContext.Provider value={mood}>{children}</MoodStateContext.Provider>
    </MoodSetContext.Provider>
  );
}

type Told = { focus?: FocusTarget; shown?: boolean; phase?: FormPhase };

// The one-time code counts as the first field; the eye button belongs to the password.
function focusOf(form: HTMLFormElement, el: Element): FocusTarget {
  if (["email", "code"].includes(el.getAttribute("name") ?? "")) return "email";
  return form.querySelector("[name=password]")?.parentElement?.contains(el) ? "password" : "none";
}

/** What a form tells the drawing: where the focus is and how far the sending is, never what was typed. Without a MoodProvider
 *  (lock cover, vendor console) nothing listens. Put the three handlers of `watch` on the form by name (a spread could hide its method, HYG-AUDIT-105); `tell` the rest. */
export function useFormMood(form: React.RefObject<HTMLFormElement | null>) {
  const set = useContext(MoodSetContext);
  const now = useRef<Required<Told>>({ focus: "none", shown: false, phase: "ready" });
  const tell = (told: Told) => {
    Object.assign(now.current, told);
    set(moodWord(now.current));
  };
  // The autofocus ran before React was there.
  useEffect(() => {
    const el = document.activeElement;
    if (!el || !form.current?.contains(el)) return;
    now.current.focus = focusOf(form.current, el);
    set(moodWord(now.current));
  }, [form, set]);
  const watch = {
    onFocus: (e: React.FocusEvent<HTMLFormElement>) => tell({ focus: focusOf(e.currentTarget, e.target) }),
    onBlur: (e: React.FocusEvent<HTMLFormElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget)) tell({ focus: "none" });
    },
    // A refusal stays until the person types again, although the focus goes to the password at once.
    onInput: () => {
      if (now.current.phase === "refused") tell({ phase: "ready" });
    },
  };
  return { tell, watch };
}

const VIEW_W = 600;
const VIEW_H = 560;
const FACE_X = 322;
const FACE_Y = 300;
const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));

export function Stage({ hour, className, children }: { hour: DayHour; className?: string; children?: React.ReactNode }) {
  const mood = useContext(MoodStateContext);
  const stageRef = useRef<HTMLDivElement>(null);

  // Desktop pointer gaze: passive window listener, at most one CSS variable write per animation frame.
  useEffect(() => {
    const box = stageRef.current;
    if (!box || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    let raf = 0;
    let px = 0;
    let py = 0;
    let active = false;

    const flush = () => {
      raf = 0;
      const svg = box.querySelector("svg");
      const rect = (svg ?? box).getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const scale = Math.min(rect.width / VIEW_W, rect.height / VIEW_H);
      const originX = rect.left + (rect.width - VIEW_W * scale) / 2;
      const originY = rect.bottom - VIEW_H * scale;
      const faceX = originX + FACE_X * scale;
      const faceY = originY + FACE_Y * scale;
      const span = Math.max(260, Math.min(window.innerWidth, window.innerHeight) * 0.55);
      box.style.setProperty("--gx", clampUnit((px - faceX) / span).toFixed(3));
      box.style.setProperty("--gy", clampUnit((py - faceY) / span).toFixed(3));
    };

    const onMove = (e: PointerEvent) => {
      px = e.clientX;
      py = e.clientY;
      if (!raf) raf = window.requestAnimationFrame(flush);
    };

    const sync = () => {
      if (mq.matches && !active) {
        active = true;
        window.addEventListener("pointermove", onMove, { passive: true });
      } else if (!mq.matches && active) {
        active = false;
        window.removeEventListener("pointermove", onMove);
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
        box.style.removeProperty("--gx");
        box.style.removeProperty("--gy");
      }
    };

    sync();
    mq.addEventListener("change", sync);
    return () => {
      mq.removeEventListener("change", sync);
      if (active) window.removeEventListener("pointermove", onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  // iOS overlays the software keyboard without shrinking layout media queries; watch visualViewport.
  useEffect(() => {
    const box = stageRef.current;
    const vv = window.visualViewport;
    if (!box || !vv) return;
    const sync = () => {
      // The limits of the folded band in entry.module.css; times the scale, or zooming in would count as a keyboard.
      const limit = window.innerWidth < 700 ? 560 : window.innerWidth < 1024 ? 700 : 0;
      if (vv.height * vv.scale < limit) box.setAttribute("data-low", "");
      else box.removeAttribute("data-low");
    };
    sync();
    vv.addEventListener("resize", sync);
    window.addEventListener("resize", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);

  // A played part is cleared with the next change of mood, so the bell can nod again; one that still moves (the press itself took
  // the focus from a field) plays to its end.
  useEffect(() => {
    const box = stageRef.current;
    if (!box) return;
    for (const el of box.querySelectorAll("[data-playing]")) if (!el.getAnimations().length) el.removeAttribute("data-playing");
  }, [mood]);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const target = e.target instanceof Element ? e.target.closest("[data-play]") : null;
    if (!target) return;
    if (target.getAttribute("data-play") === "lamp") {
      target.toggleAttribute("data-on");
      return;
    }
    target.removeAttribute("data-playing");
    void target.getBoundingClientRect();
    target.setAttribute("data-playing", "");
  }

  return (
    <div
      ref={stageRef}
      aria-hidden="true"
      data-pose={mood}
      data-hour={hour}
      className={className}
      onPointerDown={onPointerDown}
    >
      {children}
    </div>
  );
}
