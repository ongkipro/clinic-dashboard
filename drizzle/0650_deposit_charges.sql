-- 0650_deposit_charges: the patient pays the DP of a held booking from the Halaman Pasien, through the payment port (PR-68). Simulated only: the check
-- deposit_charges_simulated refuses a real charge, because the receipt, the held DP and the books of a real payment are written with the adapter of the
-- chosen provider. A simulated payment books the held time and is never money: no receipt, no DP, nothing in the shift or the ledger.
-- Replaced from its last body: payment_webhook_ingest (0088: an order reference may also be a DP). Expand only.
CREATE TABLE "deposit_charges" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"config_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_account" text NOT NULL,
	"environment" text NOT NULL,
	"channel" text NOT NULL,
	"amount" bigint NOT NULL,
	"order_ref" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"review_flag" text,
	"expires_at" timestamp with time zone NOT NULL,
	"is_simulated" boolean NOT NULL,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "deposit_charges_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "deposit_charges_order_ref_key" UNIQUE("order_ref"),
	CONSTRAINT "deposit_charges_simulated" CHECK ("deposit_charges"."is_simulated" and "deposit_charges"."provider" = 'mock' and "deposit_charges"."environment" <> 'production'),
	CONSTRAINT "deposit_charges_check" CHECK ("deposit_charges"."amount" between 1 and 1000000000000 and "deposit_charges"."channel" in ('qris','va','payment_link')
      and "deposit_charges"."state" in ('pending','paid','expired','failed','cancelled') and ("deposit_charges"."state" = 'paid') = ("deposit_charges"."settled_at" is not null)
      and ("deposit_charges"."review_flag" is null or "deposit_charges"."state" = 'paid' and "deposit_charges"."review_flag" in ('paid_after_expiry','paid_after_cash'))
      and "deposit_charges"."order_ref" ~ '^[A-Z0-9]{6,12}-[0-9a-f]{32}$')
);
--> statement-breakpoint
ALTER TABLE "deposit_charges" ADD CONSTRAINT "deposit_charges_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_charges" ADD CONSTRAINT "deposit_charges_appointment_fk" FOREIGN KEY ("tenant_id","branch_id","appointment_id") REFERENCES "public"."appointments"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_charges" ADD CONSTRAINT "deposit_charges_config_fk" FOREIGN KEY ("tenant_id","config_id") REFERENCES "public"."payment_port_configs"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deposit_charges_one_pending" ON "deposit_charges" USING btree ("tenant_id","appointment_id") WHERE "deposit_charges"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "deposit_charges_appointment_idx" ON "deposit_charges" USING btree ("tenant_id","appointment_id","created_at");--> statement-breakpoint
ALTER TABLE public.deposit_charges ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.deposit_charges FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.deposit_charges', 'tenant-shared', 'payments', '{}', 'patient_page_pay, payment_webhook_ingest (src/modules/payments)', 'the appointment branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.deposit_charges', 'never');--> statement-breakpoint
CREATE FUNCTION public.deposit_charges_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_free text[] := '{state,review_flag,settled_at}'::text[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' OR TG_OP = 'INSERT' AND NEW.state <> 'pending'
     OR TG_OP = 'UPDATE' AND (to_jsonb(NEW) - v_free IS DISTINCT FROM to_jsonb(OLD) - v_free OR OLD.state = 'paid' OR OLD.state <> 'pending' AND NEW.state <> 'paid') THEN
    RAISE EXCEPTION 'a DP charge opens pending, is paid once and is never deleted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_charges_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER deposit_charges_guard BEFORE INSERT OR UPDATE OR DELETE ON public.deposit_charges FOR EACH ROW EXECUTE FUNCTION public.deposit_charges_guard();--> statement-breakpoint
ALTER TABLE public.deposit_charges ENABLE ALWAYS TRIGGER deposit_charges_guard;--> statement-breakpoint
CREATE TRIGGER deposit_charges_no_truncate BEFORE TRUNCATE ON public.deposit_charges FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.deposit_charges ENABLE ALWAYS TRIGGER deposit_charges_no_truncate;--> statement-breakpoint

-- What the patient would pay now for this appointment; null: nothing here (not held, no DP asked, DP or QRIS off, the port not usable). The rules of deposit_receive.
CREATE FUNCTION public.deposit_charge_amount(ap public.appointments, p_now timestamptz) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.booking_dp_amount FROM public.catalog_versions v
   WHERE v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id AND ap.state = 'held' AND ap.hold_until > p_now
     AND (public.deposit_setting(ap.branch_id, p_now)).enabled AND public.appointment_deposit_asked(ap, v)
     AND public.kasir_method_enabled('qris', p_now)
     AND EXISTS (SELECT 1 FROM public.payment_port_configs c WHERE c.tenant_id = ap.tenant_id AND public.payment_port_usable(c) AND c.provider = 'mock' AND 'qris' = ANY (c.channels))
     AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_charge_amount(public.appointments, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- The payment part of the page: one row per appointment that can be paid now or was paid here in the last 30 days.
CREATE FUNCTION public.patient_page_payments(p_token_hash text, p_session_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_session(p_token_hash, p_session_hash);
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('appointment_id', x.id, 'due', x.due, 'service', x.name, 'timezone', x.timezone,
           'charge', CASE WHEN x.cid IS NOT NULL THEN jsonb_build_object('id', x.cid, 'amount', x.amount, 'state', x.state, 'flag', x.review_flag, 'expires_at', x.expires_at, 'at', x.settled_at) END) ORDER BY x.starts_at)
      FROM (SELECT ap.id, ap.starts_at, v.name, b.timezone, public.deposit_charge_amount(ap, v_now) AS due, c.id AS cid, c.amount, c.state, c.review_flag, c.expires_at, c.settled_at
              FROM public.appointments ap JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
              JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
              LEFT JOIN LATERAL (SELECT y.* FROM public.deposit_charges y WHERE y.tenant_id = ap.tenant_id AND y.appointment_id = ap.id
                                    AND (y.state = 'paid' OR y.state = 'pending' AND y.expires_at > v_now AND EXISTS (SELECT 1 FROM public.payment_port_configs p WHERE p.tenant_id = y.tenant_id AND p.id = y.config_id AND p.active)) ORDER BY y.state = 'paid' DESC, y.created_at DESC LIMIT 1) c ON true
             WHERE ap.tenant_id = g.tenant_id AND ap.patient_id = ANY (public.patient_cluster(g.tenant_id, public.patient_canonical(g.tenant_id, g.patient_id)))
               AND ap.created_at > v_now - interval '400 days' AND (ap.state = 'held' AND ap.hold_until > v_now OR c.settled_at > v_now - interval '30 days')) x
     WHERE x.due IS NOT NULL OR x.state = 'paid'), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_payments(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_payments(text, text) TO clinic_app;--> statement-breakpoint

-- Bayar DP: one open charge per appointment, for the amount the clinic asks, until the hold ends. Pressed again: the same charge.
CREATE FUNCTION public.patient_page_pay(p_token_hash text, p_session_hash text, p_appointment uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  ap public.appointments;
  c public.payment_port_configs;
  v_id uuid;
  v_amount bigint;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF NOT public.tenant_capability('new_booking') THEN -- as deposit_receive for a held booking
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new bookings now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_expire_holds(g.tenant_id);
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = g.tenant_id AND x.id = p_appointment
     AND x.patient_id = ANY (public.patient_cluster(g.tenant_id, public.patient_canonical(g.tenant_id, g.patient_id))) FOR UPDATE;
  IF ap.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  IF ap.state <> 'held' OR ap.hold_until <= v_now THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN ap.state = 'held' THEN 'hold_expired' ELSE 'not_scheduled' END USING ERRCODE = '55000';
  END IF;
  v_amount := public.deposit_charge_amount(ap, v_now);
  IF v_amount IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pay_off' USING ERRCODE = '55000';
  END IF;
  c := public.payment_port_of(ap.tenant_id);
  -- an open charge whose time, amount or payment port no longer fits is closed, never changed
  UPDATE public.deposit_charges SET state = 'expired' WHERE tenant_id = ap.tenant_id AND appointment_id = ap.id AND state = 'pending' AND (expires_at <= v_now OR amount <> v_amount OR config_id <> c.id);
  SELECT x.id INTO v_id FROM public.deposit_charges x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'pending';
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  INSERT INTO public.deposit_charges (tenant_id, branch_id, appointment_id, config_id, provider, provider_account, environment, channel, amount, order_ref, expires_at, is_simulated)
  VALUES (ap.tenant_id, ap.branch_id, ap.id, c.id, c.provider, c.provider_account, c.environment, 'qris', v_amount,
          c.order_prefix || '-' || replace(public.uuid_generate_v7()::text, '-', ''), ap.hold_until, c.provider = 'mock')
  RETURNING id INTO v_id;
  PERFORM public.payment_audit_service(ap.tenant_id, 'money_correction', 'deposit_charge', v_id, 'success', 'deposit_charge_created');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_pay(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_pay(text, text, uuid) TO clinic_app;--> statement-breakpoint

-- The practice button: what the mock provider would send for this charge, for the server to sign. Never in production.
CREATE FUNCTION public.patient_page_pay_simulate(p_token_hash text, p_session_hash text, p_charge uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  c public.deposit_charges;
BEGIN
  IF public.payment_deploy_env() = 'production' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pay_off' USING ERRCODE = '55000';
  END IF;
  SELECT x.* INTO c FROM public.deposit_charges x JOIN public.appointments ap ON ap.tenant_id = x.tenant_id AND ap.id = x.appointment_id
   WHERE x.tenant_id = g.tenant_id AND x.id = p_charge AND x.is_simulated AND ap.patient_id = ANY (public.patient_cluster(g.tenant_id, public.patient_canonical(g.tenant_id, g.patient_id)));
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: charge not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('tenant_id', c.tenant_id, 'kek_version', (SELECT p.kek_version FROM public.payment_port_configs p WHERE p.tenant_id = c.tenant_id AND p.id = c.config_id),
    'payload', jsonb_build_object('event_id', 'mockevt_' || replace(c.id::text, '-', '') || '_1', 'order_ref', c.order_ref, 'state', 'paid', 'amount', c.amount, 'at', clock_timestamp(),
      'provider', c.provider, 'provider_account', c.provider_account, 'environment', c.environment));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_pay_simulate(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_pay_simulate(text, text, uuid) TO clinic_app;--> statement-breakpoint

-- One verified answer of the provider. Paid while the time is still held: the booking stands. Paid after it was let go, or after the desk already settled it: flagged for the
-- desk, the appointment is left as it is. The caller holds staff_access and the charge.
CREATE FUNCTION public.deposit_charge_settle(c public.deposit_charges, p_state text, p_amount bigint) RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments;
  v_now timestamptz := clock_timestamp();
  v_flag text;
BEGIN
  IF c.state = 'paid' OR p_state = 'pending' THEN
    RETURN 'duplicate';
  END IF;
  IF p_state <> 'paid' THEN
    IF c.state <> 'pending' THEN
      RETURN 'duplicate';
    END IF;
    UPDATE public.deposit_charges SET state = p_state WHERE tenant_id = c.tenant_id AND id = c.id;
    RETURN 'applied';
  END IF;
  IF p_amount IS DISTINCT FROM c.amount THEN
    RETURN 'rejected_amount';
  END IF;
  PERFORM set_config('app.tenant_id', c.tenant_id::text, true);
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = c.tenant_id AND x.id = c.appointment_id FOR UPDATE;
  IF ap.state = 'held' AND ap.hold_until > v_now THEN
    UPDATE public.appointments SET state = 'booked', hold_until = NULL WHERE tenant_id = ap.tenant_id AND id = ap.id;
    PERFORM public.patient_page_event(ap, 'AppointmentBooked', jsonb_build_object('catalog_version_id', ap.catalog_version_id, 'performer_staff_id', ap.performer_staff_id, 'channel', ap.channel));
  ELSE
    v_flag := CASE WHEN ap.state IN ('booked','confirmed','arrived') OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id) THEN 'paid_after_cash' ELSE 'paid_after_expiry' END;
  END IF;
  UPDATE public.deposit_charges SET state = 'paid', settled_at = v_now, review_flag = v_flag WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM set_config('app.tenant_id', '', true);
  RETURN CASE WHEN v_flag IS NULL THEN 'applied' ELSE 'flagged' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_charge_settle(public.deposit_charges, text, bigint) FROM PUBLIC;--> statement-breakpoint

-- Kasir, DP: what patients paid from their page in the last 30 days, the flagged ones first.
CREATE FUNCTION public.deposit_charge_desk() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'patient', public.kasir_patient_json(c.tenant_id, ap.patient_id, a.role = 'auditor'), 'service', v.name, 'starts_at', ap.starts_at,
             'amount', c.amount, 'at', c.settled_at, 'flag', c.review_flag, 'simulated', c.is_simulated) ORDER BY c.review_flag IS NULL, c.settled_at DESC)
      FROM public.deposit_charges c JOIN public.appointments ap ON ap.tenant_id = c.tenant_id AND ap.id = c.appointment_id
      JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
     WHERE c.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR c.branch_id = a.branch_id) AND c.state = 'paid' AND c.settled_at > clock_timestamp() - interval '30 days'), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_charge_desk() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_charge_desk() TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_webhook_ingest(e jsonb, p_signature_ok boolean, p_timestamp_ok boolean, p_body_sha256 text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.payment_port_configs;
  l record;
  v_tenant uuid;
  v_event uuid;
  v_r jsonb;
  v_outcome text;
  v_charge uuid;
  v_dc public.deposit_charges;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'payment_webhook_ingest runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(e) IS DISTINCT FROM 'object' OR coalesce(p_body_sha256, '') !~ '^[0-9a-f]{64}$' OR p_signature_ok IS NULL OR p_timestamp_ok IS NULL
     OR coalesce(e ->> 'event_id', '') !~ '^[A-Za-z0-9_.:-]{8,80}$' OR coalesce(e ->> 'order_ref', '') !~ '^[A-Z0-9]{6,12}-[0-9a-f]{32}$'
     OR coalesce(e ->> 'provider', '') NOT IN ('mock') OR coalesce(e ->> 'environment', '') NOT IN ('production','staging','demo','local')
     OR coalesce(e ->> 'provider_account', '') !~ '^[a-z0-9][a-z0-9_.-]{2,79}$'
     OR coalesce(e ->> 'state', '') NOT IN ('pending','paid','expired','failed','cancelled')
     OR jsonb_typeof(e -> 'amount') IS DISTINCT FROM 'number' OR (e ->> 'amount') !~ '^\d{1,13}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: webhook' USING ERRCODE = '22023';
  END IF;
  SELECT x.* INTO c FROM public.payment_port_configs x WHERE x.order_prefix = split_part(e ->> 'order_ref', '-', 1) AND x.active;
  IF c.id IS NULL THEN
    PERFORM public.vendor_log(NULL, NULL, NULL, 'payment_webhook_drop', NULL, NULL, 'denied', 'unknown_route', NULL, NULL, 'payment_webhook');
    RETURN 'dropped_unknown_route';
  END IF;
  v_tenant := c.tenant_id;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  IF (e ->> 'provider', e ->> 'provider_account', e ->> 'environment') IS DISTINCT FROM (c.provider, c.provider_account, c.environment) THEN
    v_outcome := 'dropped_tenant_mismatch';
  ELSIF NOT p_signature_ok THEN
    v_outcome := 'rejected_signature';
  ELSIF NOT p_timestamp_ok THEN
    v_outcome := 'rejected_window';
  ELSIF NOT public.payment_port_usable(c) THEN
    v_outcome := 'dropped_tenant_mismatch';
  END IF;
  SELECT x.id INTO v_charge FROM public.payment_charges x WHERE x.tenant_id = v_tenant AND x.order_ref = e ->> 'order_ref';
  IF v_outcome IS NOT NULL THEN
    INSERT INTO public.payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, charge_id, observed_state, amount,
                                               signature_ok, timestamp_ok, outcome, body_sha256)
    VALUES (v_tenant, c.provider, c.provider_account, c.environment, e ->> 'event_id', e ->> 'order_ref', v_charge, e ->> 'state', (e ->> 'amount')::bigint,
            p_signature_ok, p_timestamp_ok, v_outcome, p_body_sha256)
    RETURNING id INTO v_event;
    PERFORM public.payment_audit_service(v_tenant, 'access_denied', 'payment_webhook', v_event, 'denied', v_outcome);
    RETURN v_outcome;
  END IF;
  -- Verified. A repeat of an event id already applied is a duplicate (TD-43: one payment).
  IF EXISTS (SELECT 1 FROM public.payment_webhook_events x WHERE x.provider = c.provider AND x.provider_account = c.provider_account AND x.environment = c.environment
               AND x.provider_event_id = e ->> 'event_id' AND x.outcome IN ('received','applied','flagged','rejected_amount')) THEN
    INSERT INTO public.payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, charge_id, observed_state, amount,
                                               signature_ok, timestamp_ok, outcome, body_sha256)
    VALUES (v_tenant, c.provider, c.provider_account, c.environment, e ->> 'event_id', e ->> 'order_ref', v_charge, e ->> 'state', (e ->> 'amount')::bigint,
            true, true, 'duplicate', p_body_sha256);
    RETURN 'duplicate';
  END IF;
  -- 0650: the DP of a booking, paid from the Halaman Pasien. The event is written first, then its outcome, as for a bill.
  IF v_charge IS NULL THEN
    SELECT * INTO v_dc FROM public.deposit_charges x WHERE x.tenant_id = v_tenant AND x.order_ref = e ->> 'order_ref' FOR UPDATE;
    IF v_dc.id IS NOT NULL THEN
      INSERT INTO public.payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, observed_state, amount,
                                                 signature_ok, timestamp_ok, outcome, body_sha256)
      VALUES (v_tenant, c.provider, c.provider_account, c.environment, e ->> 'event_id', e ->> 'order_ref', e ->> 'state', (e ->> 'amount')::bigint,
              true, true, 'received', p_body_sha256)
      RETURNING id INTO v_event;
      v_outcome := public.deposit_charge_settle(v_dc, e ->> 'state', (e ->> 'amount')::bigint);
      UPDATE public.payment_webhook_events SET outcome = v_outcome WHERE tenant_id = v_tenant AND id = v_event;
      PERFORM public.payment_audit_service(v_tenant, 'money_correction', 'deposit_charge', v_dc.id,
        CASE WHEN v_outcome IN ('applied','flagged','duplicate') THEN 'success' ELSE 'denied' END, 'payment_webhook_' || v_outcome);
      RETURN v_outcome;
    END IF;
  END IF;
  IF v_charge IS NULL THEN
    INSERT INTO public.payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, observed_state, amount,
                                               signature_ok, timestamp_ok, outcome, body_sha256)
    VALUES (v_tenant, c.provider, c.provider_account, c.environment, e ->> 'event_id', e ->> 'order_ref', e ->> 'state', (e ->> 'amount')::bigint,
            true, true, 'dropped_unknown_charge', p_body_sha256)
    RETURNING id INTO v_event;
    PERFORM public.payment_audit_service(v_tenant, 'access_denied', 'payment_webhook', v_event, 'denied', 'dropped_unknown_charge');
    RETURN 'dropped_unknown_charge';
  END IF;
  INSERT INTO public.payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, charge_id, observed_state, amount,
                                             signature_ok, timestamp_ok, outcome, body_sha256)
  VALUES (v_tenant, c.provider, c.provider_account, c.environment, e ->> 'event_id', e ->> 'order_ref', v_charge, e ->> 'state', (e ->> 'amount')::bigint,
          true, true, 'received', p_body_sha256)
  RETURNING id INTO v_event;
  SELECT * INTO l FROM public.payment_charge_locked(v_tenant, v_charge);
  v_r := public.payment_charge_settle(l.ch, l.i, e ->> 'state', (e ->> 'amount')::bigint, v_event, (l.ch).created_by, (l.ch).created_as);
  v_outcome := v_r ->> 'outcome';
  UPDATE public.payment_webhook_events SET outcome = v_outcome WHERE tenant_id = v_tenant AND id = v_event;
  PERFORM public.payment_audit_service(v_tenant, 'money_correction', 'payment_charge', v_charge,
    CASE WHEN v_outcome IN ('applied','flagged','duplicate') THEN 'success' ELSE 'denied' END, 'payment_webhook_' || v_outcome);
  RETURN v_outcome;
END
$$;
