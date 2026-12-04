-- HYG-AUDIT-28 wave 18 (lane w18-patients; PR-5, DEC-159): identity completion. A patient registered without a number
-- (online_pending from the public booking, 0137; opening_import, 0141; newborn_via_guardian) had no path to gain a NIK, which
-- SATUSEHAT matching needs (satusehat_prepare holds a non-NIK patient for identity review, 0116). patient_identity_correct (0170)
-- now also completes: such a patient becomes a NIK patient (identity_type 'nik', sealed number + blind index, no_identity_reason
-- cleared) by the same roles (front office, central CS, records officer, facility head), with the same TS-side validation and
-- sealing, the same duplicate refusal (duplicate_identity -> Gabung Pasien), a revision changed = {identity_type,
-- identity_number} (kind 'change': first input, sealed values only), a content-free audit row (patient_identity_completed) and
-- the same SATUSEHAT re-match (the 'review / no_nik' decision is superseded, identity holds are requeued). A completion is the
-- NIK's first input, so the 2x24 h rule of Pasal 30(7) does not apply to it; it starts the window for later corrections.
-- Passport / KITAS patients are still refused (not_nik). Same signature: grants, the rls definer allow-list and the
-- authority-clock entry are unchanged. patients_rows_guard admits the completion only with this transaction's revision.
-- Round 2 (review REVIEW-W18-patients): (a) the form states what it expects (p_expect 'complete' | 'correct'; the signature
-- gains it, so the function is dropped and recreated with the same grants): a stale Lengkapi NIK form on a patient that has a
-- NIK by now is refused (ERR_VERSION_CONFLICT identity_changed), never turned into a silent correction, and Koreksi NIK never
-- completes. (b) The revision's before keeps no_identity_reason (the newborn's free text is not lost; the guard checks it).
-- (c) import_rollback (latest 0141) locks the batch's patients first and refuses a batch whose patient has any revision
-- (a completed NIK or an edit by staff): a retired row would keep the NIK's unique index and dead-end a later registration.
-- Deferred (DEC-NEW): the revision viewer and guardian edits.

