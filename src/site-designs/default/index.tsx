// The default design of every clinic's public site. Booking, the policies and the not-found page are no design's (CLINIC-SITE.md 1).
import type { Design } from "../_contract";
import { Branch } from "./branch";
import { Branches } from "./branches";
import { Doctor } from "./doctor";
import { Doctors } from "./doctors";
import { Home } from "./home";
import { Treatment } from "./treatment";
import { Treatments } from "./treatments";

export const defaultDesign: Design = { home: Home, treatments: Treatments, treatment: Treatment, doctors: Doctors, doctor: Doctor, branches: Branches, branch: Branch };
