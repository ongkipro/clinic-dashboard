"use client";
// Radix locks the page behind a modal menu or sheet with a <style> element, which the console's CSP refuses. Under <PlainLayers> the folded tabs
// (dashboard/tab-menu.tsx) and the phone sheet of a picker (picker-sheet.tsx) open without that lock: they still close by Escape and by a press outside,
// but the keyboard may leave them (leaving closes them). The clinic app does not use it.
import { createContext, useContext } from "react";

const Plain = createContext(false);
export const PlainLayers = ({ children }: { children: React.ReactNode }) => <Plain value={true}>{children}</Plain>;
export const usePlainLayers = () => useContext(Plain);
