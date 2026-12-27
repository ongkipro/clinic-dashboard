-- 0653: the answers of Meta itself may be stored in production (DEC-374). The app tells the database which port it asked (app.waba_port, set with app.deploy_env in the
-- same transaction): 'live' only when WHATSAPP_* is complete. The mock stays refused in production, and a caller that says nothing is refused as before. The name
-- stays, because seven writers ask it: may what this port answered be stored here?
CREATE OR REPLACE FUNCTION public.waba_mock_allowed() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.payment_deploy_env() <> 'production' OR coalesce(current_setting('app.waba_port', true), '') = 'live'
$$;
