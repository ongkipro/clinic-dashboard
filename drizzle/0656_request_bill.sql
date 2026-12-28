-- 0656_request_bill (DEC-377): Minta Produk Lagi (0654) and its bill. Which counter sale was made for which request stands in a row of its own, written in the
-- transaction of the sale by the functions of the cashier (unchanged) and then patient_page_request_bill. The row says that a bill exists; its state is read from
-- the bill. A request is still finished only by the answer of the desk (DEC-375): nothing here writes patient_page_requests. Expand only.
CREATE TABLE "patient_page_request_bills" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"linked_by" uuid NOT NULL,
	"linked_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "patient_page_request_bills_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_page_request_bills_invoice_key" UNIQUE("tenant_id","invoice_id"),
	CONSTRAINT "patient_page_request_bills_check" CHECK ("patient_page_request_bills"."linked_as" in ('fo_cashier','manager'))
);
--> statement-breakpoint
ALTER TABLE "patient_page_requests" ADD CONSTRAINT "patient_page_requests_tenant_branch_id_key" UNIQUE("tenant_id","branch_id","id");--> statement-breakpoint
ALTER TABLE "patient_page_request_bills" ADD CONSTRAINT "patient_page_request_bills_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_page_request_bills" ADD CONSTRAINT "patient_page_request_bills_request_fk" FOREIGN KEY ("tenant_id","branch_id","request_id") REFERENCES "public"."patient_page_requests"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_page_request_bills" ADD CONSTRAINT "patient_page_request_bills_invoice_fk" FOREIGN KEY ("tenant_id","branch_id","invoice_id") REFERENCES "public"."invoices"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_page_request_bills" ADD CONSTRAINT "patient_page_request_bills_linked_by_fk" FOREIGN KEY ("tenant_id","linked_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "patient_page_request_bills_request_idx" ON "patient_page_request_bills" USING btree ("tenant_id","request_id","created_at");--> statement-breakpoint
ALTER TABLE public.patient_page_request_bills ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.patient_page_request_bills FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_page_request_bills', 'tenant-shared', 'crm', '{}', 'patient_page_request_bill (src/modules/crm/patient-page); read by patient_page_request_bills', 'the branch of the request and of the bill');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_page_request_bills', 'never');--> statement-breakpoint
CREATE TRIGGER patient_page_request_bills_frozen BEFORE UPDATE OR DELETE ON public.patient_page_request_bills FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_page_request_bills ENABLE ALWAYS TRIGGER patient_page_request_bills_frozen;--> statement-breakpoint
CREATE TRIGGER patient_page_request_bills_no_truncate BEFORE TRUNCATE ON public.patient_page_request_bills FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_page_request_bills ENABLE ALWAYS TRIGGER patient_page_request_bills_no_truncate;--> statement-breakpoint

-- One word for the state of a bill, by the same figures as the cashier's own list (kasir_invoice_row, payState). cancelled, emptied (every item taken off) and
-- refunded (all that was paid went back) are over: a new bill needs no question. Refunds of items taken off are already out of `received`.
CREATE FUNCTION public.patient_page_bill_state(i public.invoices) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN i.state = 'void' THEN 'cancelled'
              WHEN x.total = 0 AND x.taken_off > 0 THEN 'emptied'
              WHEN x.outstanding = 0 AND x.received > 0 AND x.returned >= x.received THEN 'refunded'
              WHEN x.void_pending THEN 'cancel_asked'
              WHEN x.outstanding = 0 AND x.received >= x.total THEN 'paid'
              WHEN x.outstanding = 0 THEN 'closed'
              WHEN x.outstanding < x.total AND x.received > 0 THEN 'part' ELSE 'unpaid' END
    FROM (SELECT (r.j ->> 'total')::bigint AS total, (r.j ->> 'outstanding')::bigint AS outstanding, (r.j ->> 'received')::bigint AS received, (r.j ->> 'taken_off')::bigint AS taken_off,
                 (r.j ->> 'void_pending')::boolean AS void_pending,
                 (SELECT coalesce(sum(f.amount), 0) FROM public.refunds f WHERE f.tenant_id = i.tenant_id AND f.invoice_id = i.id AND f.state = 'paid'
                     AND NOT EXISTS (SELECT 1 FROM public.invoice_line_take_offs o WHERE o.tenant_id = f.tenant_id AND o.refund_id = f.id)) AS returned
            FROM (SELECT public.kasir_invoice_row(i, true) AS j) r) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_bill_state(public.invoices) FROM PUBLIC;--> statement-breakpoint

-- p_seen: the newest bill in force the desk was shown and wants a second one beside. Any other bill in force is refused, so two people never make the second bill at once.
CREATE FUNCTION public.patient_page_request_bill(p_request uuid, p_invoice uuid, p_seen uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r public.patient_page_requests;
  i public.invoices;
  v_request uuid;
  v_live uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('fo_cashier','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not sell what patients asked for' USING ERRCODE = '42501';
  ELSIF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the cashier is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.patient_page_requests x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_request AND x.kind = 'produk';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: product request not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_invoice;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  ELSIF NOT i.counter OR i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request_counter_only' USING ERRCODE = '22023';
  ELSIF i.patient_id IS NULL OR public.patient_canonical(a.tenant_id, i.patient_id) <> public.patient_canonical(a.tenant_id, r.patient_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request_patient' USING ERRCODE = '22023';
  END IF;
  SELECT b.request_id INTO v_request FROM public.patient_page_request_bills b WHERE b.tenant_id = a.tenant_id AND b.invoice_id = i.id;
  IF v_request = r.id THEN
    RETURN;
  ELSIF v_request IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request_other' USING ERRCODE = '55000';
  END IF;
  SELECT x.id INTO v_live FROM public.patient_page_request_bills b JOIN public.invoices x ON x.tenant_id = b.tenant_id AND x.id = b.invoice_id
   WHERE b.tenant_id = a.tenant_id AND b.request_id = r.id AND public.patient_page_bill_state(x) NOT IN ('cancelled','emptied','refunded')
   ORDER BY b.created_at DESC, b.id DESC LIMIT 1;
  IF v_live IS NOT NULL AND v_live IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request_billed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.patient_page_request_bills (tenant_id, branch_id, request_id, invoice_id, linked_by, linked_as) VALUES (a.tenant_id, r.branch_id, r.id, i.id, a.staff_id, a.role);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_request_bill(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_request_bill(uuid, uuid, uuid) TO clinic_app;--> statement-breakpoint

-- The bills of these requests, newest first, for who may read the requests (patient_page_request_list). No amount; `id` only for who may open the bill.
CREATE FUNCTION public.patient_page_request_bills(p_requests uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read what patients asked' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('request_id', b.request_id, 'id', CASE WHEN a.role <> 'central_cs' THEN i.id END, 'number', i.number, 'state', s.state,
                                      'live', s.state NOT IN ('cancelled','emptied','refunded')) ORDER BY b.created_at DESC, b.id DESC)
      FROM public.patient_page_request_bills b JOIN public.invoices i ON i.tenant_id = b.tenant_id AND i.id = b.invoice_id
      CROSS JOIN LATERAL (SELECT public.patient_page_bill_state(i) AS state) s
     WHERE b.tenant_id = a.tenant_id AND b.request_id = ANY (p_requests) AND (a.role = 'central_cs' OR b.branch_id = a.branch_id)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_request_bills(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_request_bills(uuid[]) TO clinic_app;
