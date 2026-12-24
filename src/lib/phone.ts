// "+6281100000999" → "+62 811-0000-0999" for reading only: links and stored values keep the plain digits. Mobile numbers (+628…) only: any
// other shape (a landline, whose area code has two or three digits, a masked or a foreign number) comes back as it is.
export const formatPhone = (phone: string) => phone.replace(/^\+62(8\d{2})(\d{4})(\d{2,5})$/, "+62 $1-$2-$3");
