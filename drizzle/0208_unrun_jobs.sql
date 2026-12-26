-- GAPS N14 (R3; TEN-2, TEN-5, DATA-58, TD-31, PR-53, PR-61, DEC-114): the four jobs no process ran, one clinic per call, so that the worker gives
-- each clinic its own transaction (src/lib/each-tenant.ts, as 0194 does for the scans). Expand-only: four new functions, one grant and a lock limit; no
-- table, policy, trigger or earlier function body changes. Each refuses a connection bound to a clinic, waits at most 15 seconds for a lock, and finds nothing
-- the second time; two workers at once skip each other's rows or judge them again after the lock.

-- The clinic list of 0194, now also for the jobs that run on the clinic_executor login.
GRANT EXECUTE ON FUNCTION public.worker_scan_tenants(boolean) TO clinic_executor;--> statement-breakpoint

-- 1. Imported rows after their 7 days (purge_after, frozen at staging). Body: import_purge_expired (0141) for one clinic. It empties the sealed
-- temporary copy of the file (import_rows.payload_enc) and nothing else: the patients, packages, balances and facts an applied batch created stay,
-- and so do the row's hashes and local id, which a rollback needs.
CREATE FUNCTION public.import_purge_expired_tenant(p_tenant uuid, p_limit integer DEFAULT 50) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_purged integer := 0;
  v_row record;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: purge must run unbound' USING ERRCODE = '42501';
  END IF;
  FOR v_row IN
    SELECT tenant_id, id
      FROM public.import_batches
     WHERE tenant_id = p_tenant
       AND payload_purged_at IS NULL
       AND purge_after <= v_now
       AND state <> 'applying'
     ORDER BY purge_after ASC
     LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.import_rows
       SET payload_enc = NULL
     WHERE tenant_id = v_row.tenant_id AND batch_id = v_row.id AND payload_enc IS NOT NULL;
    UPDATE public.import_batches
       SET payload_purged_at = v_now
     WHERE tenant_id = v_row.tenant_id AND id = v_row.id;
    v_purged := v_purged + 1;
  END LOOP;
  RETURN v_purged;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_purge_expired_tenant(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.import_purge_expired_tenant(uuid, integer) TO clinic_executor;--> statement-breakpoint

-- 2. Approved fee changes and waivers that can be applied now. The worker applies each with vendor_billing_apply_fee_change / _apply_waiver (0119),
-- which judge the same rules again under the billing lock and consume the request once. A request that can no longer be applied is not listed, so
-- it is not tried again every cycle: approval older than 30 days, approver no longer an active platform owner, month reached, already invoiced or
-- already set by another change, invoice closed, amount above what is still open. Issue, advice and reminders stay off (DEC-114).
CREATE FUNCTION public.vendor_billing_apply_due(p_tenant uuid) RETURNS TABLE (id uuid, kind text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the billing worker runs unbound' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT q.id, q.kind FROM public.vendor_requests q
     WHERE q.tenant_id = p_tenant AND q.kind IN ('server_fee_change','invoice_waiver') AND q.state = 'approved' AND q.consumed_at IS NULL
       AND q.decided_at >= v_now - interval '30 days'
       AND EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = 'platform_owner'
                    WHERE v.id = q.decided_by AND v.state = 'active')
       AND CASE q.kind
             WHEN 'server_fee_change' THEN
               q.payload ->> 'effective_month' > to_char(v_now AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM')
               AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant AND i.period >= q.payload ->> 'effective_month')
               AND NOT EXISTS (SELECT 1 FROM public.server_fee_versions f WHERE f.tenant_id = p_tenant AND f.effective_month = q.payload ->> 'effective_month')
             ELSE EXISTS (SELECT 1 FROM public.vendor_invoices i
                           WHERE i.tenant_id = p_tenant AND i.id::text = q.payload ->> 'invoice_id' AND i.state = 'issued'
                             AND (q.payload ->> 'amount_rupiah')::integer BETWEEN 1 AND public.vendor_invoice_outstanding(i.id))
           END
     ORDER BY q.decided_at, q.id
     LIMIT 50;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_apply_due(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_billing_apply_due(uuid) TO clinic_executor;--> statement-breakpoint
-- The two apply functions wait for the clinic's billing lock: the same limit as the other per-clinic jobs, so one clinic never holds up the rest.
ALTER FUNCTION public.vendor_billing_apply_fee_change(uuid, uuid, text) SET lock_timeout = '15s';--> statement-breakpoint
ALTER FUNCTION public.vendor_billing_apply_waiver(uuid, uuid, text) SET lock_timeout = '15s';--> statement-breakpoint

-- 3. A practitioner NIK stored for "Cari Nomor IHS" is cleared once its 15 minutes are over. The sweep of satusehat_practitioner_lookup_claim
-- (0128) for one clinic, without the claim: no lookup is leased, no NIK is opened and no call follows.
CREATE FUNCTION public.satusehat_practitioner_lookup_expire_tenant(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  l public.satusehat_practitioner_lookups;
  n integer := 0;
BEGIN
  PERFORM public.satusehat_unbound();
  FOR l IN SELECT * FROM public.satusehat_practitioner_lookups x
            WHERE x.tenant_id = p_tenant AND x.state IN ('pending','leased') AND x.expires_at <= v_now FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.satusehat_practitioner_lookups SET state = 'expired', nik_enc = NULL, lease_until = NULL, finished_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id;
    PERFORM public.satusehat_audit_service(l.tenant_id, 'satusehat_practitioner_lookup', l.id, 'success', 'satusehat_lookup_expired');
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.satusehat_practitioner_lookup_expire_tenant(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.satusehat_practitioner_lookup_expire_tenant(uuid) TO clinic_app;--> statement-breakpoint

-- 4. Vendor support sessions past their end, or of a closed clinic, are ended in the record. Body: support_session_expire (0049) for one clinic;
-- the day-old bind rows it deletes are this clinic's only.
CREATE FUNCTION public.support_session_expire_tenant(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the support expiry runs unbound' USING ERRCODE = '42501';
  END IF;
  FOR r IN SELECT s.id, s.tenant_id, (t.lifecycle_state = 'closed') AS closed
             FROM public.support_sessions s JOIN public.tenants_registry t ON t.id = s.tenant_id
            WHERE s.tenant_id = p_tenant AND s.state <> 'ended' AND (s.state = 'active' AND s.ends_at <= clock_timestamp() OR t.lifecycle_state = 'closed')
            ORDER BY s.tenant_id, s.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
    -- HYG-008b (A-03): judged again after the lock: an extension committed while the sweep waited
    -- keeps the session.
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM public.support_sessions s JOIN public.tenants_registry t ON t.id = s.tenant_id
       WHERE s.id = r.id AND s.state <> 'ended'
         AND (s.state = 'active' AND s.ends_at <= clock_timestamp() OR t.lifecycle_state = 'closed'));
    IF public.support_session_end(r.id, CASE WHEN r.closed THEN 'tenant_closed' ELSE 'expired' END, NULL, NULL, NULL,
                                  public.vendor_service_name('support.expiry'), NULL) THEN
      n := n + 1;
    END IF;
  END LOOP;
  DELETE FROM public.support_session_bindings b USING public.support_sessions s
   WHERE s.id = b.session_id AND s.tenant_id = p_tenant AND b.bound_at < clock_timestamp() - interval '1 day';
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.support_session_expire_tenant(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.support_session_expire_tenant(uuid) TO clinic_executor;
