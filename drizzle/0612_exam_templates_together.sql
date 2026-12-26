-- 0612_exam_templates_together: wclini
-- Several templates in one examination (CF-8): a patient with acne and melasma has two sets of figures at one visit, and the second set was lost.
-- template_key stays the first template of the sheet; template_values may hold the fields of any template. Their names differ between templates, only the
-- skin type (fitzpatrick) is shared and is one fact. Both functions below are the newest bodies (exam_save 0219, record_apply 0071) with that one
-- condition changed. No column, no content shape and no hash changes: older records verify and read as before.
CREATE OR REPLACE FUNCTION public.exam_save(p_exam uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  v_tpl text;
  v_vals jsonb;
  v_codes text[];
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'subjective' - 'objective' - 'assessment' - 'plan_note' - 'template_key' - 'template_values' - 'vitals' - 'icd10_codes' <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(p) x WHERE x.key IN ('subjective','objective','assessment','plan_note','template_key')
                  AND (jsonb_typeof(x.value) NOT IN ('string','null') OR length(coalesce(x.value #>> '{}', '')) > 4000)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: examination' USING ERRCODE = '22023';
  END IF;
  v_tpl := CASE WHEN p ? 'template_key' THEN NULLIF(p ->> 'template_key', '') ELSE e.template_key END;
  v_vals := CASE WHEN p ? 'template_values' THEN coalesce(NULLIF(p -> 'template_values', 'null'::jsonb), '{}'::jsonb) ELSE e.template_values END;
  IF jsonb_typeof(v_vals) <> 'object'
     OR v_tpl IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.exam_template_fields f WHERE f.template = v_tpl)
     OR v_tpl IS NULL AND v_vals <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(v_vals) x WHERE jsonb_typeof(x.value) <> 'string' OR NOT EXISTS (
                  SELECT 1 FROM public.exam_template_fields f WHERE f.field = x.key AND (x.value #>> '{}') ~ f.pattern)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: template' USING ERRCODE = '22023';
  END IF;
  IF p ? 'vitals' AND (jsonb_typeof(p -> 'vitals') <> 'object' OR EXISTS (
       SELECT 1 FROM jsonb_each(p -> 'vitals') x WHERE jsonb_typeof(x.value) <> 'number' OR (x.value #>> '{}') !~ '^[0-9]{1,4}$' OR NOT EXISTS (
         SELECT 1 FROM public.exam_vital_ranges r WHERE r.field = x.key AND (x.value #>> '{}')::integer BETWEEN r.lo AND r.hi))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: vitals' USING ERRCODE = '22023';
  END IF;
  IF p ? 'icd10_codes' THEN
    IF jsonb_typeof(p -> 'icd10_codes') <> 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p -> 'icd10_codes') c WHERE jsonb_typeof(c) <> 'string' OR (c #>> '{}') !~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: icd10' USING ERRCODE = '22023';
    END IF;
    v_codes := ARRAY(SELECT DISTINCT c FROM jsonb_array_elements_text(p -> 'icd10_codes') c ORDER BY c);
    IF cardinality(v_codes) > 10 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: icd10' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.examinations SET
    subjective = CASE WHEN p ? 'subjective' THEN NULLIF(btrim(coalesce(p ->> 'subjective', '')), '') ELSE subjective END,
    objective = CASE WHEN p ? 'objective' THEN NULLIF(btrim(coalesce(p ->> 'objective', '')), '') ELSE objective END,
    assessment = CASE WHEN p ? 'assessment' THEN NULLIF(btrim(coalesce(p ->> 'assessment', '')), '') ELSE assessment END,
    plan_note = CASE WHEN p ? 'plan_note' THEN NULLIF(btrim(coalesce(p ->> 'plan_note', '')), '') ELSE plan_note END,
    template_key = v_tpl, template_values = v_vals,
    vitals = CASE WHEN p ? 'vitals' THEN p -> 'vitals' ELSE vitals END,
    icd10_codes = coalesce(v_codes, icd10_codes),
    updated_at = clock_timestamp()
   WHERE tenant_id = e.tenant_id AND id = e.id;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'examination_saved', '{}'::jsonb);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.record_apply(p_current jsonb, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tpl text;
  v_vals jsonb;
  v_codes text[];
  v_next jsonb := p_current;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'subjective' - 'objective' - 'assessment' - 'plan_note' - 'template_key' - 'template_values' - 'vitals' - 'icd10_codes' <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(p) x WHERE x.key IN ('subjective','objective','assessment','plan_note','template_key')
                  AND (jsonb_typeof(x.value) NOT IN ('string','null') OR length(coalesce(x.value #>> '{}', '')) > 4000)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: correction' USING ERRCODE = '22023';
  END IF;
  v_tpl := CASE WHEN p ? 'template_key' THEN NULLIF(p ->> 'template_key', '') ELSE p_current ->> 'template_key' END;
  v_vals := CASE WHEN p ? 'template_values' THEN coalesce(NULLIF(p -> 'template_values', 'null'::jsonb), '{}'::jsonb) ELSE p_current -> 'template_values' END;
  IF jsonb_typeof(v_vals) <> 'object'
     OR v_tpl IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.exam_template_fields f WHERE f.template = v_tpl)
     OR v_tpl IS NULL AND v_vals <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(v_vals) x WHERE jsonb_typeof(x.value) <> 'string' OR NOT EXISTS (
                  SELECT 1 FROM public.exam_template_fields f WHERE f.field = x.key AND (x.value #>> '{}') ~ f.pattern)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: template' USING ERRCODE = '22023';
  END IF;
  IF p ? 'vitals' AND (jsonb_typeof(p -> 'vitals') <> 'object' OR EXISTS (
       SELECT 1 FROM jsonb_each(p -> 'vitals') x WHERE jsonb_typeof(x.value) <> 'number' OR (x.value #>> '{}') !~ '^[0-9]{1,4}$' OR NOT EXISTS (
         SELECT 1 FROM public.exam_vital_ranges r WHERE r.field = x.key AND (x.value #>> '{}')::integer BETWEEN r.lo AND r.hi))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: vitals' USING ERRCODE = '22023';
  END IF;
  IF p ? 'icd10_codes' THEN
    IF jsonb_typeof(p -> 'icd10_codes') <> 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p -> 'icd10_codes') c WHERE jsonb_typeof(c) <> 'string' OR (c #>> '{}') !~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: icd10' USING ERRCODE = '22023';
    END IF;
    v_codes := ARRAY(SELECT DISTINCT c FROM jsonb_array_elements_text(p -> 'icd10_codes') c ORDER BY c);
    IF cardinality(v_codes) > 10 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: icd10' USING ERRCODE = '22023';
    END IF;
    v_next := v_next || jsonb_build_object('icd10_codes', to_jsonb(v_codes));
  END IF;
  FOR v_tpl IN SELECT unnest(ARRAY['subjective','objective','assessment','plan_note']) LOOP
    IF p ? v_tpl THEN
      v_next := v_next || jsonb_build_object(v_tpl, NULLIF(btrim(coalesce(p ->> v_tpl, '')), ''));
    END IF;
  END LOOP;
  v_next := v_next || jsonb_build_object('template_key', CASE WHEN p ? 'template_key' THEN NULLIF(p ->> 'template_key', '') ELSE p_current ->> 'template_key' END,
                                         'template_values', v_vals);
  IF p ? 'vitals' THEN
    v_next := v_next || jsonb_build_object('vitals', p -> 'vitals');
  END IF;
  RETURN v_next;
END
$$;--> statement-breakpoint
-- The trigger of 0507 (answers from home are marked as read when the intake is sent) fires in every session, as the other triggers of these tables do.
ALTER TABLE public.intakes ENABLE ALWAYS TRIGGER intakes_previsit_checked;
