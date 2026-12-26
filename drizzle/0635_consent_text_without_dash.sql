-- 0635_consent_text_without_dash: f-small. Expand-only; R3 clinical, REVIEW_REQUIRED. The consent text of a branch without the rule of 0271 had a long dash after the
-- stage ("Tahap 1 — Peeling"); 0276 took it out of the other text only. The body is 0248's, that one sign apart. A signed consent keeps its own stored
-- text and its state (consent_state compares treatments, not words). An explanation given in a visit still open when this runs is bound to the old words:
-- the page asks the doctor for it once more (consent_sheet).
CREATE OR REPLACE FUNCTION public.consent_text_of(p_tenant uuid, p_plan uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'PERSETUJUAN TINDAKAN KEDOKTERAN' || E'\n\n' || c.title || E'\n'
    || coalesce(string_agg(
         format(E'\nTahap %s: %s × %s%s\n%s%s',
                t.stage, cv.name, t.qty,
                CASE WHEN t.dose_micro IS NULL THEN '' ELSE format(' (dosis %s %s)', public.consent_dose(t.dose_micro), t.dose_unit) END,
                coalesce(NULLIF(btrim(cv.consent_template), ''),
                         'Saya telah mendapat penjelasan tentang tujuan, cara, manfaat, dan kemungkinan efek samping tindakan ini, serta pilihan lain yang tersedia.'),
                CASE WHEN NULLIF(btrim(cv.contraindications), '') IS NULL THEN '' ELSE E'\nKontraindikasi: ' || btrim(cv.contraindications) END),
         E'\n' ORDER BY t.stage, t.catalog_version_id, t.id), '')
    || E'\n\nRisiko umum: kemerahan, bengkak, nyeri, atau memar sementara; reaksi alergi; infeksi; hasil yang berbeda dari harapan. '
    || 'Saya dapat bertanya dan menarik persetujuan ini sebelum tindakan dimulai.'
    FROM public.care_plans c
    LEFT JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
    LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE c.tenant_id = p_tenant AND c.id = p_plan
   GROUP BY c.id, c.title
$$;
