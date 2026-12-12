BEGIN;

ALTER FUNCTION public.allocate_community_membership_number()
SECURITY DEFINER;

ALTER FUNCTION public.allocate_community_membership_number()
SET search_path = pg_catalog, public, pg_temp;

REVOKE EXECUTE ON FUNCTION
public.allocate_community_membership_number() FROM PUBLIC;

COMMIT;
