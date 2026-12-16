ALTER FUNCTION public.observe_administrator_execution_proof(
    text,text,text,text
)
OWNER TO nrdc_d29_permission_executor;

ALTER FUNCTION public.observe_administrator_execution_proof(
    text,text,text,text
)
SECURITY DEFINER;

REVOKE ALL ON FUNCTION
public.observe_administrator_execution_proof(
    text,text,text,text
)
FROM PUBLIC,
     nrdc_d23_issuer,
     nrdc_d23_founder,
     nrdc_d23_executor;

GRANT EXECUTE ON FUNCTION
public.observe_administrator_execution_proof(
    text,text,text,text
)
TO nrdc_d23_administrator;