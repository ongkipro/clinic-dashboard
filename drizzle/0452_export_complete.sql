-- 0452_export_complete: upeopl (coverage PW-3; tenancy and patient data, R3): the clinic's full export holds everything, may be large, and a failed one is seen.
--   1. export_rows (new): the kinds the archive left out, one row per record: branches, staff and catalogue names (so that the ids in the other lists
--      can be read), appointments, consents of data use, consents and refusals of treatment, what patients reported (allergies with every decision),
--      device lines, prescriptions, complaints, incidents, stock and its movements. Same guards as export_snapshot_read (0424), which stays as it is.
--   2. export_signature (new): the drawn signature of one consent, for the worker's running export only.
--   3. export_keep (new): a long export renews its lease while it works.
--   4. export_finish (on 0135): 256 MB counts only what lies in the database; files in the object store have no total. 200.000 files instead of 10.000.
--   5. vendor_tenant_health_reasons (on 0402): the newest export of the clinic failed within a week.
-- Expand only: the previous image never calls 1 to 3 and shows an unknown reason as "Ada hal lain yang perlu dicek".

CREATE FUNCTION public.export_rows(p_export uuid, p_gen integer, p_kind text) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  ex public.tenant_exports;
  v_state text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_rows requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ex FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR ex.state <> 'running' OR ex.generation <> p_gen OR ex.lease_until IS NULL OR ex.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;

  IF p_kind = 'cabang' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'code', x.code, 'name', x.name, 'timezone', x.timezone, 'address', x.address, 'whatsapp_number', x.whatsapp_number,
        'licence_number', x.licence_number)
      FROM public.branches x
     WHERE x.tenant_id = v_tenant ORDER BY x.code, x.id;
  ELSIF p_kind = 'staf' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'name', x.display_name,
        'roles', (SELECT string_agg(sr.role, ' ' ORDER BY sr.role) FROM public.staff_roles sr WHERE sr.tenant_id = x.tenant_id AND sr.staff_id = x.id),
        'created_at', x.created_at)
      FROM public.staff x
     WHERE x.tenant_id = v_tenant ORDER BY x.created_at, x.id;
  ELSIF p_kind = 'katalog' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'catalog_version_id', x.id, 'item_id', x.item_id, 'kind', ci.kind, 'code', ci.code, 'version', x.version, 'state', x.state, 'name', x.name,
        'category', x.category, 'normal_price', x.normal_price, 'created_at', x.created_at)
      FROM public.catalog_versions x JOIN public.catalog_items ci ON ci.tenant_id = x.tenant_id AND ci.id = x.item_id
     WHERE x.tenant_id = v_tenant ORDER BY ci.code, x.version, x.id;
  ELSIF p_kind = 'janji_temu' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'patient_id', x.patient_id, 'catalog_version_id', x.catalog_version_id, 'performer_staff_id', x.performer_staff_id,
        'starts_at', x.starts_at, 'ends_at', x.ends_at, 'state', x.state, 'state_reason', x.state_reason, 'state_changed_at', x.state_changed_at,
        'rescheduled_to', x.rescheduled_to, 'channel', x.channel, 'source', x.source, 'campaign', x.campaign, 'note', x.note, 'created_as', x.created_as,
        'created_at', x.created_at)
      FROM public.appointments x
     WHERE x.tenant_id = v_tenant ORDER BY x.starts_at, x.id;
  ELSIF p_kind = 'persetujuan_data' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'patient_id', x.patient_id, 'purpose', x.purpose, 'text_version', t.version, 'text', t.body, 'granted_at', x.granted_at,
        'granted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.granted_by), 'granted_as', x.granted_as,
        'grant_channel', x.grant_channel, 'withdrawn_at', x.withdrawn_at,
        'withdrawn_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.withdrawn_by), 'withdrawn_as', x.withdrawn_as,
        'withdraw_channel', x.withdraw_channel, 'withdraw_reason', x.withdraw_reason)
      FROM public.consents x LEFT JOIN public.consent_texts t ON t.tenant_id = x.tenant_id AND t.id = x.consent_text_id
     WHERE x.tenant_id = v_tenant ORDER BY x.granted_at, x.id;
  ELSIF p_kind = 'persetujuan_tindakan' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'patient_id', x.patient_id, 'visit_id', x.visit_id, 'examination_id', x.examination_id, 'version', x.version,
        'state', x.state, 'signer', x.signer, 'guardian_name', x.guardian_name, 'guardian_relation', x.guardian_relation,
        'captured_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.captured_by), 'captured_as', x.captured_as,
        'captured_at', x.captured_at, 'consent_text', x.consent_text, 'content_hash', x.content_hash, 'signature_sha256', x.signature_sha256,
        'superseded_at', x.superseded_at, 'superseded_by_id', x.superseded_by_id, 'withdrawn_at', x.withdrawn_at,
        'withdrawn_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.withdrawn_by), 'withdrawn_as', x.withdrawn_as,
        'withdraw_reason', x.withdraw_reason, 'refuse_reason', x.refuse_reason)
      FROM public.procedure_consents x
     WHERE x.tenant_id = v_tenant ORDER BY x.captured_at, x.id;
  ELSIF p_kind = 'keterangan_pasien' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'patient_id', x.patient_id, 'visit_id', coalesce(x.visit_id, i.visit_id), 'kind', x.kind, 'value', x.value,
        'provenance', x.provenance, 'reported_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.author_id),
        'reported_as', x.author_role, 'reported_at', coalesce(i.sent_at, x.created_at), 'decision', w.decision, 'corrected_value', w.corrected_value,
        'clear_reason', w.clear_reason, 'decided_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = w.tenant_id AND st.id = w.verified_by),
        'decided_at', w.verified_at)
      FROM public.intake_facts x LEFT JOIN public.intakes i ON i.tenant_id = x.tenant_id AND i.id = x.intake_id
      LEFT JOIN public.intake_verifications w ON w.tenant_id = x.tenant_id AND w.fact_id = x.id
     WHERE x.tenant_id = v_tenant ORDER BY x.created_at, x.id, w.verified_at, w.id;
  ELSIF p_kind = 'alat_tindakan' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'execution_id', x.execution_id, 'branch_id', x.branch_id, 'patient_id', v.patient_id, 'visit_id', te.visit_id, 'device', d.label,
        'device_type', d.device_type, 'area', x.area, 'settings', x.settings, 'corrects', x.corrects,
        'recorded_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.recorded_by), 'recorded_as', x.recorded_as,
        'recorded_at', x.recorded_at)
      FROM public.treatment_device_lines x
      JOIN public.treatment_executions te ON te.tenant_id = x.tenant_id AND te.id = x.execution_id
      JOIN public.visits v ON v.tenant_id = te.tenant_id AND v.id = te.visit_id
      LEFT JOIN public.branch_devices d ON d.tenant_id = x.tenant_id AND d.id = x.device_id
     WHERE x.tenant_id = v_tenant ORDER BY x.recorded_at, x.id;
  ELSIF p_kind = 'resep' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'prescription_id', p.id, 'branch_id', p.branch_id, 'visit_id', p.visit_id, 'patient_id', p.patient_id,
        'prescriber', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = p.tenant_id AND st.id = p.prescriber_staff_id), 'state', p.state,
        'is_acute', p.is_acute, 'signed_at', p.signed_at, 'valid_until', p.valid_until, 'weight_kg', p.weight_kg, 'created_at', p.created_at, 'item_id', x.id,
        'item', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = x.tenant_id AND cv.id = x.catalog_version_id), 'signa', x.signa,
        'quantity', x.quantity, 'repeats', x.repeats, 'supply_days', x.supply_days, 'external_use', x.external_use, 'removed_at', x.removed_at)
      FROM public.prescriptions p LEFT JOIN public.prescription_items x ON x.tenant_id = p.tenant_id AND x.prescription_id = p.id
     WHERE p.tenant_id = v_tenant ORDER BY p.created_at, p.id, x.added_at, x.id;
  ELSIF p_kind = 'keluhan' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'patient_id', x.patient_id, 'visit_id', x.visit_id, 'kind', x.kind, 'source', x.source, 'triage', x.triage,
        'category', x.category, 'summary', x.summary, 'state', x.state, 'due_at', x.due_at,
        'assigned_to', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.assigned_to),
        'reported_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.flagged_by), 'created_at', x.created_at,
        'resolved_at', x.resolved_at, 'resolved_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.resolved_by),
        'resolution_outcome', x.resolution_outcome, 'resolution_note', x.resolution_note)
      FROM public.complaint_tasks x
     WHERE x.tenant_id = v_tenant ORDER BY x.created_at, x.id;
  ELSIF p_kind = 'insiden' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'classification', x.classification, 'occurred_at', x.occurred_at, 'patient_id', x.patient_id, 'visit_id', x.visit_id,
        'execution_id', x.execution_id, 'complaint_id', x.complaint_id, 'summary', x.summary, 'immediate_response', x.immediate_response, 'state', x.state,
        'reported_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.reported_by), 'reported_at', x.reported_at,
        'investigation', x.investigation, 'root_cause', x.root_cause, 'investigated_at', x.investigated_at, 'corrective_action', x.corrective_action,
        'report_recipient', x.report_recipient, 'submitted_at', x.submitted_at, 'submission_ref', x.submission_ref, 'closed_at', x.closed_at)
      FROM public.clinical_incidents x
     WHERE x.tenant_id = v_tenant ORDER BY x.reported_at, x.id;
  ELSIF p_kind = 'stok' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'batch_id', x.id, 'branch_id', x.branch_id, 'item_id', x.item_id,
        'item', (SELECT lb.name FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb WHERE si.tenant_id = x.tenant_id AND si.id = x.item_id),
        'unit', (SELECT si.unit FROM public.stock_items si WHERE si.tenant_id = x.tenant_id AND si.id = x.item_id), 'batch_no', x.batch_no, 'expiry', x.expiry,
        'quantity', x.quantity, 'state', x.state, 'hold_reason', x.hold_reason, 'received_at', x.received_at)
      FROM public.stock_batches x
     WHERE x.tenant_id = v_tenant ORDER BY x.branch_id, x.item_id, x.expiry, x.id;
  ELSIF p_kind = 'mutasi_stok' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'item_id', x.item_id, 'batch_id', x.batch_id, 'kind', x.kind, 'quantity', x.quantity,
        'balance_after', x.balance_after, 'reason', x.reason, 'source_kind', x.source_kind, 'source_id', x.source_id,
        'created_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.created_by), 'created_as', x.created_as,
        'created_at', x.created_at)
      FROM public.stock_movements x
     WHERE x.tenant_id = v_tenant ORDER BY x.seq;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: export_kind' USING ERRCODE = '22023';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_rows(uuid, integer, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_rows(uuid, integer, text) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.export_signature(p_export uuid, p_gen integer, p_consent uuid) RETURNS bytea
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x public.tenant_exports;
BEGIN
  PERFORM public.export_unbound();
  SELECT * INTO x FROM public.tenant_exports e WHERE e.id = p_export;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  RETURN (SELECT c.signature_png FROM public.procedure_consents c WHERE c.tenant_id = x.tenant_id AND c.id = p_consent);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_signature(uuid, integer, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_signature(uuid, integer, uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.export_keep(p_export uuid, p_gen integer, p_lease_seconds integer DEFAULT 300) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.export_unbound();
  UPDATE public.tenant_exports e
     SET lease_until = greatest(e.lease_until, clock_timestamp() + make_interval(secs => greatest(10, least(coalesce(p_lease_seconds, 300), 3600))))
   WHERE e.id = p_export AND e.state = 'running' AND e.generation = p_gen AND e.lease_until > clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_keep(uuid, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_keep(uuid, integer, integer) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.export_finish(
  p_export uuid,
  p_gen integer,
  p_completed_at timestamptz,
  p_manifest_json text,
  p_manifest_sha256 text
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_tenant uuid;
  v_state text;
  x public.tenant_exports;
  v_count integer;
  v_total bigint;
  v_in_database bigint;
BEGIN
  PERFORM public.export_unbound();
  IF p_completed_at IS NULL OR NOT isfinite(p_completed_at)
     OR p_manifest_json IS NULL OR p_manifest_sha256 IS NULL
     OR p_manifest_sha256 !~ '^[0-9a-f]{64}$'
     OR encode(sha256(convert_to(p_manifest_json, 'UTF8')), 'hex') IS DISTINCT FROM p_manifest_sha256 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: manifest_hash_mismatch' USING ERRCODE = '22023';
  END IF;
  -- R3 P2-3: bound caller timestamp to DB wall clock (±60s) and derive completed_at/expires_at strictly from DB clock.
  IF abs(extract(epoch FROM (p_completed_at - v_now))) > 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: completed_at_skew' USING ERRCODE = '22023';
  END IF;

  SELECT e.tenant_id INTO v_tenant FROM public.tenant_exports e WHERE e.id = p_export;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: export' USING ERRCODE = 'P0002';
  END IF;

  -- Canonical lock order: export_tenant_lock -> tenants_registry FOR SHARE -> tenant_exports FOR UPDATE.
  PERFORM public.export_tenant_lock(v_tenant);
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant FOR SHARE;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;

  SELECT * INTO x FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export FOR UPDATE;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= v_now THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;

  SELECT count(*)::integer, coalesce(sum(f.size), 0)::bigint, coalesce(sum(f.size) FILTER (WHERE NOT f.in_object_store), 0)::bigint
    INTO v_count, v_total, v_in_database
    FROM public.tenant_export_files f
   WHERE f.tenant_id = x.tenant_id AND f.export_id = x.id AND f.generation = p_gen;

  IF v_count > 200000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: export_too_many_entries' USING ERRCODE = '22023';
  END IF;
  IF v_in_database > 268435456 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: export_total_too_large' USING ERRCODE = '22023';
  END IF;

  UPDATE public.tenant_exports
     SET state = 'ready',
         published_generation = p_gen,
         lease_until = NULL,
         completed_at = v_now,
         expires_at = v_now + interval '24 hours',
         size_bytes = v_total,
         file_count = v_count,
         manifest_json = p_manifest_json,
         manifest_sha256 = p_manifest_sha256
   WHERE tenant_id = x.tenant_id AND id = x.id;

  -- Reclaim bytes of any abandoned prior generation immediately (Finding #2 & #5).
  UPDATE public.tenant_export_files
     SET bytes = NULL
   WHERE tenant_id = x.tenant_id AND export_id = x.id AND generation <> p_gen AND bytes IS NOT NULL;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.vendor_tenant_health_reasons(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH o AS (SELECT count(*) FILTER (WHERE er.done_at IS NULL) AS open, min(de.occurred_at) FILTER (WHERE er.done_at IS NULL) AS oldest,
                    count(*) FILTER (WHERE er.done_at IS NULL AND er.attempts >= ec.max_attempts) AS dead
               FROM public.event_receipts er JOIN public.domain_events de ON de.tenant_id = er.tenant_id AND de.id = er.event_id
               JOIN public.event_consumers ec ON ec.name = er.consumer WHERE er.tenant_id = p_tenant),
       w AS (SELECT public.vendor_health_whatsapp(p_tenant, p_now) AS j, public.vendor_service_connected(p_tenant, 'whatsapp') AS is_on),
       q AS (SELECT count(*) AS open, min(x.created_at) AS oldest, public.vendor_service_connected(p_tenant, 'satusehat') AS is_on
               FROM public.satusehat_outbox x WHERE x.tenant_id = p_tenant AND x.state = 'queued'),
       s AS (SELECT count(*) FILTER (WHERE a.started_at > p_now - interval '1 hour' AND a.outcome <> 'ok') AS failed_1h,
                    count(*) FILTER (WHERE a.started_at > p_now - interval '1 hour') AS attempts_1h,
                    count(*) FILTER (WHERE a.outcome <> 'ok') AS failed_24h
               FROM public.satusehat_attempts a WHERE a.tenant_id = p_tenant AND a.started_at > p_now - interval '24 hours' AND a.outcome IS NOT NULL),
       p AS (SELECT count(*) AS n FROM public.payment_webhook_events x
              WHERE x.tenant_id = p_tenant AND x.received_at > p_now - interval '24 hours' AND (x.outcome LIKE 'rejected_%' OR x.outcome LIKE 'dropped_%')),
       m AS (SELECT count(*) AS n FROM public.meta_webhook_receipts x
              WHERE x.tenant_id = p_tenant AND x.received_at > p_now - interval '24 hours' AND x.state = 'rejected_signature'),
       -- the newest export of the clinic failed and nobody has one since (a week long)
       e AS (SELECT count(*) AS n, min(z.requested_at) AS oldest
               FROM (SELECT x.state, x.requested_at FROM public.tenant_exports x WHERE x.tenant_id = p_tenant ORDER BY x.requested_at DESC, x.id DESC LIMIT 1) z
              WHERE z.state = 'failed' AND z.requested_at > p_now - interval '7 days'),
       r(n, code, tone, hit, cnt, oldest) AS (
         SELECT 1, 'events_waiting', 'alert', o.oldest < p_now - interval '15 minutes', o.open, extract(epoch FROM p_now - o.oldest) FROM o
         UNION ALL SELECT 2, 'whatsapp_waiting', 'alert', w.is_on AND coalesce((w.j ->> 'oldest_seconds')::int, 0) > 900, (w.j ->> 'open')::bigint, (w.j ->> 'oldest_seconds')::int FROM w
         UNION ALL SELECT 3, 'satusehat_waiting', 'alert', q.is_on AND q.oldest < p_now - interval '15 minutes', q.open, extract(epoch FROM p_now - q.oldest) FROM q
         UNION ALL SELECT 4, 'satusehat_failing', 'alert', s.attempts_1h > 0 AND s.failed_1h::numeric / nullif(s.attempts_1h, 0) > 0.05, s.failed_1h, NULL FROM s
         UNION ALL SELECT 5, 'events_failed', 'warning', o.dead > 0, o.dead, NULL FROM o
         UNION ALL SELECT 6, 'whatsapp_failed', 'warning', coalesce((w.j ->> 'failed_24h')::int, 0) > 0, (w.j ->> 'failed_24h')::bigint, NULL FROM w
         UNION ALL SELECT 7, 'satusehat_failed', 'warning', s.failed_24h > 0 AND NOT (s.attempts_1h > 0 AND s.failed_1h::numeric / nullif(s.attempts_1h, 0) > 0.05), s.failed_24h, NULL FROM s
         UNION ALL SELECT 8, 'payment_rejected', 'warning', p.n > 0, p.n, NULL FROM p
         UNION ALL SELECT 9, 'meta_rejected', 'warning', m.n > 0, m.n, NULL FROM m
         UNION ALL SELECT 10, 'whatsapp_not_connected', 'info', NOT w.is_on AND (w.j ->> 'open')::int > 0, (w.j ->> 'open')::bigint, NULL FROM w
         UNION ALL SELECT 11, 'satusehat_not_connected', 'info', NOT q.is_on AND q.open > 0, q.open, NULL FROM q
         UNION ALL SELECT 12, 'export_failed', 'warning', e.n > 0, e.n, extract(epoch FROM p_now - e.oldest) FROM e)
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'tone', r.tone, 'count', r.cnt, 'oldest_seconds', floor(r.oldest)::bigint) ORDER BY r.n), '[]'::jsonb) FROM r WHERE r.hit
$$;