-- Latest body: 0170_nik_correction.sql, plus the identity completion branch.
CREATE OR REPLACE FUNCTION public.patients_rows_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'patients' AND TG_OP = 'UPDATE' THEN
    IF OLD.opening_batch_id IS NOT NULL
       AND NOT OLD.opening_reversed
       AND NEW.opening_reversed
       AND (NEW.id, NEW.tenant_id, NEW.mrn, NEW.full_name, NEW.birth_date, NEW.sex, NEW.identity_type, NEW.identity_enc,
            NEW.identity_bidx, NEW.no_identity_reason, NEW.religion, NEW.occupation, NEW.education, NEW.marital_status,
            NEW.address, NEW.ihs_patient_id, NEW.registered_branch_id, NEW.opening_batch_id, NEW.created_by, NEW.created_as, NEW.created_at)
           IS NOT DISTINCT FROM
           (OLD.id, OLD.tenant_id, OLD.mrn, OLD.full_name, OLD.birth_date, OLD.sex, OLD.identity_type, OLD.identity_enc,
            OLD.identity_bidx, OLD.no_identity_reason, OLD.religion, OLD.occupation, OLD.education, OLD.marital_status,
            OLD.address, OLD.ihs_patient_id, OLD.registered_branch_id, OLD.opening_batch_id, OLD.created_by, OLD.created_as, OLD.created_at) THEN
      RETURN NEW;
    END IF;
    -- HYG-AUDIT-22 patient_update: demographic columns only, recorded OLD -> NEW by a revision of this transaction.
    IF (NEW.id, NEW.tenant_id, NEW.mrn, NEW.identity_type, NEW.identity_enc, NEW.identity_bidx, NEW.no_identity_reason, NEW.ihs_patient_id,
        NEW.registered_branch_id, NEW.opening_batch_id, NEW.opening_reversed, NEW.created_by, NEW.created_as, NEW.created_at)
       IS NOT DISTINCT FROM
       (OLD.id, OLD.tenant_id, OLD.mrn, OLD.identity_type, OLD.identity_enc, OLD.identity_bidx, OLD.no_identity_reason, OLD.ihs_patient_id,
        OLD.registered_branch_id, OLD.opening_batch_id, OLD.opening_reversed, OLD.created_by, OLD.created_as, OLD.created_at)
       AND EXISTS (SELECT 1 FROM public.patient_revisions r
                    WHERE r.tenant_id = OLD.tenant_id AND r.patient_id = OLD.id AND r.txid = txid_current()
                      AND r.before - 'phone' = public.patient_edit_fields(OLD) AND r.after - 'phone' = public.patient_edit_fields(NEW)) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'patients' AND TG_OP = 'UPDATE' THEN
    -- HYG-AUDIT-57 patient_identity_correct: only the sealed NIK and its blind index change (a NIK stays a NIK), recorded
    -- OLD -> NEW (sealed values) by an identity_number revision of this transaction; every other column unchanged.
    IF OLD.identity_type = 'nik' AND NEW.identity_type = 'nik' AND NEW.identity_enc IS NOT NULL AND NEW.identity_bidx IS NOT NULL
       AND NEW.identity_bidx IS DISTINCT FROM OLD.identity_bidx
       AND to_jsonb(NEW) - 'identity_enc' - 'identity_bidx' = to_jsonb(OLD) - 'identity_enc' - 'identity_bidx'
       AND EXISTS (SELECT 1 FROM public.patient_revisions r
                    WHERE r.tenant_id = OLD.tenant_id AND r.patient_id = OLD.id AND r.txid = txid_current()
                      AND r.changed = ARRAY['identity_number']
                      AND r.before ->> 'identity_enc' = OLD.identity_enc AND r.after ->> 'identity_enc' = NEW.identity_enc) THEN
      RETURN NEW;
    END IF;
    -- HYG-AUDIT-28 patient_identity_correct (completion): a patient without a number (online booking, opening import, newborn via
    -- guardian) becomes a NIK patient: identity_type -> 'nik', the sealed NIK and its index set, no_identity_reason cleared, recorded
    -- by an identity_type + identity_number revision of this transaction; every other column unchanged. Never the reverse.
    IF OLD.identity_type IN ('online_pending','opening_import','newborn_via_guardian') AND NEW.identity_type = 'nik'
       AND OLD.identity_enc IS NULL AND NEW.identity_enc IS NOT NULL AND NEW.identity_bidx IS NOT NULL AND NEW.no_identity_reason IS NULL
       AND to_jsonb(NEW) - 'identity_type' - 'identity_enc' - 'identity_bidx' - 'no_identity_reason'
         = to_jsonb(OLD) - 'identity_type' - 'identity_enc' - 'identity_bidx' - 'no_identity_reason'
       AND EXISTS (SELECT 1 FROM public.patient_revisions r
                    WHERE r.tenant_id = OLD.tenant_id AND r.patient_id = OLD.id AND r.txid = txid_current()
                      AND r.changed = ARRAY['identity_type','identity_number']
                      AND r.before ->> 'identity_type' = OLD.identity_type AND r.before ->> 'identity_enc' IS NULL
                      AND r.before ->> 'no_identity_reason' IS NOT DISTINCT FROM OLD.no_identity_reason
                      AND r.after ->> 'identity_type' = 'nik' AND r.after ->> 'identity_enc' = NEW.identity_enc) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'contact_points' AND TG_OP = 'UPDATE' THEN
    -- HYG-AUDIT-22 patient_update: the old primary phone becomes non-primary history, nothing else changes.
    IF OLD.is_primary AND NOT NEW.is_primary
       AND (NEW.id, NEW.tenant_id, NEW.patient_id, NEW.kind, NEW.value, NEW.created_at)
           IS NOT DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.patient_id, OLD.kind, OLD.value, OLD.created_at)
       AND EXISTS (SELECT 1 FROM public.patient_revisions r
                    WHERE r.tenant_id = OLD.tenant_id AND r.patient_id = OLD.patient_id AND r.txid = txid_current()
                      AND r.before ->> 'phone' = OLD.value AND r.after ->> 'phone' IS DISTINCT FROM OLD.value) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'patient records are never deleted or rewritten here' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patients_rows_guard() FROM PUBLIC;--> statement-breakpoint

