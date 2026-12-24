-- quality_and_recap: g-clinic
-- Mutu Layanan and Rekap untuk Dinas (needs of 24 December, area clinic). quality_results keeps the counts of the four national indicators of a clinic (Permenkes 30/2022
-- Pasal 4(2) and its annex): per branch and month what was observed and what was done right (hand hygiene, protective equipment, identification), per half year the
-- satisfaction survey (answers given and the sum of their values 1 to 4). Totals only, nobody observed is named. A correction is a new version; no row changes.
-- The two recap readers count what the clinic already has: the activity of a month and the B3 waste of a half year, per branch. Nothing is sent.
-- Expand only: one table, seven functions; nothing is replaced. Rollback: the older image never calls them.
CREATE TABLE public.quality_results (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	indicator text NOT NULL,
	period_on date NOT NULL,
	version integer NOT NULL,
	observed integer NOT NULL,
	met integer NOT NULL,
	respondents integer,
	command_key text NOT NULL,
	recorded_by uuid NOT NULL,
	recorded_as text NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT quality_results_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT quality_results_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT quality_results_version_key UNIQUE (tenant_id, branch_id, indicator, period_on, version),
	CONSTRAINT quality_results_check CHECK (indicator IN ('hand_hygiene','protective_equipment','identification','satisfaction') AND version >= 1 AND observed BETWEEN 1 AND 100000
      AND extract(day FROM period_on) = 1 AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND recorded_as IN ('facility_head','manager')
      AND CASE WHEN indicator = 'satisfaction' THEN extract(month FROM period_on) IN (1, 7) AND respondents IS NOT NULL AND respondents BETWEEN 1 AND 100000 AND observed BETWEEN respondents AND respondents * 9 AND met BETWEEN observed AND observed * 4
               ELSE respondents IS NULL AND met BETWEEN 0 AND observed END),
	CONSTRAINT quality_results_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT quality_results_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT quality_results_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
-- No grant and no policy, as the tables of 0227 and 0367: only the functions below read and write it.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.quality_results', 'tenant-shared', 'safety', '{}', 'quality_record (src/modules/safety)', 'the branch measured');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.quality_results', 'never');--> statement-breakpoint
ALTER TABLE public.quality_results ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER quality_results_immutable BEFORE UPDATE OR DELETE ON public.quality_results FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.quality_results ENABLE ALWAYS TRIGGER quality_results_immutable;--> statement-breakpoint
CREATE TRIGGER quality_results_no_truncate BEFORE TRUNCATE ON public.quality_results FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.quality_results ENABLE ALWAYS TRIGGER quality_results_no_truncate;--> statement-breakpoint

-- One result: facility head or manager at the active branch. p: {indicator, period (first day of the month or half year), observed, met, respondents?, seen (the version
-- the person had on the page, 0 for none)}. A period that has not begun is refused.
CREATE FUNCTION public.quality_record(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['facility_head','manager'], p_branch);
  v_id uuid;
  v_ind text := p ->> 'indicator';
  v_on date;
  v_obs integer;
  v_met integer;
  v_resp integer;
  v_now integer;
  k text;
