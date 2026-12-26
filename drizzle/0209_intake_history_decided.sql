-- fu-clinical (clinical reader, R3): the BC's "Kunjungan lalu" line showed the BC's own words of a fact a doctor had corrected or cleared
-- since, as "belum diverifikasi dokter", while the doctor's sheet and the allergy warning already show the value in force (0149, 0206).
-- pendampingan_visit (its only body: 0069) gives each history fact two more keys: current_value and verified_at (null: no doctor decided),
-- from intake_decision_latest (0206), the decision exam_cautions shows. `value` stays the BC's words: intake_save compares with them.
-- Not returned: who decided, and in which examination (intake_verifications has no BC reader). Expand-only: no table, policy or data
-- change; signature, volatility, SECURITY DEFINER, search_path, owner, grants and the tenant / role / branch checks are unchanged.
CREATE OR REPLACE FUNCTION public.pendampingan_visit(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  i public.intakes;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('bc','doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO i FROM public.intakes WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  PERFORM public.audit_append('clinical_read', 'intake', coalesce(i.id, v.id), 'success', 'intake_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
              'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'payment', v.payment),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'sent_at', i.sent_at, 'reviewed_prior', to_jsonb(i.reviewed_prior),
              'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'value', f.value, 'provenance', f.provenance, 'prior_fact_id', f.prior_fact_id) ORDER BY f.kind)
                                   FROM public.intake_facts f WHERE f.tenant_id = i.tenant_id AND f.intake_id = i.id), '[]'::jsonb),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id)) END,
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'value', h.value, 'provenance', h.provenance,
               'sent_at', (SELECT ii.sent_at FROM public.intakes ii WHERE ii.tenant_id = h.tenant_id AND ii.id = h.intake_id),
               -- 0209: the value in force (a doctor's correction or clearing, else the BC's own) and when a doctor last decided on it.
               'current_value', coalesce(l.corrected_value, h.value), 'verified_at', l.verified_at) ORDER BY h.kind)
        FROM public.intake_history(v.tenant_id, v.patient_id, i.id) h
        CROSS JOIN LATERAL public.intake_decision_latest(h.tenant_id, h.id) l), '[]'::jsonb),
    'visits_before', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', ii.visit_id, 'sent_at', ii.sent_at, 'complaint', ii.complaint) ORDER BY ii.sent_at DESC)
        FROM (SELECT * FROM public.intakes ii WHERE ii.tenant_id = v.tenant_id AND ii.state = 'sent' AND ii.id IS DISTINCT FROM i.id
                 AND ii.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id)) ORDER BY ii.sent_at DESC LIMIT 5) ii), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pendampingan_visit(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pendampingan_visit(uuid) TO clinic_app;
