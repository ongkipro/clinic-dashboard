-- site_hostnames: h-routing. Addresses of the clinics' public sites (DOM-1 to DOM-10, DEC-232, spec/08-DOMAIN-ROUTING.md).
-- One row per name a clinic has or had: 'sub' = the slug under CLINIC_SITE_DOMAIN (always active, made at the first publication and never given
-- to another clinic), 'own' = a domain of the clinic. Rows are never deleted, so the table is its own history. The app reads it only through
-- site_host_resolve (unbound, by name) and site_main_name (bound); the commands for own domains come with h-manage's migration.
-- A clinic already published on a name that is now reserved, or that is no DNS label, would lose its address: rename it by hand first.
DO $$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(slug, ', ') INTO v_bad FROM public.public_sites
   WHERE first_published_at IS NOT NULL
     AND (length(slug) NOT BETWEEN 3 AND 63 OR slug LIKE 'xn--%' OR slug = ANY (ARRAY[
       'www','cname','asal','app','booking','admin','mail','stg','staging','status','ns1','ns2','mx','smtp','imap','pop','ftp','webmail',
       'autodiscover','autoconfig','cdn','static','assets','help','bantuan','support','dukungan','blog','docs','demo','test','m','pay','bayar',
       'webhook','klinik']));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_SLUG_RESERVED: published sites on a name that cannot be a subdomain: %', v_bad;
  END IF;
END $$;--> statement-breakpoint
-- Newest body before this: 0414. New: names of the zone itself and words that look like KlinikMu's own (parity: src/lib/hosts.ts RESERVED_SEGMENTS).
CREATE OR REPLACE FUNCTION public.public_site_reserved_slugs() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY[
    'aftercare','antrean','api','apotek','audit','ekspor','hari-ini','jadwal',
    'jadwal-staf','kampanye','kasir','katalog','keluhan','kepatuhan','keuangan',
    'komisi','laporan','layanan','lead','logbook','masuk','otomasi','pasien',
    'pasienku','pembelian','pemeriksaan','pendampingan','pengaturan','pengguna-akses',
    'permintaan','persetujuan','persetujuan-tindakan','pesan','piutang','privasi',
    'ringkasan','ruang','satusehat','saya','simulasi','situs','staf','stok',
    'templat','vendor','verifikasi','terkunci','aktifkan-2fa','dev','undangan','layar-antrean',
    'media','klinikmu','ajukan-demo','pelimpahan','salinan-rekam-medis',
    'login','signin','sign-in','lupa-password','lupa-kata-sandi','forgot-password','reset-password',
    'daftar','register','signup','sign-up',
    'www','cname','asal','app','booking','admin','mail','stg','staging','status','ns1','ns2','mx','smtp','imap','pop','ftp','webmail',
    'autodiscover','autoconfig','cdn','static','assets','help','bantuan','support','dukungan','blog','docs','demo','test','m','pay','bayar',
    'webhook','klinik'
  ]::text[];
$$;--> statement-breakpoint

