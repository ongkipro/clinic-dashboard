-- 0378_small_questions_keep_their_plan: s-speed
-- As 0364: twelve small questions that others ask per line, per item or per visit (what a line has been paid, how many units are left, was it refused)
-- were SQL functions, planned again for every row when asked from inside another function. In plpgsql the plan is kept. The query of each body is
-- unchanged; owner, grants, volatility, security and search_path stay. Expand-only.
CREATE OR REPLACE FUNCTION public.addition_of_visit(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT EXISTS (
    SELECT 1 FROM public.plan_items t JOIN public.clinical_requests q ON q.tenant_id = t.tenant_id AND q.id = t.request_id
     WHERE t.tenant_id = p_tenant AND t.id = p_item AND t.removed_at IS NULL
       AND q.visit_id = p_visit AND q.kind = 'addition' AND q.state = 'approved' AND q.added_item_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.visit_id = p_visit AND s.plan_item_id = p_item)
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_line_units_at(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamp with time zone)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT coalesce(sum(CASE WHEN l.line_total = 0 THEN l.quantity ELSE ceil(greatest(0, l.line_total - l.cancelled_amount - r.back)::numeric * l.quantity / l.line_total) END), 0) - p_taken
    FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(f.amount), 0) AS back FROM public.refunds f
                        WHERE f.tenant_id = l.tenant_id AND f.invoice_line_id = l.id AND NOT f.delivered AND f.state IN ('requested','approved','paid') AND f.requested_at <= p_at) r
   WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_billed_service(p_tenant uuid, p_item uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT public.package_plan_service(p_tenant, coalesce(
    (SELECT s.plan_item_id FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.selection_items s ON s.tenant_id = p_tenant AND s.plan_item_id = ANY (k.items)
      ORDER BY (s.plan_item_id = p_item) DESC, s.id DESC LIMIT 1), p_item))
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_refused(p_tenant uuid, p_plan uuid, p_item uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT EXISTS (SELECT 1 FROM public.procedure_consents k JOIN public.procedure_consent_items i ON i.tenant_id = k.tenant_id AND i.consent_id = k.id
                  WHERE k.tenant_id = p_tenant AND k.plan_id = p_plan AND k.state = 'refused' AND i.plan_item_id = p_item)
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_plan_service(p_tenant uuid, p_item uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT cv.item_id FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE t.tenant_id = p_tenant AND t.id = p_item
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_item_listed(v visits, p_item uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = p_item)
      OR EXISTS (
    SELECT 1 FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE t.tenant_id = v.tenant_id AND t.id = p_item AND CASE ci.kind
       WHEN 'service' THEN true
       WHEN 'product' THEN
         NOT EXISTS (SELECT 1 FROM public.selection_items s JOIN public.dispensings d ON d.tenant_id = s.tenant_id AND d.selection_item_id = s.id
                      WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = t.id AND (d.state IN ('handed','cancelled')
                        OR EXISTS (SELECT 1 FROM public.product_declines x WHERE x.tenant_id = d.tenant_id AND x.dispensing_id = d.id AND x.ended_at IS NULL)))
         AND (public.addition_of_visit(v.tenant_id, v.id, t.id)
              OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = t.id)
              OR NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id)
                 AND NOT EXISTS (SELECT 1 FROM public.visit_no_purchases n WHERE n.tenant_id = v.tenant_id AND n.visit_id = v.id AND n.withdrawn_at IS NULL))
       ELSE false END)
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_line_paid(p_tenant uuid, p_line uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT (coalesce(sum(a.amount), 0) + coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = p_line
                                                    AND d.state = 'applied'), 0))::bigint FROM public.payment_allocations a
   WHERE a.tenant_id = p_tenant AND a.invoice_line_id = p_line AND NOT a.is_simulated
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_session_settled(s package_sessions)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT NOT EXISTS (
    SELECT 1 FROM public.package_substitutions u WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id AND u.state = 'approved' AND u.difference > 0
       AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                        WHERE l.tenant_id = u.tenant_id AND l.substitution_id = u.id AND i.state = 'issued'
                          AND public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total))
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_item_units(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT coalesce((SELECT ceil(s.quantity) FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.plan_item_id = p_item
                    ORDER BY (s.visit_id = p_visit) DESC, s.id DESC LIMIT 1),
                  (SELECT t.qty FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item))
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.line_units_left(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamp with time zone, p_pending boolean, p_line uuid DEFAULT NULL::uuid, p_amount bigint DEFAULT 0, p_delivered boolean DEFAULT false)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT coalesce(sum(x.quantity - x.und), 0) - p_taken - greatest(0, coalesce(sum(x.al - x.und), 0) - p_taken)
    FROM (SELECT l.quantity,
                 CASE WHEN l.line_total = 0 THEN 0 ELSE l.quantity - ceil(greatest(0, l.line_total - l.cancelled_amount - r.und)::numeric * l.quantity / l.line_total) END AS und,
                 CASE WHEN l.line_total = 0 THEN 0 ELSE l.quantity - ceil(greatest(0, l.line_total - l.cancelled_amount - r.al)::numeric * l.quantity / l.line_total) END AS al
            FROM public.invoice_lines l
           CROSS JOIN LATERAL (SELECT coalesce(sum(f.amount) FILTER (WHERE NOT f.delivered), 0) + CASE WHEN l.id = p_line AND NOT p_delivered THEN p_amount ELSE 0 END AS und,
                                      coalesce(sum(f.amount), 0) + CASE WHEN l.id = p_line THEN p_amount ELSE 0 END AS al
                                 FROM public.refunds f WHERE f.tenant_id = p_tenant AND f.invoice_line_id = l.id
                                  AND (f.state = 'paid' AND f.paid_at <= p_at OR p_pending AND f.state IN ('requested','approved'))) r
           WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)) x
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_terms_changed(k procedure_consents)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT public.consent_rule_on(k.tenant_id, k.branch_id, 'text') AND EXISTS (
    SELECT 1 FROM public.procedure_consent_items ci
      JOIN public.plan_items t ON t.tenant_id = ci.tenant_id AND t.id = ci.plan_item_id AND t.removed_at IS NULL
     CROSS JOIN LATERAL public.consent_item_cost(t.tenant_id, k.branch_id, t) now_
      LEFT JOIN LATERAL (SELECT n.scopes FROM public.procedure_explanations n WHERE n.tenant_id = k.tenant_id AND n.plan_id = k.plan_id AND n.explained_at > k.captured_at AND n.scopes <> '{}'::jsonb -- an explanation under the old text names nothing
                          ORDER BY n.explained_at DESC, n.id DESC LIMIT 1) n ON true
     WHERE ci.tenant_id = k.tenant_id AND ci.consent_id = k.id
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
       AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
       -- Signed as costing nothing (package, linked care): the price list alone is no rise, a bill is.
       AND (ci.estimated_cost IS NOT NULL AND now_.cost > ci.estimated_cost AND NOT (ci.estimated_cost = 0 AND now_.basis = 'price')
         OR n.scopes IS NOT NULL AND n.scopes ->> t.id::text IS DISTINCT FROM ci.scope))
    -- Taken out and added again after a signature under the new text: price, product and area of the new item were never signed for.
    OR public.consent_rule_on(k.tenant_id, k.branch_id, 'text')
       AND EXISTS (SELECT 1 FROM public.procedure_consent_items ci WHERE ci.tenant_id = k.tenant_id AND ci.consent_id = k.id AND ci.estimated_cost IS NOT NULL)
       AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = k.tenant_id AND t.plan_id = k.plan_id AND t.removed_at IS NULL
                      AND NOT EXISTS (SELECT 1 FROM public.procedure_consent_items ci WHERE ci.tenant_id = k.tenant_id AND ci.consent_id = k.id AND ci.plan_item_id = t.id)
                      AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
                      AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id))
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_cluster(p_tenant uuid, p_survivor uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT ARRAY[p_survivor] || coalesce(ARRAY(SELECT m.merged_id FROM public.patient_merges m WHERE m.tenant_id = p_tenant AND m.survivor_id = p_survivor AND m.undone_at IS NULL ORDER BY m.merged_at, m.id), '{}')
  );
END
$function$;
