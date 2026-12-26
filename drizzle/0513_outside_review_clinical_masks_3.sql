-- 0513_outside_review_clinical_masks_3: e_clinical
-- Fourth reading by the outside reviewer (REVIEW-e-clinical.md, packet r4). Body on 0510, same signature and grants:
--   incident_masked: +6208..., numbers whose groups look like a date or a time behind a telephone prefix; doses such as 0.8 - 1.6 stay.

CREATE OR REPLACE FUNCTION public.incident_masked(p_text text, p_names text[], p_mrn text)
RETURNS text
LANGUAGE plpgsql
 IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  w text;
BEGIN
  p_text := regexp_replace(p_text, '[[:alnum:]._%+-]+@[[:alnum:].-]+', '[disamarkan]', 'g');
  -- Dates and times are fenced first (chr(1) around and inside them), so that no number runs over them, except behind the start of a
  -- telephone number: there digits that could be either are masked. The fences go away below.
  p_text := replace(p_text, chr(1), '');
  p_text := regexp_replace(p_text, '(?<!\d[.])(?<!\+62[ .-]?\d{2,3}[ .-])(?<!\(0\d{2,3}\) ?)(?<!\m0[2-9]\d{1,2}[ .-])(?<!\m08\d{2}[ .-]\d{3,4}[ .-])\m(0?[1-9]|[12]\d|3[01])([./-])(0?[1-9]|1[0-2])([./-])((19|20)\d{2}|2\d)\M(?![./]\d)(?!-\d{3})(?! \d{6}\M)', chr(1) || '\1' || chr(1) || '\2\3' || chr(1) || '\4\5' || chr(1), 'g');
  p_text := regexp_replace(p_text, '(?<!\d[.])(?<!\+62[ .-]?\d{2,3}[ .-])(?<!\(0\d{2,3}\) ?)(?<!\m0[2-9]\d{1,2}[ .-])(?<!\m08\d{2}[ .-]\d{3,4}[ .-])\m([01]?\d|2[0-3])([.:])([0-5]\d([.:][0-5]\d)?)\M(?![.]\d)(?!-\d{3})(?! \d{3,4}[ -]\d{3,4}\M)', chr(1) || '\1' || chr(1) || '\2\3' || chr(1), 'g');
  p_text := regexp_replace(p_text, '((\+62|\m62)[ ().-]*(0[ ().-]*)?|\m0(?![.]))[ ().-]*8([ ().-]*\d){7,11}\M' -- mobile
    || '|((\+62|\m62)[ ().-]*(0[ ().-]*)?|\m0)[2-79]\d([ ().-]*\d){6,8}\M' -- landline
    -- NIK (16 digits, as 4-4-4-4, 6-6-4 or 2-2-2-6-4), BPJS (13), NPWP (15)
    || '|\m\d{4}([ .-]?\d{4}){3}\M|\m\d{2}[ .-]?\d{2}[ .-]?\d{2}[ .-]?\d{6}[ .-]?\d{4}\M|\m000\d{10}\M|\m\d{2}[.]\d{3}[.]\d{3}[.]\d[.-]\d{3}[.]\d{3}\M', '[disamarkan]', 'g');
  p_text := replace(p_text, chr(1), '');
  IF p_mrn IS NOT NULL THEN
    p_text := regexp_replace(p_text, regexp_replace(p_mrn, '([^[:alnum:]])', '\\\1', 'g'), '[disamarkan]', 'gi');
  END IF;
  FOR w IN SELECT x FROM (SELECT DISTINCT btrim(regexp_replace(n, '[^[:alnum:]]+', ' ', 'g')) x FROM unnest(p_names) n) y WHERE x ~ ' ' ORDER BY length(x) DESC LOOP
    p_text := regexp_replace(p_text, '\m' || replace(w, ' ', '[^[:alnum:]]+') || '\M', '[disamarkan]', 'gi');
  END LOOP;
  FOR w IN SELECT DISTINCT x FROM unnest(p_names) n CROSS JOIN LATERAL regexp_split_to_table(n, '[^[:alnum:]]+') x WHERE length(x) >= 2 LOOP
    p_text := CASE WHEN length(w) > 2 THEN regexp_replace(p_text, '\m' || w || '\M', '[disamarkan]', 'gi')
                   ELSE regexp_replace(p_text, '\m(' || initcap(w) || '|' || upper(w) || ')\M', '[disamarkan]', 'g') END;
  END LOOP;
  RETURN regexp_replace(p_text, '(\[disamarkan\])([[:space:].,]*\[disamarkan\])+', '[disamarkan]', 'g');
END
$$;
