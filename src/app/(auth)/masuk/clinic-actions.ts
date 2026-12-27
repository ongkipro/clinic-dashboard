"use server";
// "Bukan klinik Anda?" on the sign-in page: this browser forgets the clinic. Nothing is read or changed but the cookie.
import { redirect } from "next/navigation";
import { rememberLook } from "../../../modules/org/sign-in-look/device";

export async function forgetClinicAction(): Promise<void> {
  await rememberLook(null);
  redirect("/masuk");
}