BEGIN
  SELECT r.id INTO v_id FROM public.quality_results r WHERE r.tenant_id = a.tenant_id AND r.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'indicator' - 'period' - 'observed' - 'met' - 'respondents' - 'seen' <> '{}'::jsonb
     OR coalesce(v_ind, '') NOT IN ('hand_hygiene','protective_equipment','identification','satisfaction') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: indicator' USING ERRCODE = '22023';
  END IF;
  FOREACH k IN ARRAY ARRAY['observed','met','seen'] || CASE WHEN v_ind = 'satisfaction' THEN ARRAY['respondents'] ELSE '{}'::text[] END LOOP
    IF jsonb_typeof(p -> k) IS DISTINCT FROM 'number' OR (p ->> k) !~ '^\d{1,6}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', k USING ERRCODE = '22023';
    END IF;
  END LOOP;
  v_on := public.safety_date(p, 'period');
  IF extract(day FROM v_on) <> 1 OR v_ind = 'satisfaction' AND extract(month FROM v_on) NOT IN (1, 7) OR v_on > public.safety_today(a.tenant_id, a.branch_id) OR v_on < date '2020-01-01' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_obs := (p ->> 'observed')::integer;
  v_met := (p ->> 'met')::integer;
  IF v_obs NOT BETWEEN 1 AND 100000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: observed' USING ERRCODE = '22023';
  END IF;
  IF v_ind = 'satisfaction' THEN
    v_resp := (p ->> 'respondents')::integer;
    IF v_resp NOT BETWEEN 1 AND 100000 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: respondents' USING ERRCODE = '22023';
    END IF;
    IF v_obs NOT BETWEEN v_resp AND v_resp * 9 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
    END IF;
    IF v_met NOT BETWEEN v_obs AND v_obs * 4 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: score' USING ERRCODE = '22023';
    END IF;
  ELSIF p ? 'respondents' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: respondents' USING ERRCODE = '22023';
  ELSIF v_met > v_obs THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: met' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(r.version), 0) INTO v_now FROM public.quality_results r WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.indicator = v_ind AND r.period_on = v_on;
  IF v_now <> (p ->> 'seen')::integer THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: result_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.quality_results (tenant_id, branch_id, indicator, period_on, version, observed, met, respondents, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, v_ind, v_on, v_now + 1, v_obs, v_met, v_resp, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'branch', a.branch_id, 'success', CASE WHEN v_now = 0 THEN 'quality_result_recorded' ELSE 'quality_result_corrected' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.quality_record(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.quality_record(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- The branch of a recap reader: a branch role reads its active branch, a clinic-wide role names one. Never the whole clinic: every branch reports on its own.
CREATE FUNCTION public.recap_actor(p_roles text[], p_branch uuid, OUT tenant_id uuid, OUT role text, OUT branch_id uuid, OUT tz text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(p_roles, p_branch);
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  tenant_id := a.tenant_id; role := a.role; branch_id := a.branch_id;
  SELECT b.timezone INTO tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.recap_actor(text[], uuid) FROM PUBLIC;--> statement-breakpoint

-- One year of results (the newest version of each) and, for the size of the survey, the patients who came in each half year.
CREATE FUNCTION public.quality_year(p_branch uuid, p_year integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.recap_actor(ARRAY['facility_head','manager','owner','admin_pusat','auditor'], p_branch);
BEGIN
  IF p_year IS NULL OR p_year NOT BETWEEN 2020 AND 2100 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'today', public.safety_today(a.tenant_id, a.branch_id), 'can_write', a.role IN ('facility_head','manager'),
    'results', coalesce((SELECT jsonb_agg(jsonb_build_object('indicator', x.indicator, 'period', x.period_on, 'version', x.version, 'observed', x.observed, 'met', x.met, 'respondents', x.respondents,
                   'recorded_name', s.display_name, 'recorded_as', x.recorded_as, 'recorded_at', x.recorded_at) ORDER BY x.period_on, x.indicator)
                 FROM (SELECT DISTINCT ON (r.indicator, r.period_on) r.* FROM public.quality_results r
                        WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.period_on >= make_date(p_year, 1, 1) AND r.period_on < make_date(p_year + 1, 1, 1)
                        ORDER BY r.indicator, r.period_on, r.version DESC) x
                 JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = x.recorded_by), '[]'::jsonb),
    'patients', (SELECT jsonb_build_array(count(DISTINCT v.cp) FILTER (WHERE v.m <= 6), count(DISTINCT v.cp) FILTER (WHERE v.m > 6))
                   FROM (SELECT public.patient_canonical(a.tenant_id, y.patient_id) AS cp, extract(month FROM y.checked_in_at AT TIME ZONE a.tz) AS m FROM public.visits y
                          WHERE y.tenant_id = a.tenant_id AND y.branch_id = a.branch_id AND y.purpose IS DISTINCT FROM 'produk'
                            AND y.checked_in_at >= make_date(p_year, 1, 1)::timestamp AT TIME ZONE a.tz AND y.checked_in_at < make_date(p_year + 1, 1, 1)::timestamp AT TIME ZONE a.tz) v));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.quality_year(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.quality_year(uuid, integer) TO clinic_app;--> statement-breakpoint

-- Small numbers for a reader without record access: a count of 1 to 4 is not told (n null), and where the total is known so many of the next smallest with it that
-- it cannot be worked out: at least two rows and at least five people. rows: [{key, n}] in the order they are shown.
CREATE FUNCTION public.recap_hide(p_rows jsonb, p_total_known boolean) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH r AS (SELECT x.v, x.o, (x.v ->> 'n')::bigint AS n FROM jsonb_array_elements(p_rows) WITH ORDINALITY x(v, o)),
  s AS (SELECT r.*, CASE WHEN r.n > 0 THEN row_number() OVER w END AS k, coalesce(sum(r.n) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before,
               bool_or(r.n BETWEEN 1 AND 4) OVER () AS small FROM r WINDOW w AS (PARTITION BY r.n > 0 ORDER BY r.n, r.o))
  SELECT coalesce(jsonb_agg(CASE WHEN s.n BETWEEN 1 AND 4 OR s.n > 0 AND s.small AND p_total_known AND (s.k <= 2 OR s.before < 5)
                                 THEN s.v || '{"n": null}'::jsonb ELSE s.v END ORDER BY s.o), '[]'::jsonb) FROM s
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.recap_hide(jsonb, boolean) FROM PUBLIC;--> statement-breakpoint

-- Kegiatan klinik: one branch, one month. A visit only to collect a product is no visit here. New: the first visit of the patient at this branch (each branch holds its
-- own permit), not one taken over from the old records of the clinic. Treatments: finished and counted, as in the treatment report. Diagnoses: the codes of the signed
-- records in their newest version. Referrals: signed referral letters. Incidents: by the day they happened.
CREATE FUNCTION public.recap_activity(p_branch uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.recap_actor(ARRAY['facility_head','records_officer','manager','owner','admin_pusat','auditor'], p_branch);
  t uuid := a.tenant_id;
  b uuid := a.branch_id;
  v_lo timestamptz;
  v_hi timestamptz;
  v_open boolean := a.role IN ('facility_head','records_officer');
  v_total integer; v_new integer;
  v_sex jsonb; v_age jsonb; v_arrival jsonb; v_treat jsonb; v_icd jsonb; v_inc jsonb; v_ref bigint;
BEGIN
  IF p_month IS NULL OR extract(day FROM p_month) <> 1 OR p_month NOT BETWEEN date '2020-01-01' AND public.safety_today(t, b) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_lo := p_month::timestamp AT TIME ZONE a.tz;
  v_hi := (p_month + interval '1 month') AT TIME ZONE a.tz;
  WITH v AS (
    SELECT x.id, x.checked_in_at, public.patient_canonical(t, x.patient_id) AS cp FROM public.visits x
     WHERE x.tenant_id = t AND x.branch_id = b AND x.checked_in_at >= v_lo AND x.checked_in_at < v_hi AND x.purpose IS DISTINCT FROM 'produk'),
  f AS (
    SELECT p.sex, extract(year FROM age((v.checked_in_at AT TIME ZONE a.tz)::date, p.birth_date))::integer AS y,
           NOT EXISTS (SELECT 1 FROM unnest(public.patient_cluster(t, v.cp)) c(id) JOIN public.patients o ON o.tenant_id = t AND o.id = c.id WHERE o.opening_batch_id IS NOT NULL AND NOT o.opening_reversed)
           AND NOT EXISTS (SELECT 1 FROM public.visits e WHERE e.tenant_id = t AND e.branch_id = b AND e.purpose IS DISTINCT FROM 'produk'
                              AND e.patient_id = ANY (public.patient_cluster(t, v.cp)) AND (e.checked_in_at, e.id) < (v.checked_in_at, v.id)) AS is_new
      FROM v JOIN public.patients p ON p.tenant_id = t AND p.id = v.cp)
  SELECT count(*), count(*) FILTER (WHERE f.is_new),
         jsonb_build_array(jsonb_build_object('key', 'female', 'n', count(*) FILTER (WHERE f.sex = 'female')), jsonb_build_object('key', 'male', 'n', count(*) FILTER (WHERE f.sex = 'male'))),
         (SELECT jsonb_agg(jsonb_build_object('key', g.lo || '-' || g.hi, 'n', (SELECT count(*) FROM f f2 WHERE f2.y BETWEEN g.lo AND g.hi)) ORDER BY g.lo)
            FROM (VALUES (0, 4), (5, 9), (10, 14), (15, 19), (20, 44), (45, 54), (55, 59), (60, 69), (70, 150)) g(lo, hi))
    INTO v_total, v_new, v_sex, v_age FROM f;
  v_arrival := jsonb_build_array(jsonb_build_object('key', 'new', 'n', v_new), jsonb_build_object('key', 'returning', 'n', v_total - v_new));
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', x.category, 'n', x.n) ORDER BY x.n DESC, x.category), '[]'::jsonb) INTO v_treat FROM (
    SELECT coalesce((SELECT c.category FROM public.catalog_versions c WHERE c.tenant_id = t AND c.item_id = public.package_plan_service(t, e.plan_item_id) AND c.state IN ('active','superseded')
                      ORDER BY c.version DESC LIMIT 1), 'none') AS category, count(*) AS n
      FROM public.treatment_executions e WHERE e.tenant_id = t AND e.branch_id = b AND e.state = 'finished' AND e.counted AND e.finished_at >= v_lo AND e.finished_at < v_hi GROUP BY 1) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', x.code, 'n', x.n) ORDER BY x.n DESC, x.code), '[]'::jsonb) INTO v_icd FROM (
    SELECT c.code, count(DISTINCT e.id) AS n
      FROM public.examinations e JOIN public.visits y ON y.tenant_id = e.tenant_id AND y.id = e.visit_id
      CROSS JOIN LATERAL (SELECT jsonb_array_elements_text(r.content -> 'icd10_codes') AS code FROM public.record_current(t, e.id) r WHERE jsonb_typeof(r.content -> 'icd10_codes') = 'array') c
     WHERE e.tenant_id = t AND e.branch_id = b AND e.state = 'signed' AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi
     GROUP BY c.code ORDER BY count(DISTINCT e.id) DESC, c.code LIMIT 10) x;
  SELECT count(*) INTO v_ref FROM public.medical_letters l WHERE l.tenant_id = t AND l.branch_id = b AND l.letter_type = 'rujukan' AND l.state = 'signed' AND l.signed_at >= v_lo AND l.signed_at < v_hi;
  SELECT jsonb_agg(jsonb_build_object('key', k.c, 'n', (SELECT count(*) FROM public.clinical_incidents i WHERE i.tenant_id = t AND i.branch_id = b AND i.classification = k.c
                                                           AND i.occurred_at >= v_lo AND i.occurred_at < v_hi)) ORDER BY k.o)
    INTO v_inc FROM unnest(ARRAY['sentinel','ktd','ktc','knc','kpc']) WITH ORDINALITY k(c, o);
  IF NOT v_open THEN
    v_sex := public.recap_hide(v_sex, true); v_age := public.recap_hide(v_age, true); v_arrival := public.recap_hide(v_arrival, true);
    v_treat := public.recap_hide(v_treat, false); v_icd := public.recap_hide(v_icd, false);
    IF a.role NOT IN ('owner','auditor') THEN -- these two read the register of incidents
      v_inc := public.recap_hide(v_inc, false);
    END IF;
    v_ref := CASE WHEN v_ref BETWEEN 1 AND 4 THEN NULL ELSE v_ref END;
  END IF;
  RETURN jsonb_build_object('role', a.role, 'today', public.safety_today(t, b), 'masked', NOT v_open, 'visits', v_total, 'arrival', v_arrival, 'sex', v_sex, 'age', v_age,
    'treatments', v_treat, 'diagnoses', v_icd, 'referrals', v_ref, 'incidents', v_inc);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.recap_activity(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.recap_activity(uuid, date) TO clinic_app;--> statement-breakpoint

-- Limbah B3: one branch, one half year, per month and kind, in grams. "in": what was stored, and a handover that names no stored waste (it came and went the same day).
-- "out": the weight on the handover. "opening" and "closing": the stored entries not handed over at that moment, so a handover weighed differently leaves a difference.
CREATE FUNCTION public.recap_waste(p_branch uuid, p_from date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.recap_actor(ARRAY['facility_head','records_officer','manager','owner','admin_pusat','auditor'], p_branch);
  t uuid := a.tenant_id;
BEGIN
  IF p_from IS NULL OR extract(day FROM p_from) <> 1 OR extract(month FROM p_from) NOT IN (1, 7) OR p_from NOT BETWEEN date '2020-01-01' AND public.safety_today(t, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  RETURN (WITH e AS (
      SELECT x.id, x.kind, x.waste_category AS cat, x.quantity_grams AS g, x.performed_on AS d FROM public.logbook_entries x
       WHERE x.tenant_id = t AND x.branch_id = a.branch_id AND x.kind IN ('b3_waste','waste_stored')
         AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = t AND c.corrects = x.id)),
    s AS (SELECT e.cat, e.g, e.d, (SELECT min(h.d) FROM public.waste_handover_items i JOIN e h ON h.id = i.handover_id WHERE i.tenant_id = t AND i.stored_id = e.id) AS gone FROM e WHERE e.kind = 'waste_stored'),
    h AS (SELECT e.cat, e.g, e.d, EXISTS (SELECT 1 FROM public.waste_handover_items i WHERE i.tenant_id = t AND i.handover_id = e.id) AS named FROM e WHERE e.kind = 'b3_waste'),
    m AS (SELECT q.lo::date AS lo, (q.lo + interval '1 month')::date AS hi FROM generate_series(p_from::timestamp, p_from + interval '5 months', interval '1 month') q(lo)),
    r AS (SELECT m.lo, k.cat, k.o,
        (SELECT coalesce(sum(s.g), 0) FROM s WHERE s.cat = k.cat AND s.d < m.lo AND (s.gone IS NULL OR s.gone >= m.lo)) AS opening,
        (SELECT coalesce(sum(s.g), 0) FROM s WHERE s.cat = k.cat AND s.d >= m.lo AND s.d < m.hi) + (SELECT coalesce(sum(h.g), 0) FROM h WHERE h.cat = k.cat AND NOT h.named AND h.d >= m.lo AND h.d < m.hi) AS came,
        (SELECT coalesce(sum(h.g), 0) FROM h WHERE h.cat = k.cat AND h.d >= m.lo AND h.d < m.hi) AS went,
        (SELECT coalesce(sum(s.g), 0) FROM s WHERE s.cat = k.cat AND s.d < m.hi AND (s.gone IS NULL OR s.gone >= m.hi)) AS closing
      FROM m CROSS JOIN unnest(ARRAY['infectious','sharps','pharmaceutical','chemical','other']) WITH ORDINALITY k(cat, o))
    SELECT jsonb_build_object('role', a.role, 'today', public.safety_today(t, a.branch_id), 'rows', coalesce(jsonb_agg(jsonb_build_object('month', r.lo, 'category', r.cat,
             'opening', r.opening, 'in', r.came, 'out', r.went, 'closing', r.closing) ORDER BY r.lo, r.o), '[]'::jsonb))
      FROM r WHERE r.opening + r.came + r.went + r.closing > 0 AND r.lo <= public.safety_today(t, a.branch_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.recap_waste(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.recap_waste(uuid, date) TO clinic_app;