-- Latest body: 0170_nik_correction.sql, plus the completion path and the expected mode (new signature: drop, create, same grants).
DROP FUNCTION public.patient_identity_correct(uuid, text, text, text);--> statement-breakpoint
CREATE FUNCTION public.patient_identity_correct(p_patient uuid, p_identity_enc text, p_identity_bidx text, p_reason text, p_expect text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  pt public.patients;
  v_input timestamptz;
  v_rev integer;
  v_rematch boolean := false;
  v_complete boolean;
  o record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['fo_cashier','central_cs','records_officer','facility_head']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not correct the identity number' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('data_request') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: patient data cannot be changed now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  -- The sealed number and its index, in the stored formats (patients_identity_enc_check / _bidx_check).
  IF p_identity_enc IS NULL OR p_identity_bidx IS NULL
     OR p_identity_enc !~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' OR p_identity_bidx !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: identity number required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO pt FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient AND NOT p.opening_reversed FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.patient_is_merged(a.tenant_id, pt.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_merged' USING ERRCODE = '55000';
  END IF;
  -- HYG-AUDIT-28: a patient registered without a number gains its NIK here (completion); passport / KITAS stay as they are.
  IF pt.identity_type NOT IN ('nik','online_pending','opening_import','newborn_via_guardian') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_nik' USING ERRCODE = '22023';
  END IF;
  v_complete := pt.identity_type <> 'nik';
  -- The form's mode must match the stored state: a stale Lengkapi NIK never corrects, Koreksi NIK never completes.
  IF p_expect IS NULL OR p_expect NOT IN ('complete','correct') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: expect' USING ERRCODE = '22023';
  END IF;
  IF (p_expect = 'complete') <> v_complete THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_changed' USING ERRCODE = '55000';
  END IF;
  IF pt.identity_bidx = p_identity_bidx THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
  END IF;
  -- Pasal 30(6)-(7): the NIK's input is its last correction, else the registration; after 2x24 h only the records officer or
  -- the facility head acting corrects it (exactly 48:00 is still inside, as in 0169).
  v_input := greatest(pt.created_at, (SELECT max(r.created_at) FROM public.patient_revisions r
                                       WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id AND 'identity_number' = ANY (r.changed)));
  -- A completion is the NIK's first input, not a correction of one: no 2x24 h limit (any of the four roles, at any time).
  IF NOT v_complete AND a.role NOT IN ('records_officer','facility_head') AND v_input < clock_timestamp() - interval '48 hours' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: late_identity_needs_records_officer' USING ERRCODE = '42501';
  END IF;
  -- The same identity in the tenant: never two records (PR-5, as patient_register); the unique index decides a race.
  IF EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.identity_bidx = p_identity_bidx AND p.id <> pt.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_identity' USING ERRCODE = '55000';
  END IF;
  SELECT coalesce(max(r.revision), 0) + 1 INTO v_rev FROM public.patient_revisions r WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id;
  INSERT INTO public.patient_revisions (tenant_id, patient_id, revision, changed, before, after, reason, created_by, created_as, kind)
  VALUES (pt.tenant_id, pt.id, v_rev, CASE WHEN v_complete THEN ARRAY['identity_type','identity_number'] ELSE ARRAY['identity_number'] END,
          CASE WHEN v_complete THEN jsonb_build_object('identity_type', pt.identity_type, 'identity_enc', pt.identity_enc, 'no_identity_reason', pt.no_identity_reason)
               ELSE jsonb_build_object('identity_type', pt.identity_type, 'identity_enc', pt.identity_enc) END,
          jsonb_build_object('identity_type', 'nik', 'identity_enc', p_identity_enc),
          btrim(p_reason), a.staff_id, a.role, CASE WHEN v_complete THEN 'change' ELSE 'error_fix' END);
  BEGIN
    IF v_complete THEN
      UPDATE public.patients SET identity_type = 'nik', identity_enc = p_identity_enc, identity_bidx = p_identity_bidx, no_identity_reason = NULL
       WHERE tenant_id = pt.tenant_id AND id = pt.id;
    ELSE
      UPDATE public.patients SET identity_enc = p_identity_enc, identity_bidx = p_identity_bidx WHERE tenant_id = pt.tenant_id AND id = pt.id;
    END IF;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_identity' USING ERRCODE = '55000';
    WHEN check_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: identity number required' USING ERRCODE = '22023';
  END;
  -- SATUSEHAT re-match: supersede the current identity decision (the next item looks the new NIK up, as after registration)
  -- and requeue the items held for identity review (new resend items: ids only).
  IF EXISTS (SELECT 1 FROM public.satusehat_patient_identity i WHERE i.tenant_id = pt.tenant_id AND i.patient_id = pt.id AND i.is_current) THEN
    UPDATE public.satusehat_patient_identity SET is_current = false WHERE tenant_id = pt.tenant_id AND patient_id = pt.id AND is_current;
    v_rematch := true;
  END IF;
  FOR o IN SELECT x.id FROM public.satusehat_outbox x JOIN public.satusehat_visit_context c ON c.tenant_id = x.tenant_id AND c.visit_id = x.visit_id
            WHERE x.tenant_id = pt.tenant_id AND x.state = 'held' AND x.hold_reason = 'identity_review'
              AND c.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id)) LOOP
    PERFORM public.satusehat_requeue(pt.tenant_id, o.id);
    v_rematch := true;
  END LOOP;
  PERFORM public.audit_append('settings_change', 'patient', pt.id, 'success', CASE WHEN v_complete THEN 'patient_identity_completed' ELSE 'patient_identity_corrected' END);
  RETURN jsonb_build_object('revision', v_rev, 'rematch', v_rematch, 'completed', v_complete);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_identity_correct(uuid, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_identity_correct(uuid, text, text, text, text) TO clinic_app;--> statement-breakpoint

-- ── import_rollback: refuse after a completion (latest body 0141_opening_import.sql) ──────────────────────
CREATE OR REPLACE FUNCTION public.import_rollback(p_batch_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_b public.import_batches%ROWTYPE;
  v_now timestamptz;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_f record;
  v_be public.balance_entries%ROWTYPE;
  v_acc_bal bigint;
  v_rev integer := 0;
BEGIN
  SELECT * INTO a FROM public._import_owner_actor();
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  v_now := clock_timestamp();

  IF v_reason NOT IN ('cutover_correction', 'duplicate_batch', 'mapping_error', 'owner_cancelled') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid rollback reason code' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_b FROM public.import_batches
   WHERE tenant_id = a.tenant_id AND id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: import batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.state <> 'applied' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: only applied batches may roll back' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.ledger_periods lp
     WHERE lp.tenant_id = a.tenant_id AND lp.period = to_char(v_b.cutover_date, 'YYYY-MM')
  ) THEN
    RAISE EXCEPTION 'ERR_PERIOD_LOCKED: cutover period is locked' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.audit_events ae
     WHERE ae.tenant_id = a.tenant_id
       AND ae.action = 'export'
       AND ae.object_kind = 'journal'
       AND ae.outcome = 'success'
       AND ae.reason_code = 'journal_exported'
       AND ae.at >= v_b.applied_at
  ) THEN
    RAISE EXCEPTION 'ERR_JOURNAL_EXPORTED: cannot roll back after official journal export' USING ERRCODE = '55000';
  END IF;

  -- HYG-AUDIT-28 (0172): lock the batch's patients before the checks, so a NIK completion (FOR UPDATE on the patient) and the
  -- rollback serialise; a patient with any revision (a completed NIK, an edit by staff) keeps the batch from rolling back.
  PERFORM 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.opening_batch_id = p_batch_id ORDER BY p.id FOR UPDATE;

  -- Check ALL clinical, billing, and outside-batch financial dependencies on imported patients (r2 P1 #2):
  IF EXISTS (
    SELECT 1 FROM public.patients p
     WHERE p.tenant_id = a.tenant_id AND p.opening_batch_id = p_batch_id
       AND (
         EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.invoices inv WHERE inv.tenant_id = a.tenant_id AND inv.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.consents co WHERE co.tenant_id = a.tenant_id AND co.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.patient_revisions pr WHERE pr.tenant_id = a.tenant_id AND pr.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.patient_merges pm WHERE pm.tenant_id = a.tenant_id AND (pm.survivor_id = p.id OR pm.merged_id = p.id))
         OR EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = a.tenant_id AND pk.patient_id = p.id AND pk.opening_batch_id IS DISTINCT FROM p_batch_id)
         OR EXISTS (SELECT 1 FROM public.booking_deposits bd WHERE bd.tenant_id = a.tenant_id AND bd.patient_id = p.id AND bd.opening_batch_id IS DISTINCT FROM p_batch_id)
         OR EXISTS (SELECT 1 FROM public.receivables rv WHERE rv.tenant_id = a.tenant_id AND rv.patient_id = p.id AND rv.opening_batch_id IS DISTINCT FROM p_batch_id)
         OR EXISTS (
           SELECT 1 FROM public.balance_accounts ba
             JOIN public.balance_entries be ON be.tenant_id = ba.tenant_id AND be.account_id = ba.id
            WHERE ba.tenant_id = a.tenant_id AND ba.patient_id = p.id
              AND NOT EXISTS (
                SELECT 1 FROM public.import_opening_facts f2
                 WHERE f2.tenant_id = a.tenant_id
                   AND f2.batch_id = p_batch_id
                   AND f2.fact_kind = 'balance'
                   AND be.source_kind = 'import_opening_fact'
                   AND be.source_id = f2.id
              )
         )
       )
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported patient already has clinical, billing, or outside-batch financial activity' USING ERRCODE = '55000';
  END IF;

  -- Same-batch balance credits are permitted (r2 P2 #4); null-safe NOT EXISTS catches payment-backed debits (NULL source_kind/source_id; r3 P1 #2):
  IF EXISTS (
    SELECT 1 FROM public.import_opening_facts f
      JOIN public.balance_entries be ON be.tenant_id = f.tenant_id AND be.id = f.entity_id
     WHERE f.tenant_id = a.tenant_id AND f.batch_id = p_batch_id AND f.fact_kind = 'balance'
       AND EXISTS (
         SELECT 1 FROM public.balance_entries be2
          WHERE be2.tenant_id = be.tenant_id AND be2.account_id = be.account_id AND be2.seq > be.seq
            AND NOT EXISTS (
              SELECT 1 FROM public.import_opening_facts f2
               WHERE f2.tenant_id = a.tenant_id
                 AND f2.batch_id = p_batch_id
                 AND f2.fact_kind = 'balance'
                 AND be2.source_kind = 'import_opening_fact'
                 AND be2.source_id = f2.id
            )
       )
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported balance already used or adjusted' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.packages pk
     WHERE pk.tenant_id = a.tenant_id AND pk.opening_batch_id = p_batch_id
       AND (
         pk.state <> 'active'
         OR EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = pk.tenant_id AND ps.package_id = pk.id AND ps.state <> 'available')
         OR EXISTS (SELECT 1 FROM public.package_substitutions su WHERE su.tenant_id = pk.tenant_id AND su.package_id = pk.id)
       )
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported package already reserved, redeemed, or modified' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.booking_deposits bd
     WHERE bd.tenant_id = a.tenant_id AND bd.opening_batch_id = p_batch_id
       AND (bd.state <> 'held' OR bd.appointment_id IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported booking deposit already matched or decided' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.receivables rv
     WHERE rv.tenant_id = a.tenant_id AND rv.opening_batch_id = p_batch_id
       AND (rv.state <> 'open' OR rv.collected_amount > 0 OR rv.written_off_amount > 0)
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported receivable already collected or written off' USING ERRCODE = '55000';
  END IF;

  -- Unwind financial facts (balances in descending seq order per r2 P2 #4):
  FOR v_f IN
    SELECT f.id, f.fact_kind, f.entity_id, f.branch_id, f.amount_idr,
           coalesce(be.seq, 0) AS bal_seq
      FROM public.import_opening_facts f
      LEFT JOIN public.balance_entries be ON f.fact_kind = 'balance' AND be.tenant_id = f.tenant_id AND be.id = f.entity_id
     WHERE f.tenant_id = a.tenant_id AND f.batch_id = p_batch_id AND f.reversed_at IS NULL
     ORDER BY bal_seq DESC, f.id DESC
     FOR UPDATE OF f
  LOOP
    IF v_f.fact_kind = 'balance' THEN
      SELECT * INTO v_be FROM public.balance_entries WHERE tenant_id = a.tenant_id AND id = v_f.entity_id;
      SELECT ba.balance INTO v_acc_bal FROM public.balance_accounts ba WHERE ba.tenant_id = a.tenant_id AND ba.id = v_be.account_id FOR UPDATE;
      INSERT INTO public.balance_entries (
        tenant_id, account_id, branch_id, kind, amount, balance_after,
        vat_settled, source_kind, source_id, command_key, created_by, created_as, created_at
      ) VALUES (
        a.tenant_id, v_be.account_id, v_be.branch_id, 'opening_reversal', -v_be.amount, v_acc_bal - v_be.amount,
        false, 'import_opening_fact', v_f.id, 'openbalrev:' || v_f.id::text, a.staff_id, 'owner', v_be.created_at
      );
    ELSIF v_f.fact_kind = 'package' THEN
      UPDATE public.package_sessions
         SET state = 'closed', version = version + 1
       WHERE tenant_id = a.tenant_id AND package_id = v_f.entity_id AND state = 'available';
      UPDATE public.packages
         SET state = 'cancelled', closed_at = v_now, closed_by = a.staff_id, closed_as = 'owner',
             close_reason = 'opening_import_reversed', paid_unused_moved = 0, remainder_cancelled = price
       WHERE tenant_id = a.tenant_id AND id = v_f.entity_id AND state = 'active';
    ELSIF v_f.fact_kind = 'booking_dp' THEN
      UPDATE public.booking_deposits
         SET state = 'opening_reversed', decided_at = received_at, decided_by = a.staff_id, decided_as = 'owner',
             decision_code = 'opening_import_reversed'
       WHERE tenant_id = a.tenant_id AND id = v_f.entity_id AND state = 'held';
    ELSIF v_f.fact_kind = 'receivable' THEN
      UPDATE public.receivables
         SET state = 'opening_reversed'
       WHERE tenant_id = a.tenant_id AND id = v_f.entity_id AND state = 'open';
    END IF;

    UPDATE public.import_opening_facts
       SET reversed_at = v_now
     WHERE tenant_id = a.tenant_id AND id = v_f.id;

    INSERT INTO public.domain_events (
      tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload
    ) VALUES (
      a.tenant_id, v_f.branch_id, 'OpeningImportReversed', 'import_opening_fact', v_f.id,
      a.staff_id, 'owner',
      jsonb_build_object('batch_id', p_batch_id, 'fact_id', v_f.id, 'fact_kind', v_f.fact_kind)
    );
    v_rev := v_rev + 1;
  END LOOP;

  -- Retire imported patients via one-way opening_reversed = true (r2 P1 #2; zero deletes, hidden from active reads):
  UPDATE public.patients
     SET opening_reversed = true
   WHERE tenant_id = a.tenant_id AND opening_batch_id = p_batch_id AND NOT opening_reversed;

  UPDATE public.source_id_map
     SET state = 'reversed', reversed_at = v_now
   WHERE tenant_id = a.tenant_id AND batch_id = p_batch_id AND state = 'active';

  UPDATE public.import_rows
     SET applied_state = 'reversed'
   WHERE tenant_id = a.tenant_id AND batch_id = p_batch_id AND applied_state = 'applied';

  UPDATE public.import_batches
     SET state = 'rolled_back', rolled_back_by = a.staff_id, rolled_back_at = v_now, rollback_reason = v_reason
   WHERE tenant_id = a.tenant_id AND id = p_batch_id;

  PERFORM public.audit_append('settings_change', 'import_batch', p_batch_id, 'success', 'import_batch_rolled_back');
  RETURN jsonb_build_object('batchId', p_batch_id, 'state', 'rolled_back', 'reversedFacts', v_rev);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_rollback(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.import_rollback(uuid, text) TO clinic_app;--> statement-breakpoint
