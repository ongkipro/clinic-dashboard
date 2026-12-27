-- 0655_payment_provider_details (DEC-376, SET-14, PR-68): the owner types in what the clinic's payment provider gave: names, numbers, fees, the account the
-- money comes to, the agreement, and the keys. Nothing here opens online payment: payment_port_configs still knows only the simulation, and the adapter of the
-- chosen provider comes with its own task. A key arrives sealed with the clinic's data key (`payment.*`), is never answered back, and no function opens it yet.
-- Read and written by the owner alone, through the two definers. Expand only.
CREATE TABLE "payment_provider_details" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider_name" text NOT NULL,
	"merchant_id" text,
	"client_key" text,
	"mode" text NOT NULL,
	"channels" text[] NOT NULL,
	"fees" jsonb NOT NULL,
	"bank_name" text,
	"account_no" text,
	"account_name" text,
	"settle_days" integer,
	"paper_state" text NOT NULL,
	"agreement_no" text,
	"agreement_on" date,
	"note" text,
	"sealed" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "payment_provider_details_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payment_provider_details_tenant_key" UNIQUE("tenant_id"),
	CONSTRAINT "payment_provider_details_check" CHECK ("payment_provider_details"."mode" in ('sandbox','production') and "payment_provider_details"."paper_state" in ('none','in_progress','signed') and "payment_provider_details"."channels" <@ array['qris','va','payment_link']::text[]
      and length("payment_provider_details"."provider_name") between 2 and 80 and "payment_provider_details"."settle_days" between 0 and 30 and "payment_provider_details"."account_no" ~ '^[0-9]{5,30}$' and jsonb_typeof("payment_provider_details"."fees") = 'object' and jsonb_typeof("payment_provider_details"."sealed") = 'object' and "payment_provider_details"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "payment_provider_details" ADD CONSTRAINT "payment_provider_details_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_provider_details" ADD CONSTRAINT "payment_provider_details_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.payment_provider_details ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.payment_provider_details FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.payment_provider_details', 'tenant-shared', 'payments', '{}', 'payment_provider_save (src/modules/payments/provider.ts); read by payment_provider_view', 'none (tenant-wide)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payment_provider_details', 'never');--> statement-breakpoint
CREATE TRIGGER payment_provider_details_no_truncate BEFORE TRUNCATE ON public.payment_provider_details FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.payment_provider_details ENABLE ALWAYS TRIGGER payment_provider_details_no_truncate;--> statement-breakpoint

-- What the owner sees: of a key only the day it was saved.
CREATE FUNCTION public.payment_provider_view() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: owner' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT to_jsonb(d) - 'id' - 'tenant_id' - 'sealed' - 'updated_by'
                 || jsonb_build_object('keys', (SELECT coalesce(jsonb_object_agg(k.key, k.value -> 'at'), '{}'::jsonb) FROM jsonb_each(d.sealed) k),
                                       'updated_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.updated_by))
            FROM public.payment_provider_details d WHERE d.tenant_id = a.tenant_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_provider_view() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_provider_view() TO clinic_app;--> statement-breakpoint

-- p_version: the version the form was drawn from, 0 for the first save. p_keys: only the keys that change, a sealed value or null to remove it. Keys belong to
-- one provider, merchant and mode: when one of the three changes, the keys that were not typed again are dropped (`dropped`).
CREATE FUNCTION public.payment_provider_save(p jsonb, p_keys jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  d public.payment_provider_details;
  n public.payment_provider_details;
  v_kept jsonb;
  v_dropped boolean := false;
  k record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: owner' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the clinic cannot change this now' USING ERRCODE = '42501';
  END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' OR p_keys IS NULL OR jsonb_typeof(p_keys) <> 'object' OR p_version IS NULL
     OR p - ARRAY['provider_name','merchant_id','client_key','mode','channels','fees','bank_name','account_no','account_name','settle_days','paper_state','agreement_no','agreement_on','note'] <> '{}'::jsonb
     OR p_keys - ARRAY['secret_key','webhook_secret','private_key'] <> '{}'::jsonb
     OR jsonb_typeof(p -> 'channels') IS DISTINCT FROM 'array' OR jsonb_typeof(p -> 'fees') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shape' USING ERRCODE = '22023';
  END IF;
  FOR k IN SELECT * FROM jsonb_each(p_keys) LOOP
    -- only a value sealed by the application (envelope v1), never a readable key
    IF k.value <> 'null'::jsonb AND (jsonb_typeof(k.value) <> 'string' OR length(k.value #>> '{}') > 12000
       OR (k.value #>> '{}') !~ '^v1\.[0-9]+\.[A-Za-z0-9_+/=-]+\.[A-Za-z0-9_+/=-]+\.[A-Za-z0-9_+/=-]+$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: key' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  -- text is text and the days are a whole number, before anything is read as a column
  IF EXISTS (SELECT 1 FROM jsonb_each(p - '{channels,fees}'::text[]) f
              WHERE jsonb_typeof(f.value) <> 'null' AND CASE f.key WHEN 'settle_days' THEN jsonb_typeof(f.value) <> 'number' OR (f.value #>> '{}') !~ '^[0-9]{1,2}$'
                      WHEN 'agreement_on' THEN jsonb_typeof(f.value) <> 'string' OR (f.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                      ELSE jsonb_typeof(f.value) <> 'string' OR (CASE f.key WHEN 'note' THEN translate(f.value #>> '{}', E'\t\r\n', '') ELSE f.value #>> '{}' END) ~ '[[:cntrl:]]' END)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'channels') c(j) WHERE jsonb_typeof(c.j) <> 'string') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: field' USING ERRCODE = '22023';
  END IF;
  BEGIN
    n := jsonb_populate_record(NULL::public.payment_provider_details, p - 'channels');
  EXCEPTION WHEN data_exception THEN -- 2026-02-31
    RAISE EXCEPTION 'ERR_INVALID_INPUT: field' USING ERRCODE = '22023';
  END;
  SELECT coalesce(array_agg(DISTINCT c ORDER BY c), '{}') INTO n.channels FROM jsonb_array_elements_text(p -> 'channels') c;
  IF n.provider_name IS NULL OR n.provider_name <> btrim(n.provider_name) OR length(n.provider_name) NOT BETWEEN 2 AND 80 OR n.mode IS NULL OR n.mode NOT IN ('sandbox','production')
     OR n.paper_state IS NULL OR n.paper_state NOT IN ('none','in_progress','signed') OR NOT n.channels <@ ARRAY['qris','va','payment_link']
     OR length(n.merchant_id) > 120 OR length(n.client_key) > 300 OR length(n.bank_name) > 80 OR n.account_no !~ '^[0-9]{5,30}$' OR length(n.account_name) > 120
     OR n.settle_days NOT BETWEEN 0 AND 30 OR length(n.agreement_no) > 80 OR n.agreement_on NOT BETWEEN DATE '2000-01-01' AND DATE '2100-01-01' OR length(n.note) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: field' USING ERRCODE = '22023';
  END IF;
  -- a fee only for a chosen channel: hundredths of a percent and whole rupiah
  IF EXISTS (SELECT 1 FROM jsonb_each(n.fees) f
              WHERE NOT f.key = ANY (n.channels) OR jsonb_typeof(f.value) <> 'object' OR f.value - ARRAY['bps','flat'] <> '{}'::jsonb
                 OR jsonb_typeof(f.value -> 'bps') IS DISTINCT FROM 'number' OR jsonb_typeof(f.value -> 'flat') IS DISTINCT FROM 'number'
                 OR coalesce(f.value ->> 'bps', '') !~ '^[0-9]{1,4}$' OR coalesce(f.value ->> 'flat', '') !~ '^[0-9]{1,6}$'
                 OR (f.value ->> 'bps')::integer > 1000 OR (f.value ->> 'flat')::integer > 100000) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fees' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.payment_provider_details x WHERE x.tenant_id = a.tenant_id FOR UPDATE;
  IF coalesce(d.version, 0) <> p_version THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: changed' USING ERRCODE = '55000';
  END IF;
  v_kept := coalesce(d.sealed, '{}'::jsonb) - ARRAY(SELECT jsonb_object_keys(p_keys));
  IF v_kept <> '{}'::jsonb AND (d.provider_name, coalesce(d.merchant_id, ''), d.mode) IS DISTINCT FROM (n.provider_name, coalesce(n.merchant_id, ''), n.mode) THEN
    v_kept := '{}'::jsonb;
    v_dropped := true;
  END IF;
  n.sealed := v_kept || coalesce((SELECT jsonb_object_agg(x.key, jsonb_build_object('v', x.value, 'at', clock_timestamp())) FROM jsonb_each(p_keys) x WHERE x.value <> 'null'::jsonb), '{}'::jsonb);
  INSERT INTO public.payment_provider_details AS t (tenant_id, provider_name, merchant_id, client_key, mode, channels, fees, bank_name, account_no, account_name, settle_days,
                                                    paper_state, agreement_no, agreement_on, note, sealed, version, updated_by, updated_at)
  VALUES (a.tenant_id, n.provider_name, n.merchant_id, n.client_key, n.mode, n.channels, n.fees, n.bank_name, n.account_no, n.account_name, n.settle_days,
          n.paper_state, n.agreement_no, n.agreement_on, n.note, n.sealed, p_version + 1, a.staff_id, clock_timestamp())
  ON CONFLICT (tenant_id) DO UPDATE SET (provider_name, merchant_id, client_key, mode, channels, fees, bank_name, account_no, account_name, settle_days, paper_state, agreement_no,
                                         agreement_on, note, sealed, version, updated_by, updated_at)
    = (EXCLUDED.provider_name, EXCLUDED.merchant_id, EXCLUDED.client_key, EXCLUDED.mode, EXCLUDED.channels, EXCLUDED.fees, EXCLUDED.bank_name, EXCLUDED.account_no, EXCLUDED.account_name,
       EXCLUDED.settle_days, EXCLUDED.paper_state, EXCLUDED.agreement_no, EXCLUDED.agreement_on, EXCLUDED.note, EXCLUDED.sealed, EXCLUDED.version, EXCLUDED.updated_by, EXCLUDED.updated_at)
    WHERE t.version = p_version;
  IF NOT FOUND THEN -- the lock of tenant_actor_lock already keeps two saves apart; this holds without it
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: changed' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'payment_provider', a.tenant_id, 'success',
    CASE WHEN (d.account_no, d.account_name, d.bank_name) IS DISTINCT FROM (n.account_no, n.account_name, n.bank_name) AND d.tenant_id IS NOT NULL THEN 'payment_provider_account_changed'
         WHEN p_keys <> '{}'::jsonb OR v_dropped THEN 'payment_provider_keys_changed' ELSE 'payment_provider_saved' END);
  RETURN jsonb_build_object('version', p_version + 1, 'dropped', v_dropped);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_provider_save(jsonb, jsonb, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_provider_save(jsonb, jsonb, integer) TO clinic_app;
