-- Shared founder-only admission boundary.
-- Proposed policy: ten attempts per sixty-second window.
-- No user identifiers or credential material are persisted.
-- Runtime privileges must be granted separately after review.

CREATE TABLE public."FounderRegistrationAdmission" (
    "scope" TEXT NOT NULL,
    "windowStartedAt" TIMESTAMPTZ(3) NOT NULL,
    "consumed" INTEGER NOT NULL,

    CONSTRAINT "FounderRegistrationAdmission_pkey"
        PRIMARY KEY ("scope"),

    CONSTRAINT "FounderRegistrationAdmission_scope_check"
        CHECK ("scope" = 'FOUNDER_ONLY'),

    CONSTRAINT "FounderRegistrationAdmission_count_check"
        CHECK ("consumed" BETWEEN 0 AND 10)
);

INSERT INTO public."FounderRegistrationAdmission" (
    "scope",
    "windowStartedAt",
    "consumed"
)
VALUES (
    'FOUNDER_ONLY',
    pg_catalog.clock_timestamp(),
    0
);

CREATE FUNCTION public.consume_founder_registration_admission()
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
SET lock_timeout = '2s'
AS $admission$
DECLARE
    current_window TIMESTAMPTZ;
    current_count INTEGER;
    observed_at TIMESTAMPTZ;
BEGIN
    SELECT "windowStartedAt", "consumed"
      INTO current_window, current_count
      FROM public."FounderRegistrationAdmission"
     WHERE "scope" = 'FOUNDER_ONLY'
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
         WHERE "scope" = 'FOUNDER_ONLY';

        RETURN 'ALLOW';
    END IF;

    IF current_count >= 10 THEN
        RETURN 'LIMIT';
    END IF;

    UPDATE public."FounderRegistrationAdmission"
       SET "consumed" = current_count + 1
     WHERE "scope" = 'FOUNDER_ONLY';

    RETURN 'ALLOW';
END;
$admission$;

REVOKE ALL
ON TABLE public."FounderRegistrationAdmission"
FROM PUBLIC;

REVOKE ALL
ON FUNCTION public.consume_founder_registration_admission()
FROM PUBLIC;

-- The application role must not own this table/function,
-- mutate the counter directly or receive broad privileges.
-- Explicit EXECUTE permission is an activation prerequisite.