-- Newest body before this: 0136. New: a new or changed slug must be a DNS label of 3 to 63 characters, because it becomes the subdomain.
CREATE OR REPLACE FUNCTION public.public_sites_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ERR_IMMUTABLE: public_sites rows are never deleted' USING ERRCODE = '55000';
  END IF;
  IF NEW.slug = ANY (public.public_site_reserved_slugs()) THEN
    RAISE EXCEPTION 'ERR_SLUG_RESERVED: reserved slug' USING ERRCODE = '22023';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.slug IS DISTINCT FROM OLD.slug) AND (length(NEW.slug) NOT BETWEEN 3 AND 63 OR NEW.slug LIKE 'xn--%') THEN
    RAISE EXCEPTION 'ERR_SLUG_INVALID: slug must be a name of 3 to 63 characters' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.first_published_at IS NOT NULL AND NEW.slug IS DISTINCT FROM OLD.slug THEN
      RAISE EXCEPTION 'ERR_SLUG_IMMUTABLE: slug is immutable after first publish' USING ERRCODE = '55000';
    END IF;
    IF OLD.first_published_at IS NOT NULL AND NEW.first_published_at IS DISTINCT FROM OLD.first_published_at THEN
      RAISE EXCEPTION 'ERR_IMMUTABLE: first_published_at is immutable' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- A name a clinic may bring (also asked by site_domain_add before the insert): lower-case ASCII host of 4 to 64 characters (a certificate's common name
-- ends at 64), two labels or more, no IP address, nothing of KlinikMu, no bare public suffix (a courtesy: nobody can place the TXT record there).
CREATE FUNCTION public.site_own_name_ok(p_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(length(p_name) BETWEEN 4 AND 64
    AND p_name ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$'
    AND NOT ('klinikmu' = ANY (string_to_array(p_name, '.')))
    AND p_name <> ALL (ARRAY['co.id','or.id','web.id','my.id','biz.id','ac.id','sch.id','go.id','mil.id','net.id','desa.id','ponpes.id']), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_own_name_ok(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_own_name_ok(text) TO clinic_app;--> statement-breakpoint

CREATE TABLE public.site_hostnames (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  kind text NOT NULL,
  name text NOT NULL,
  domain text,
  state text NOT NULL,
  reason text,
  is_main boolean DEFAULT false NOT NULL,
  wanted_main boolean DEFAULT false NOT NULL,
  proof text,
  proof_seen_at timestamptz,
  provider_id text,
  provider_status text,
  provider_ssl_status text,
  provider_deleted_at timestamptz,
  turnstile_slot integer,
  turnstile_ok_at timestamptz,
  probe_ok_at timestamptz,
  probe_good integer DEFAULT 0 NOT NULL,
  probe_bad integer DEFAULT 0 NOT NULL,
  activated_at timestamptz,
  state_since timestamptz DEFAULT now() NOT NULL,
  deadline_at timestamptz,
  next_check_at timestamptz,
  created_by uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  removed_by uuid,
  removed_at timestamptz,
  CONSTRAINT site_hostnames_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT site_hostnames_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT site_hostnames_removed_by_fk FOREIGN KEY (tenant_id, removed_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT site_hostnames_kind_check CHECK (kind IN ('sub','own')),
  CONSTRAINT site_hostnames_state_check CHECK (state IN ('waiting','checking','active','failed','removed')),
  CONSTRAINT site_hostnames_sub_check CHECK (kind <> 'sub' OR (state = 'active' AND name ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$' AND name NOT LIKE 'xn--%'
    AND domain IS NULL AND proof IS NULL AND NOT is_main AND NOT wanted_main)),
  CONSTRAINT site_hostnames_own_check CHECK (kind <> 'own' OR (public.site_own_name_ok(name) AND domain IS NOT NULL AND public.site_own_name_ok(domain)
    AND (name = domain OR name LIKE '%.' || domain) AND proof ~ '^[A-Za-z0-9_-]{32,64}$')),
  CONSTRAINT site_hostnames_proven_check CHECK (kind <> 'own' OR state IN ('waiting','removed') OR proof_seen_at IS NOT NULL),
  CONSTRAINT site_hostnames_reason_check CHECK ((reason IS NULL AND state <> 'failed')
    OR reason IN ('txt_missing','cname_wrong','caa','dns_error','blocked','probe_failed','name_taken','timeout','certificate','turnstile','stopped','clinic_closed')),
  CONSTRAINT site_hostnames_main_check CHECK (NOT is_main OR (kind = 'own' AND state = 'active')),
  CONSTRAINT site_hostnames_active_check CHECK (kind <> 'own' OR state <> 'active' OR (activated_at IS NOT NULL AND probe_ok_at IS NOT NULL)),
  CONSTRAINT site_hostnames_removed_check CHECK ((state = 'removed') = (removed_at IS NOT NULL)),
  CONSTRAINT site_hostnames_slot_check CHECK (turnstile_slot IS NULL OR turnstile_slot BETWEEN 1 AND 20),
  CONSTRAINT site_hostnames_probe_check CHECK (probe_good >= 0 AND probe_bad >= 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX site_hostnames_sub_name_uidx ON public.site_hostnames (name) WHERE kind = 'sub';--> statement-breakpoint
CREATE UNIQUE INDEX site_hostnames_sub_tenant_uidx ON public.site_hostnames (tenant_id) WHERE kind = 'sub';--> statement-breakpoint
-- A name is held only from its proof on (DOM-4): two clinics may wait for one name, the TXT value decides.
CREATE UNIQUE INDEX site_hostnames_own_name_uidx ON public.site_hostnames (name) WHERE kind = 'own' AND proof_seen_at IS NOT NULL AND state <> 'removed';--> statement-breakpoint
CREATE UNIQUE INDEX site_hostnames_own_tenant_uidx ON public.site_hostnames (tenant_id, name) WHERE kind = 'own' AND state <> 'removed';--> statement-breakpoint
CREATE UNIQUE INDEX site_hostnames_main_uidx ON public.site_hostnames (tenant_id) WHERE is_main;--> statement-breakpoint
CREATE INDEX site_hostnames_due_idx ON public.site_hostnames (next_check_at) WHERE next_check_at IS NOT NULL;--> statement-breakpoint
ALTER TABLE public.site_hostnames ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.site_hostnames FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.site_hostnames', 'tenant-shared', 'public-site', '{owner,admin_pusat,marketing}', 'public_sites_first_name (trigger); site_domain_*, vendor_console_domain_* (src/modules/public-site)', 'none (tenant-wide)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.site_hostnames', 'never');--> statement-breakpoint

CREATE FUNCTION public.site_hostnames_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ERR_IMMUTABLE: site_hostnames rows are never deleted' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.kind = 'sub' AND NEW.name = ANY (public.public_site_reserved_slugs()) THEN
      RAISE EXCEPTION 'ERR_SLUG_RESERVED: reserved slug' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.kind, NEW.name, NEW.domain, NEW.proof, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.kind, OLD.name, OLD.domain, OLD.proof, OLD.created_by, OLD.created_at)
     OR (OLD.proof_seen_at IS NOT NULL AND NEW.proof_seen_at IS DISTINCT FROM OLD.proof_seen_at)
     OR (OLD.state = 'removed' AND (NEW.state, NEW.removed_at, NEW.removed_by) IS DISTINCT FROM (OLD.state, OLD.removed_at, OLD.removed_by)) THEN
    RAISE EXCEPTION 'ERR_IMMUTABLE: a name keeps its clinic, its proof and its end; add it again instead' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_hostnames_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER site_hostnames_guard BEFORE INSERT OR UPDATE OR DELETE ON public.site_hostnames FOR EACH ROW EXECUTE FUNCTION public.site_hostnames_guard();--> statement-breakpoint
ALTER TABLE public.site_hostnames ENABLE ALWAYS TRIGGER site_hostnames_guard;--> statement-breakpoint
CREATE TRIGGER site_hostnames_no_truncate BEFORE TRUNCATE ON public.site_hostnames FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.site_hostnames ENABLE ALWAYS TRIGGER site_hostnames_no_truncate;--> statement-breakpoint

INSERT INTO public.site_hostnames (tenant_id, kind, name, state, activated_at, created_by, created_at)
SELECT s.tenant_id, 'sub', s.slug, 'active', s.first_published_at, s.updated_by, s.first_published_at
  FROM public.public_sites s WHERE s.first_published_at IS NOT NULL;--> statement-breakpoint

-- The subdomain comes with the first publication and stays (the slug is fixed from then on, DEC-128).
CREATE FUNCTION public.public_sites_first_name() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.site_hostnames (tenant_id, kind, name, state, activated_at, created_by)
  VALUES (NEW.tenant_id, 'sub', NEW.slug, 'active', NEW.first_published_at, NEW.updated_by);
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_sites_first_name() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER public_sites_first_name_insert AFTER INSERT ON public.public_sites FOR EACH ROW
  WHEN (NEW.first_published_at IS NOT NULL) EXECUTE FUNCTION public.public_sites_first_name();--> statement-breakpoint
CREATE TRIGGER public_sites_first_name_update AFTER UPDATE ON public.public_sites FOR EACH ROW
  WHEN (OLD.first_published_at IS NULL AND NEW.first_published_at IS NOT NULL) EXECUTE FUNCTION public.public_sites_first_name();--> statement-breakpoint

-- Who answers on this name (DOM-1, DOM-2)? Unbound, by name only. 'serves' and 'broken' need a site that public_site_by_slug would show (published, clinic
-- live, legal approval current, one branch shown). No tenant id and no reason leave here; 'row' is only the key of the probe answer.
CREATE FUNCTION public.site_host_resolve(p_kind text, p_name text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((
    SELECT jsonb_build_object('state', 'found', 'row', h.id, 'kind', h.kind, 'hostState', h.state, 'slug', s.slug,
             'serves', h.state = 'active' AND live.ok,
             'broken', h.kind = 'own' AND h.state = 'failed' AND h.activated_at IS NOT NULL AND live.ok,
             'main', jsonb_build_object('kind', coalesce(m.kind, 'sub'), 'name', coalesce(m.name, s.slug)),
             'slot', coalesce(h.turnstile_slot, 1))
      FROM public.site_hostnames h
      JOIN public.public_sites s ON s.tenant_id = h.tenant_id
      LEFT JOIN public.site_hostnames m ON m.tenant_id = h.tenant_id AND m.is_main
      CROSS JOIN LATERAL (SELECT EXISTS (
        SELECT 1 FROM public.tenants_registry tr
          JOIN public.public_site_versions v ON v.tenant_id = s.tenant_id AND v.version = s.published_version
         WHERE tr.id = s.tenant_id AND tr.lifecycle_state = 'live' AND s.state = 'published'
           AND v.counsel_approval_id = public._public_site_counsel_approval(s.tenant_id)
           AND EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.publish_from <= clock_timestamp()
                         AND (b.publish_until IS NULL OR b.publish_until > clock_timestamp()))) AS ok) live
     WHERE h.kind = p_kind AND h.name = p_name AND h.state <> 'removed' AND (h.kind = 'sub' OR h.proof_seen_at IS NOT NULL)
  ), jsonb_build_object('state', 'not_found'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_host_resolve(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_host_resolve(text, text) TO clinic_app;--> statement-breakpoint

-- The main name of the bound clinic for links in messages, QR codes and prints (DOM-9); NULL before the first publication.
CREATE FUNCTION public.site_main_name() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('kind', h.kind, 'name', h.name) FROM public.site_hostnames h
   WHERE h.tenant_id = public.app_tenant_id() AND (h.is_main OR h.kind = 'sub') ORDER BY h.is_main DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_main_name() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_main_name() TO clinic_app;
