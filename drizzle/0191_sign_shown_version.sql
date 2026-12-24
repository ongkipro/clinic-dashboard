-- HYG-AUDIT-90 (PR-13, D-01, D-04): Tanda Tangani signs only what the page showed. The sign form posts the stored version it was
-- rendered from (examinations.updated_at, medical_letters.updated_at; exam_save and letter_save move them) and the signing transaction
-- refuses a draft saved since (ERR_VERSION_CONFLICT: stale_version), under the row lock the signature is written with, so there is no
-- check-then-sign gap. That version covers the SOAP fields and the letter's text; face-map marks and fact verifications do not move it.
-- Signing does not move it either, so a retry with the signed version still returns it, and a page that showed an older text is refused
-- after the signature too. Two overloads: each checks the version, then calls the one-argument body (0071, 0075), which keeps every check of its
-- own (factor, tenant, branch, author, state) and returns the stored version when the document is already signed.
-- Expand-only: the one-argument functions stay for the previous image; a later migration revokes them from clinic_app.

CREATE FUNCTION public.record_sign(p_exam uuid, p_shown timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
  e public.examinations;
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam FOR UPDATE;
  -- Another branch's or doctor's examination is refused by record_sign itself, with its own code.
  IF e.branch_id = a.branch_id AND public.app_branch_allowed(e.branch_id) AND e.author_id = a.staff_id AND e.updated_at <> p_shown THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  RETURN public.record_sign(p_exam);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_sign(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_sign(uuid, timestamptz) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.letter_sign(p_letter uuid, p_shown timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.letter_actor();
  l public.medical_letters;
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  l := public.letter_own(a, p_letter);
  IF l.updated_at <> p_shown THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  RETURN public.letter_sign(p_letter);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.letter_sign(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.letter_sign(uuid, timestamptz) TO clinic_app;
