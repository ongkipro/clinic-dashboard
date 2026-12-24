
-- Titik dan dosis yang dikerjakan. New: treatment_points, one insert-only row per saved version of the points and doses really given in a treatment;
-- its commands and readers (treatment_points_save, treatment_points, patient_point_sessions, marks_from_session). Replaced from their last bodies:
-- treatment_note_write (0265: the signer signs the version of the points the screen showed), treatment_record_json (0347: the points are part of the
-- record and so of what the signature covers), export_snapshot_read (0356: with the points). Nothing here moves stock. Expand only; no row is changed.
CREATE TABLE "treatment_points" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"points" jsonb NOT NULL,
	"saved_by" uuid NOT NULL,
	"saved_as" text NOT NULL,
	"saved_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"reason" text,
	"signed_at" timestamp with time zone,
	"content_hash" text,
	CONSTRAINT "treatment_points_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "treatment_points_version_key" UNIQUE("tenant_id","execution_id","version"),
	CONSTRAINT "treatment_points_check" CHECK ("treatment_points"."version" >= 1 and jsonb_typeof("treatment_points"."points") = 'array' and jsonb_array_length("treatment_points"."points") <= 200
      and "treatment_points"."saved_as" in ('doctor','nurse','therapist') and num_nonnulls("treatment_points"."reason","treatment_points"."signed_at","treatment_points"."content_hash") in (0,3)
      and ("treatment_points"."reason" is null or length(btrim("treatment_points"."reason")) between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "treatment_points" ADD CONSTRAINT "treatment_points_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_points" ADD CONSTRAINT "treatment_points_execution_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","branch_id","visit_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_points" ADD CONSTRAINT "treatment_points_saved_by_fk" FOREIGN KEY ("tenant_id","saved_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_points', 'tenant-shared', 'treatment', '{}', 'treatment_points_save (src/modules/treatment)', 'as the treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_points', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_points ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_points_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_points FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_points ENABLE ALWAYS TRIGGER treatment_points_guard;--> statement-breakpoint
CREATE TRIGGER treatment_points_no_truncate BEFORE TRUNCATE ON public.treatment_points FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_points ENABLE ALWAYS TRIGGER treatment_points_no_truncate;--> statement-breakpoint

-- The newest version of a treatment as the readers show it; null when nothing was ever saved.
CREATE FUNCTION public.treatment_points_json(p_tenant uuid, p_execution uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('version', x.version, 'points', x.points, 'saved_at', x.saved_at, 'reason', x.reason, 'signed_at', x.signed_at,
      'saved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.saved_by)))
    FROM public.treatment_points x WHERE x.tenant_id = p_tenant AND x.execution_id = p_execution ORDER BY x.version DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_points_json(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The planned points of one plan item: the action points of the signed examination of this visit, else of the examination that planned it. A point of
-- another service belongs to that one; a point without a service goes to the injected treatments when the same examination plans one.
CREATE FUNCTION public.treatment_points_plan(p_tenant uuid, p_visit uuid, p_item uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH t AS (SELECT i.examination_id, cv.item_id, cv.category IN ('filler','toxin','threads','injection') AS injected
               FROM public.plan_items i JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id WHERE i.tenant_id = p_tenant AND i.id = p_item),
  m AS (SELECT x.id AS exam, x.visit_id = p_visit AS here, x.signed_at, x.author_id, k.id, k.created_at, k.template, k.x, k.y, k.label, k.dose_micro, k.dose_unit,
               CASE WHEN ci.kind <> 'service' THEN ci.id END AS product
          FROM t JOIN public.examinations x ON x.tenant_id = p_tenant AND x.state = 'signed' AND (x.visit_id = p_visit OR x.id = t.examination_id)
          JOIN public.face_map_marks k ON k.tenant_id = p_tenant AND k.examination_id = x.id AND k.layer = 'tindakan'
          LEFT JOIN public.catalog_versions kv ON kv.tenant_id = p_tenant AND kv.id = k.catalog_version_id
          LEFT JOIN public.catalog_items ci ON ci.tenant_id = p_tenant AND ci.id = kv.item_id
         WHERE CASE WHEN ci.kind = 'service' THEN ci.id = t.item_id
                    ELSE t.injected OR NOT EXISTS (SELECT 1 FROM public.plan_items o JOIN public.catalog_versions ov ON ov.tenant_id = o.tenant_id AND ov.id = o.catalog_version_id
                                                    WHERE o.tenant_id = p_tenant AND o.examination_id = x.id AND o.removed_at IS NULL AND ov.category IN ('filler','toxin','threads','injection')) END),
  one AS (SELECT exam, signed_at, author_id FROM m ORDER BY here DESC, signed_at DESC LIMIT 1)
  SELECT jsonb_build_object('signed_at', one.signed_at, 'doctor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = one.author_id),
      'points', (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('template', m.template, 'x', m.x, 'y', m.y, 'label', m.label, 'dose_micro', m.dose_micro, 'dose_unit', m.dose_unit,
                        'item_id', m.product, 'name', (SELECT l.name FROM public.stock_item_label(p_tenant, m.product) l WHERE m.product IS NOT NULL))) ORDER BY m.created_at, m.id) FROM m WHERE m.exam = one.exam))
    FROM one
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_points_plan(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The products a point may name: those of the plan, those asked for or issued to this treatment, and those already written down.
CREATE FUNCTION public.treatment_points_products(e public.treatment_executions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'name', l.name) ORDER BY l.name, q.id), '[]'::jsonb)
    FROM (SELECT (p ->> 'item_id')::uuid AS id FROM jsonb_array_elements(public.treatment_points_plan(e.tenant_id, e.visit_id, e.plan_item_id) -> 'points') p
          UNION SELECT (p ->> 'item_id')::uuid FROM jsonb_array_elements(public.treatment_points_json(e.tenant_id, e.id) -> 'points') p
          UNION SELECT si.catalog_item_id FROM public.treatment_requests(e) r JOIN public.material_request_lines ml ON ml.tenant_id = r.tenant_id AND ml.request_id = r.id
                  JOIN public.stock_items si ON si.tenant_id = ml.tenant_id AND si.id = ml.item_id) q
    CROSS JOIN LATERAL public.stock_item_label(e.tenant_id, q.id) l WHERE q.id IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_points_products(public.treatment_executions) FROM PUBLIC;--> statement-breakpoint

-- Points of the treatments of one visit: planned, done, and the material counted. Same readers as the treatment record (audited).
CREATE FUNCTION public.treatment_points(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_points_viewed');
  RETURN jsonb_build_object('timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id),
    'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'injected', coalesce(cv.category IN ('filler','toxin','threads','injection'), false),
        'plan', public.treatment_points_plan(v.tenant_id, v.id, t.id), 'execution_id', e.id,
        'done', public.treatment_points_json(v.tenant_id, e.id),
        'products', CASE WHEN e.id IS NULL THEN '[]'::jsonb ELSE public.treatment_points_products(e) END,
        'may', CASE WHEN e.id IS NULL THEN NULL
                    WHEN NOT EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL)
                      THEN CASE WHEN a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), e.assisting_staff_id, e.finished_by) THEN 'write' END
                    WHEN a.staff_id = public.treatment_performer_of(e.tenant_id, e.id) AND public.treatment_note_open(e.tenant_id, e.id) THEN 'correct' END,
        'used', CASE WHEN e.state IS DISTINCT FROM 'finished' THEN NULL ELSE coalesce((
            SELECT jsonb_agg(jsonb_build_object('item_id', u.item, 'unit', u.unit, 'amount', u.amount)) FROM (
              SELECT si.catalog_item_id AS item, si.unit, sum(cl.quantity) AS amount FROM public.treatment_requests(e) q
                JOIN public.material_consumption_lines cl ON cl.tenant_id = q.tenant_id AND cl.request_id = q.id AND cl.quantity > 0
                JOIN public.stock_items si ON si.tenant_id = cl.tenant_id AND si.id = cl.item_id GROUP BY 1, 2) u), '[]'::jsonb) END) ORDER BY t.stage, cv.name, t.id)
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      LEFT JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id
     WHERE t.tenant_id = v.tenant_id AND (e.id IS NOT NULL OR t.removed_at IS NULL AND c.state = 'active'
            AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) AND public.treatment_item_listed(v, t.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_points(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_points(uuid) TO clinic_app;--> statement-breakpoint

-- One version of the points: {points: [{template, x, y, label, item_id?, dose_micro, dose_unit}], seen: the version the screen showed, sign, reason?}.
-- Until the note is signed whoever performed, assisted or finished may write it; after that only the performer, signed and with a reason, as long as the
-- note itself can be corrected. Later the addendum of the note is the way. Stock is never touched.
CREATE FUNCTION public.treatment_points_save(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  cur public.treatment_points;
  v_products jsonb;
  v_points jsonb := '[]'::jsonb;
  q jsonb;
  v_name text;
  v_signed boolean;
  v_reason text;
  v_at timestamptz;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'points' - 'seen' - 'sign' - 'reason' <> '{}'::jsonb OR jsonb_typeof(p -> 'points') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p -> 'sign') IS DISTINCT FROM 'boolean' OR coalesce(p ->> 'seen', '') !~ '^[0-9]{1,6}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: points' USING ERRCODE = '22023';
  END IF;
  v_signed := EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL);
  IF v_signed THEN
    IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
    ELSIF NOT public.treatment_note_open(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_closed' USING ERRCODE = '55000';
    ELSIF NOT (p ->> 'sign')::boolean THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_signed' USING ERRCODE = '55000';
    ELSIF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                        JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
    END IF;
    v_reason := public.safety_text(p, 'reason', 3, 500, true);
  ELSIF (p ->> 'sign')::boolean THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_signed' USING ERRCODE = '55000';
  ELSIF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM e.assisting_staff_id AND a.staff_id IS DISTINCT FROM e.finished_by THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: not_your_treatment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO cur FROM public.treatment_points x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id ORDER BY x.version DESC LIMIT 1;
  IF coalesce(cur.version, 0) <> (p ->> 'seen')::integer THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_changed' USING ERRCODE = '55000';
  END IF;
  IF jsonb_array_length(p -> 'points') > 200 OR jsonb_array_length(p -> 'points') = 0 AND cur.id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: points' USING ERRCODE = '22023';
  END IF;
  v_products := public.treatment_points_products(e);
  FOR q IN SELECT x FROM jsonb_array_elements(p -> 'points') WITH ORDINALITY o(x, n) ORDER BY o.n LOOP
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR q - 'template' - 'x' - 'y' - 'label' - 'item_id' - 'dose_micro' - 'dose_unit' <> '{}'::jsonb
       OR coalesce(q ->> 'template', '') NOT IN ('face_front','face_left','face_right','body') OR coalesce(q ->> 'dose_unit', '') NOT IN ('unit','ml','mg','cm2')
       OR jsonb_typeof(q -> 'x') IS DISTINCT FROM 'number' OR (q ->> 'x') !~ '^([0-9]{1,3}|1000)$' OR jsonb_typeof(q -> 'y') IS DISTINCT FROM 'number' OR (q ->> 'y') !~ '^([0-9]{1,3}|1000)$'
       OR jsonb_typeof(q -> 'label') IS DISTINCT FROM 'string' OR length(btrim(q ->> 'label')) NOT BETWEEN 1 AND 120
       OR jsonb_typeof(q -> 'dose_micro') IS DISTINCT FROM 'number' OR (q ->> 'dose_micro') !~ '^([1-9][0-9]{0,8}|1000000000)$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: point' USING ERRCODE = '22023';
    END IF;
    v_name := NULL;
    IF q ? 'item_id' THEN
      SELECT x ->> 'name' INTO v_name FROM jsonb_array_elements(v_products) x WHERE x ->> 'id' = q ->> 'item_id';
      IF v_name IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product' USING ERRCODE = '22023';
      END IF;
    END IF;
    v_points := v_points || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('template', q -> 'template', 'x', q -> 'x', 'y', q -> 'y', 'label', btrim(q ->> 'label'),
      'dose_micro', q -> 'dose_micro', 'dose_unit', q -> 'dose_unit', 'item_id', q -> 'item_id', 'name', v_name)));
  END LOOP;
  IF cur.points = v_points THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: points_same' USING ERRCODE = '22023';
  END IF;
  v_at := clock_timestamp();
  INSERT INTO public.treatment_points (tenant_id, branch_id, visit_id, execution_id, version, points, saved_by, saved_as, saved_at, reason, signed_at, content_hash)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, coalesce(cur.version, 0) + 1, v_points, a.staff_id, a.role, v_at, v_reason, CASE WHEN v_signed THEN v_at END,
          CASE WHEN v_signed THEN public.record_hash(jsonb_build_object('execution_id', e.id, 'version', coalesce(cur.version, 0) + 1, 'points', v_points, 'reason', v_reason, 'signed_by', a.staff_id, 'signed_as', a.role, 'signed_at', v_at)) END)
  RETURNING id INTO v_id;
  PERFORM public.audit_append(CASE WHEN v_signed THEN 'sign' ELSE 'settings_change' END, 'treatment_execution', e.id, 'success', CASE WHEN v_signed THEN 'treatment_points_corrected' ELSE 'treatment_points_saved' END);
  RETURN jsonb_build_object('id', v_id, 'version', coalesce(cur.version, 0) + 1);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_points_save(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_points_save(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- Sesi lalu: the last five finished treatments of this patient with points, at every branch of the clinic, as the earlier visits of the same sheet.
CREATE FUNCTION public.patient_point_sessions(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','facility_head','records_officer']);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_points_viewed');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('execution_id', x.id, 'name', x.name, 'finished_at', x.finished_at, 'timezone', x.timezone, 'branch', x.branch, 'outcome', x.outcome,
        'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = public.treatment_performer_of(v.tenant_id, x.id)), 'points', x.points) ORDER BY x.finished_at DESC, x.id DESC)
    FROM (SELECT e.id, e.finished_at, e.outcome, cv.name, b.timezone, b.name AS branch, last.points
            FROM public.treatment_executions e JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
            JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
            JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
            CROSS JOIN LATERAL (SELECT p.points FROM public.treatment_points p WHERE p.tenant_id = e.tenant_id AND p.execution_id = e.id ORDER BY p.version DESC LIMIT 1) last
           WHERE e.tenant_id = v.tenant_id AND e.state = 'finished' AND e.visit_id <> v.id AND e.finished_at < coalesce(v.closed_at, 'infinity')
             AND o.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) AND jsonb_array_length(last.points) > 0
           ORDER BY e.finished_at DESC, e.id DESC LIMIT 5) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_point_sessions(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_point_sessions(uuid) TO clinic_app;--> statement-breakpoint

-- Pakai titik ini sebagai awal: the points of an earlier treatment of the same patient become action points of the doctor's own open draft. A point
-- that stands there already is left out, so a second press adds nothing; everything stays editable and is signed with the examination.
CREATE FUNCTION public.marks_from_session(p_exam uuid, p_execution uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  x public.treatment_executions;
  q jsonb;
  v_version uuid;
  v_label text;
  v_n integer := 0;
BEGIN
  SELECT t.* INTO x FROM public.treatment_executions t JOIN public.visits o ON o.tenant_id = t.tenant_id AND o.id = t.visit_id
   WHERE t.tenant_id = e.tenant_id AND t.id = p_execution AND t.state = 'finished' AND t.visit_id <> e.visit_id
     AND o.patient_id = ANY (public.patient_cluster(e.tenant_id, public.patient_canonical(e.tenant_id, (SELECT v.patient_id FROM public.visits v WHERE v.tenant_id = e.tenant_id AND v.id = e.visit_id))));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: session not found' USING ERRCODE = 'P0002';
  END IF;
  FOR q IN SELECT o.p FROM jsonb_array_elements(public.treatment_points_json(x.tenant_id, x.id) -> 'points') WITH ORDINALITY o(p, n) ORDER BY o.n LOOP
    v_version := NULL;
    v_label := q ->> 'label';
    IF q ? 'item_id' THEN
      SELECT v.id INTO v_version FROM public.catalog_versions v WHERE v.tenant_id = e.tenant_id AND v.item_id = (q ->> 'item_id')::uuid AND v.state = 'active';
      IF v_version IS NULL THEN -- no longer in the catalog: its name stays readable
        v_label := left(v_label || ' (' || (q ->> 'name') || ')', 120);
      ELSE
        PERFORM public.exam_version(e.tenant_id, v_version, ARRAY['service','product','material']);
      END IF;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.face_map_marks k LEFT JOIN public.catalog_versions kv ON kv.tenant_id = k.tenant_id AND kv.id = k.catalog_version_id
                    WHERE k.tenant_id = e.tenant_id AND k.examination_id = e.id AND k.layer = 'tindakan' AND k.template = q ->> 'template' AND k.x = (q ->> 'x')::integer AND k.y = (q ->> 'y')::integer
                      AND kv.item_id IS NOT DISTINCT FROM CASE WHEN v_version IS NOT NULL THEN (q ->> 'item_id')::uuid END) THEN
      INSERT INTO public.face_map_marks (tenant_id, branch_id, examination_id, template, layer, x, y, label, catalog_version_id, dose_micro, dose_unit)
      VALUES (e.tenant_id, e.branch_id, e.id, q ->> 'template', 'tindakan', (q ->> 'x')::integer, (q ->> 'y')::integer, v_label, v_version, (q ->> 'dose_micro')::bigint, q ->> 'dose_unit');
      v_n := v_n + 1;
    END IF;
  END LOOP;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_present' USING ERRCODE = '55000';
  END IF;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'marks_from_session', '{}'::jsonb);
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.marks_from_session(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.marks_from_session(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- ── From their last bodies ──────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.treatment_record_json(e public.treatment_executions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'plan_item_id', e.plan_item_id, 'name', cv.name, 'started_at', e.started_at, 'finished_at', e.finished_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id), 'outcome', e.outcome, 'stop_reason', e.stop_reason,
    'room', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = e.tenant_id AND r.id = e.room_id),
    'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_performer_of(e.tenant_id, e.id)),
    'assistant', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_assistant_of(e.tenant_id, e.id)),
    'supervisor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.supervisor_staff_id),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', g.consumed, 'batch_no', b.batch_no, 'expiry', g.expiry) ORDER BY lb.name, g.expiry, b.batch_no, g.batch_id)
        FROM public.treatment_requests(e) q CROSS JOIN LATERAL public.material_batch_ledger(q.tenant_id, q.id) g
        JOIN public.stock_batches b ON b.tenant_id = q.tenant_id AND b.id = g.batch_id JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb WHERE g.consumed > 0), '[]'::jsonb)
      -- 0281: bulk material is written down as an estimate and has no batch
      || coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', ml.quantity, 'batch_no', NULL, 'expiry', NULL, 'estimated', true) ORDER BY lb.name, ml.id)
        FROM public.treatment_requests(e) q JOIN public.material_consumption_lines ml ON ml.tenant_id = q.tenant_id AND ml.request_id = q.id AND ml.estimated AND ml.quantity > 0
        JOIN public.stock_items si ON si.tenant_id = ml.tenant_id AND si.id = ml.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('device', d.label, 'area', l.area, 'settings', l.settings) ORDER BY l.recorded_at, l.id)
        FROM public.treatment_device_lines l JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
       WHERE l.tenant_id = e.tenant_id AND l.execution_id = e.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb))
    || coalesce((SELECT jsonb_build_object('performer_change', jsonb_build_object('from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.from_staff_id), 'reason', c.reason,
                          'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.signed_by), 'signed_as', c.signed_as, 'signed_at', c.signed_at))
                   FROM public.treatment_performer_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.seq DESC LIMIT 1), '{}'::jsonb) -- 0255
    || coalesce((SELECT jsonb_build_object('assistant_change', jsonb_build_object('from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.from_staff_id), 'reason', c.reason,
                          'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.signed_by), 'signed_as', c.signed_as, 'signed_at', c.signed_at))
                   FROM public.treatment_assistant_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.seq DESC LIMIT 1), '{}'::jsonb)
    || coalesce((SELECT jsonb_build_object('points', x) FROM public.treatment_points_json(e.tenant_id, e.id) x WHERE x IS NOT NULL), '{}'::jsonb) -- the points done
    FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.treatment_note_write(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  o public.treatment_notes;
  v_body text;
  v_reason text;
  v_kind text;
  v_sign boolean;
  v_last integer;
  v_content jsonb;
  v_id uuid;
  v_seen timestamptz;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'body' - 'sign' - 'kind' - 'version' - 'reason' - 'seen' - 'points' <> '{}'::jsonb OR jsonb_typeof(p -> 'sign') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_seen := (p ->> 'seen')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END;
  v_sign := (p ->> 'sign')::boolean;
  v_body := public.safety_text(p, 'body', 3, 4000, true);
  IF e.state <> 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO o FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1;
  SELECT coalesce(max(n.version), 0) INTO v_last FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL;
  IF NOT v_sign THEN
    IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM e.assisting_staff_id AND a.staff_id IS DISTINCT FROM e.finished_by THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not_your_treatment' USING ERRCODE = '42501';
    ELSIF v_last > 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_signed' USING ERRCODE = '55000';
    ELSIF o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242: someone else wrote since this screen was opened
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
    END IF;
    IF o.id IS NULL THEN
      INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, written_by, written_as)
      VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1, 'original', v_body, a.staff_id, a.role) RETURNING id INTO v_id;
    ELSE
      UPDATE public.treatment_notes SET body = v_body, written_by = a.staff_id, written_as = a.role, written_at = clock_timestamp() WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
    END IF;
    PERFORM public.audit_append('settings_change', 'treatment_note', v_id, 'success', 'treatment_note_kept');
    RETURN jsonb_build_object('id', v_id, 'version', 1, 'signed', false);
  END IF;
  IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  -- the points are part of what is signed: the signer signs the version the screen showed
  IF p ? 'points' AND coalesce(p ->> 'points', '') !~ '^[0-9]{1,6}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF coalesce((SELECT max(x.version) FROM public.treatment_points x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id), 0) <> coalesce((p ->> 'points')::integer, 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_changed' USING ERRCODE = '55000';
  END IF;
  v_kind := coalesce(p ->> 'kind', 'original');
  IF v_kind NOT IN ('original','correction','addendum') OR (v_kind = 'original') <> (v_last = 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN v_last > 0 THEN 'note_signed' ELSE 'not_signed' END USING ERRCODE = '55000';
  END IF;
  IF v_last = 0 AND o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
  END IF;
  IF v_last > 0 THEN
    v_reason := public.safety_text(p, 'reason', 3, 500, true);
    IF (p ->> 'version') IS DISTINCT FROM v_last::text THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND NOT public.treatment_note_open(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND v_body = (SELECT n.body FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.kind <> 'addendum' ORDER BY n.version DESC LIMIT 1) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- what was signed: the treatment as it stands now, with the note
  v_content := public.treatment_record_json(e) || jsonb_strip_nulls(jsonb_build_object('note', v_body, 'kind', v_kind, 'reason', v_reason));
  IF o.id IS NOT NULL AND v_last = 0 THEN
    UPDATE public.treatment_notes SET body = v_body, signed_by = a.staff_id, signed_as = a.role, signed_at = clock_timestamp(), content = v_content, content_hash = public.record_hash(v_content)
     WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, reason, written_by, written_as, signed_by, signed_as, signed_at, content, content_hash)
    VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, v_last + 1, v_kind, v_body, v_reason, a.staff_id, a.role, a.staff_id, a.role, clock_timestamp(), v_content, public.record_hash(v_content)) RETURNING id INTO v_id;
  END IF;
  PERFORM public.audit_append('sign', 'treatment_note', v_id, 'success', 'treatment_note_' || CASE v_kind WHEN 'original' THEN 'signed' WHEN 'correction' THEN 'corrected' ELSE 'added' END);
  RETURN jsonb_build_object('id', v_id, 'version', greatest(v_last + 1, 1), 'signed', true);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  x public.tenant_exports;
  v_state text;
  v_legal text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_snapshot_read requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO x FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;
  SELECT t.legal_name INTO v_legal FROM public.tenants t WHERE t.id = v_tenant;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_tenant, 'legal_name', coalesce(v_legal, '')),
    'tenant_keys', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped) ORDER BY k.version ASC)
        FROM public.tenant_data_keys k WHERE k.tenant_id = v_tenant
    ), '[]'::jsonb),
    'patients', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
        'identity_type', p.identity_type, 'identity_enc', p.identity_enc, 'religion', p.religion,
        'occupation', p.occupation, 'education', p.education, 'marital_status', p.marital_status,
        'address', p.address, 'ihs_patient_id', p.ihs_patient_id, 'registered_branch_id', p.registered_branch_id,
        'created_at', p.created_at,
        'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.is_primary LIMIT 1)
      ) ORDER BY p.id ASC)
      FROM public.patients p WHERE p.tenant_id = v_tenant
    ), '[]'::jsonb),
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'branch_id', v.branch_id, 'branch_name', b.name, 'patient_id', v.patient_id,
        'kind', v.kind, 'checked_in_at', v.checked_in_at, 'closed_at', v.closed_at, 'purpose', v.purpose -- 0280
      ) ORDER BY v.checked_in_at ASC, v.id ASC)
      FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
      WHERE v.tenant_id = v_tenant
    ), '[]'::jsonb),
    'record_versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rv.id, 'branch_id', rv.branch_id, 'branch_name', b.name, 'examination_id', rv.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'version', rv.version, 'kind', rv.kind,
        'author_name', st.display_name, 'signed_at', e.signed_at, 'created_at', rv.created_at, 'content', rv.content
      ) ORDER BY rv.created_at ASC, rv.id ASC)
      FROM public.record_versions rv
      JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
      JOIN public.branches b ON b.tenant_id = rv.tenant_id AND b.id = rv.branch_id
      JOIN public.staff st ON st.tenant_id = rv.tenant_id AND st.id = rv.created_by
      WHERE rv.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- HYG-AUDIT-55 (0169): the signed addenda, the only late clinical entry (Pasal 30(6)); exported with the records.
    'record_addenda', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ad.id, 'branch_id', ad.branch_id, 'branch_name', b.name, 'examination_id', ad.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'seq', ad.seq, 'base_version_id', ad.base_version_id,
        'body', ad.body, 'reason', ad.reason, 'content_hash', ad.content_hash, 'author_name', st.display_name,
        'created_as', ad.created_as, 'created_at', ad.created_at
      ) ORDER BY ad.created_at ASC, ad.id ASC)
      FROM public.record_addenda ad
      JOIN public.examinations e ON e.tenant_id = ad.tenant_id AND e.id = ad.examination_id
      JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
      JOIN public.staff st ON st.tenant_id = ad.tenant_id AND st.id = ad.created_by
      WHERE ad.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0242: every finished treatment with the signed notes of the person who gave the care; exported with the records.
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'treatment', cv.name, 'outcome', te.outcome,
        'started_at', te.started_at, 'finished_at', te.finished_at,
        'performer', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = te.tenant_id AND st.id = public.treatment_performer_of(te.tenant_id, te.id)),
        'points', public.treatment_points_json(te.tenant_id, te.id), 'note_version', tn.version, 'note_kind', tn.kind, 'note', tn.body, 'reason', tn.reason, 'signed_as', tn.signed_as, 'signed_at', tn.signed_at, 'content_hash', tn.content_hash,
        'signed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tn.tenant_id AND st.id = tn.signed_by)
      ) ORDER BY te.finished_at ASC, te.id ASC, tn.version ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      JOIN public.plan_items ti ON ti.tenant_id = te.tenant_id AND ti.id = te.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = ti.tenant_id AND cv.id = ti.catalog_version_id
      LEFT JOIN public.treatment_notes tn ON tn.tenant_id = te.tenant_id AND tn.execution_id = te.id AND tn.signed_at IS NOT NULL
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    -- 0280: what each finished treatment used, as recorded: one row per material and batch. Bulk material is an estimate and has no batch.
    'treatment_materials', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'material', it.name, 'unit', it.unit,
        'amount', ml.quantity, 'batch_no', sb.batch_no, 'expiry', sb.expiry, 'estimated', ml.estimated
      ) ORDER BY te.finished_at ASC, te.id ASC, it.name ASC, sb.expiry ASC, ml.id ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      -- the rule of treatment_requests (0081), joined once for the whole clinic
      JOIN public.material_requests mr ON mr.tenant_id = te.tenant_id AND mr.branch_id = te.branch_id AND mr.visit_id = te.visit_id AND mr.state <> 'cancelled'
       AND (mr.id = te.material_request_id OR mr.plan_item_id = te.plan_item_id)
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions o WHERE o.tenant_id = mr.tenant_id AND o.material_request_id = mr.id AND o.id <> te.id)
      JOIN public.material_consumption_lines ml ON ml.tenant_id = mr.tenant_id AND ml.request_id = mr.id AND ml.quantity > 0
      JOIN (SELECT si.id, si.unit, lb.name FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
             WHERE si.tenant_id = v_tenant) it ON it.id = ml.item_id
      LEFT JOIN public.stock_batches sb ON sb.tenant_id = ml.tenant_id AND sb.id = ml.batch_id
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    'media', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'patient_id', m.patient_id, 'content_type', m.content_type, 'sha256', m.sha256,
        'content_b64', encode(bl.content, 'base64')
      ) ORDER BY m.created_at ASC, m.id ASC)
      FROM public.clinical_media m
      JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id AND bl.sha256 = m.sha256
      WHERE m.tenant_id = v_tenant AND m.removed_at IS NULL
    ), '[]'::jsonb),
    'invoices', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'branch_id', i.branch_id, 'patient_id', i.patient_id, 'visit_id', i.visit_id,
        'number', i.number, 'state', i.state, 'issued_at', i.issued_at, 'created_at', i.created_at
      ) ORDER BY i.created_at ASC, i.id ASC)
      FROM public.invoices i WHERE i.tenant_id = v_tenant
    ), '[]'::jsonb),
    'invoice_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'invoice_id', l.invoice_id, 'item_id', l.item_id, 'quantity', l.quantity,
        'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total,
        'tax_category', l.tax_category, 'vat_base', l.vat_base, 'vat_amount', l.vat_amount, 'created_at', l.created_at
      ) ORDER BY l.created_at ASC, l.id ASC)
      FROM public.invoice_lines l WHERE l.tenant_id = v_tenant
    ), '[]'::jsonb),
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', y.id, 'branch_id', y.branch_id, 'invoice_id', y.invoice_id, 'patient_id', y.patient_id,
        'method', y.method, 'amount', y.amount, 'is_simulated', y.is_simulated, 'received_at', y.received_at
      ) ORDER BY y.received_at ASC, y.id ASC)
      FROM public.payments_now y WHERE y.tenant_id = v_tenant
    ), '[]'::jsonb),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pk.id, 'sold_branch_id', pk.sold_branch_id, 'patient_id', pk.patient_id, 'invoice_id', pk.invoice_id,
        'item_id', pk.item_id, 'price', pk.price, 'state', pk.state, 'validity_end', pk.validity_end, 'created_at', pk.created_at
      ) ORDER BY pk.created_at ASC, pk.id ASC)
      FROM public.packages pk WHERE pk.tenant_id = v_tenant
    ), '[]'::jsonb),
    'balance_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', be.id, 'account_id', be.account_id, 'patient_id', ba.patient_id, 'branch_id', be.branch_id,
        'kind', be.kind, 'amount', be.amount, 'balance_after', be.balance_after, 'created_at', be.created_at
      ) ORDER BY be.seq ASC, be.id ASC)
      FROM public.balance_entries be
      JOIN public.balance_accounts ba ON ba.tenant_id = be.tenant_id AND ba.id = be.account_id
      WHERE be.tenant_id = v_tenant
    ), '[]'::jsonb),
    'receivables', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rc.id, 'branch_id', rc.branch_id, 'patient_id', rc.patient_id, 'visit_id', rc.visit_id,
        'amount', rc.amount, 'collected_amount', rc.collected_amount, 'written_off_amount', rc.written_off_amount,
        'state', rc.state, 'created_at', rc.created_at
      ) ORDER BY rc.created_at ASC, rc.id ASC)
      FROM public.receivables rc WHERE rc.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', je.id, 'kind', je.kind, 'event', je.event, 'source_kind', je.source_kind,
        'source_id', je.source_id, 'business_date', je.business_date, 'period', je.period, 'posted_at', je.posted_at
      ) ORDER BY je.posted_at ASC, je.id ASC)
      FROM public.journal_entries je WHERE je.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', jl.id, 'entry_id', jl.entry_id, 'account_id', jl.account_id, 'branch_id', jl.branch_id,
        'debit', jl.debit, 'credit', jl.credit
      ) ORDER BY jl.id ASC)
      FROM public.journal_lines jl WHERE jl.tenant_id = v_tenant
    ), '[]'::jsonb),
    'leads', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ld.id, 'branch_id', ld.branch_id, 'source', ld.source, 'patient_id', ld.patient_id,
        'contact_name_enc', ld.contact_name_enc, 'contact_phone', ld.contact_phone, 'stage', ld.stage, 'created_at', ld.created_at
      ) ORDER BY ld.created_at ASC, ld.id ASC)
      FROM public.leads ld WHERE ld.tenant_id = v_tenant
    ), '[]'::jsonb),
    'conversations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cv.id, 'branch_id', cv.branch_id, 'patient_id', cv.patient_id, 'contact_wa_id', cv.contact_wa_id,
        'contact_name_enc', cv.contact_name_enc, 'state', cv.state, 'last_inbound_at', cv.last_inbound_at, 'created_at', cv.created_at
      ) ORDER BY cv.created_at ASC, cv.id ASC)
      FROM public.conversations cv WHERE cv.tenant_id = v_tenant
    ), '[]'::jsonb),
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ms.id, 'conversation_id', ms.conversation_id, 'direction', ms.direction, 'kind', ms.kind,
        'body_enc', ms.body_enc, 'status', ms.status, 'created_at', ms.created_at
      ) ORDER BY ms.created_at ASC, ms.id ASC)
      FROM public.messages ms WHERE ms.tenant_id = v_tenant
    ), '[]'::jsonb)
  );
END
$function$;
