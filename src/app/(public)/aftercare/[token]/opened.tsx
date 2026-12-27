"use client";
// What stands behind the code, each part loaded only when the page draws it: before the code a phone gets otp-flow.tsx alone (CLINIC-SITE.md 7).
import dynamic from "next/dynamic";

export const AskForm = dynamic(() => import("./forms").then((m) => m.AskForm));
export const Instructions = dynamic(() => import("./forms").then((m) => m.Instructions));
export const LeavePage = dynamic(() => import("./forms").then((m) => m.LeavePage));
export const PayDeposit = dynamic(() => import("./forms").then((m) => m.PayDeposit));
export const PrevisitForm = dynamic(() => import("./forms").then((m) => m.PrevisitForm));
export const ProductsAgain = dynamic(() => import("./products-again").then((m) => m.ProductsAgain));
export const VisitActions = dynamic(() => import("./forms").then((m) => m.VisitActions));
export const OnlineCheckForm = dynamic(() => import("./online-check").then((m) => m.OnlineCheckForm));
export const PhoneNow = dynamic(() => import("./online-check").then((m) => m.PhoneNow));
