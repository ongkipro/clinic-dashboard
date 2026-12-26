-- 0510_outside_review_clinical_masks_2: e_clinical
-- Third reading by the outside reviewer (REVIEW-e-clinical.md, packet r3). Bodies on 0504, same signatures and grants:
--   incident_masked: dates and times are set apart first, then one pattern each for mobile and landline numbers in every usual way of writing.
--   allergy_names_none: "NA" as well as "N/A".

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
  -- Dates and times are fenced first (chr(1) around and inside them), so that no number runs over them; the fences go away below.
  p_text := replace(p_text, chr(1), '');
  p_text := regexp_replace(p_text, '(?<!\d[.])(?<!\m0\d{2,3}[.-])\m(0?[1-9]|[12]\d|3[01])([./-])(0?[1-9]|1[0-2])([./-])((19|20)?\d{2})\M(?![./]\d)(?!-\d{3})', chr(1) || '\1' || chr(1) || '\2\3' || chr(1) || '\4\5' || chr(1), 'g');
  p_text := regexp_replace(p_text, '(?<!\d[.])\m([01]?\d|2[0-3])([.:])([0-5]\d([.:][0-5]\d)?)\M(?![.]\d)(?!-\d{3})', chr(1) || '\1' || chr(1) || '\2\3' || chr(1), 'g');
  p_text := regexp_replace(p_text, '(\+62|\m62|\m0)[ ().-]*8([ ().-]*\d){7,11}\M' -- mobile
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
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.allergy_names_none(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT x = '' OR x IN ('tidak ada alergi','tidak ada','tidak tahu','tidak','tidak punya alergi','tidak ada riwayat alergi','tidak diketahui','belum ada','belum tahu','nihil','kosong','none','na','n a','nkda')
    FROM (SELECT lower(btrim(regexp_replace(coalesce(p_value, ''), '[^[:alnum:]]+', ' ', 'g'))) AS x) y
$$;
