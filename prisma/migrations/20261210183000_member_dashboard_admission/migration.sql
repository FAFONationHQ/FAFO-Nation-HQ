BEGIN;

ALTER TABLE public."FounderRegistrationAdmission"
    DROP CONSTRAINT "FounderRegistrationAdmission_scope_check",
    DROP CONSTRAINT "FounderRegistrationAdmission_count_check";

ALTER TABLE public."FounderRegistrationAdmission"
    ADD CONSTRAINT "FounderRegistrationAdmission_scope_check"
        CHECK ("scope" IN ('FOUNDER_ONLY', 'FOUNDER_DASHBOARD')),
    ADD CONSTRAINT "FounderRegistrationAdmission_count_check"
        CHECK (
            ("scope" = 'FOUNDER_ONLY'
                AND "consumed" BETWEEN 0 AND 10)
            OR
            ("scope" = 'FOUNDER_DASHBOARD'
                AND "consumed" BETWEEN 0 AND 60)
        );

INSERT INTO public."FounderRegistrationAdmission"
    ("scope", "windowStartedAt", "consumed")
VALUES ('FOUNDER_DASHBOARD', pg_catalog.clock_timestamp(), 0);

CREATE FUNCTION public.consume_internal_member_admission(
    requested_scope TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog
SET lock_timeout = '2s'
AS $admission$
DECLARE
    current_window TIMESTAMPTZ;
    current_count INTEGER;
    observed_at TIMESTAMPTZ;
    maximum_count INTEGER;
BEGIN
    CASE requested_scope
        WHEN 'FOUNDER_ONLY' THEN maximum_count := 10;
        WHEN 'FOUNDER_DASHBOARD' THEN maximum_count := 60;
        ELSE RETURN 'UNAVAILABLE';
    END CASE;

    SELECT "windowStartedAt", "consumed"
      INTO current_window, current_count
      FROM public."FounderRegistrationAdmission"
     WHERE "scope" = requested_scope
       FOR UPDATE;

    IF NOT FOUND THEN
        RETURN 'UNAVAILABLE';
    END IF;

    observed_at := pg_catalog.clock_timestamp();

    IF observed_at < current_window THEN
        RETURN 'UNAVAILABLE';
    END IF;

    IF observed_at >= current_window + INTERVAL '60 seconds' THEN
        UPDATE public."FounderRegistrationAdmission"
           SET "windowStartedAt" = observed_at,
               "consumed" = 1
         WHERE "scope" = requested_scope;
        RETURN 'ALLOW';
    END IF;

    IF current_count >= maximum_count THEN
        RETURN 'LIMIT';
    END IF;

    UPDATE public."FounderRegistrationAdmission"
       SET "consumed" = current_count + 1
     WHERE "scope" = requested_scope;

    RETURN 'ALLOW';
END;
$admission$;

REVOKE ALL ON FUNCTION
    public.consume_internal_member_admission(TEXT)
FROM PUBLIC;

CREATE OR REPLACE FUNCTION
    public.consume_founder_registration_admission()
RETURNS TEXT
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
SET lock_timeout = '2s'
AS $registration$
    SELECT public.consume_internal_member_admission('FOUNDER_ONLY'::TEXT);
$registration$;

CREATE FUNCTION public.consume_member_dashboard_admission()
RETURNS TEXT
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
SET lock_timeout = '2s'
AS $dashboard$
    SELECT public.consume_internal_member_admission('FOUNDER_DASHBOARD'::TEXT);
$dashboard$;

REVOKE ALL ON FUNCTION
    public.consume_founder_registration_admission()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.consume_member_dashboard_admission()
FROM PUBLIC;

REVOKE ALL ON TABLE
    public."FounderRegistrationAdmission"
FROM PUBLIC;

COMMIT;