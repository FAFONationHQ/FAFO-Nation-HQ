-- Candidate commit-check safeguard.
-- Not an absolute physical commit-time guarantee.
-- Deferred constraints can be forced to execute early.

CREATE FUNCTION public.require_administrator_commit_freshness()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $freshness$
BEGIN
    IF NEW."consumedAt" IS NULL
       OR NEW."consumedAt" >= NEW."expiresAt"
       OR clock_timestamp() >= NEW."expiresAt"
    THEN
        RAISE EXCEPTION
            'Authorization expired before deferred commit validation';
    END IF;

    RETURN NULL;
END
$freshness$;

CREATE CONSTRAINT TRIGGER administrator_proof_commit_freshness
AFTER UPDATE OF "consumedAt"
ON public."AdministratorOperationProof"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (
    OLD."consumedAt" IS NULL
    AND NEW."consumedAt" IS NOT NULL
)
EXECUTE FUNCTION public.require_administrator_commit_freshness();

REVOKE ALL ON FUNCTION
public.require_administrator_commit_freshness()
FROM PUBLIC;