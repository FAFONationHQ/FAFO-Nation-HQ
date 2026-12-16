-- Restricted runtime diagnostic defaults.
-- Laboratory role names; deployment commissioning required.
-- No global logging configuration changes.
-- User-settable GUCs require application-side verification.
-- Database operators remain a trusted infrastructure boundary.
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_statement = 'none';
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_parameter_max_length = '0';
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_parameter_max_length_on_error = '0';
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_min_duration_statement = '-1';
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_min_duration_sample = '-1';
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_transaction_sample_rate = '0';
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_duration = 'off';
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_error_verbosity = 'terse';
ALTER ROLE nrdc_d23_issuer IN DATABASE __DATABASE__ SET log_min_error_statement = 'panic';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_statement = 'none';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_parameter_max_length = '0';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_parameter_max_length_on_error = '0';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_min_duration_statement = '-1';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_min_duration_sample = '-1';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_transaction_sample_rate = '0';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_duration = 'off';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_error_verbosity = 'terse';
ALTER ROLE nrdc_d23_administrator IN DATABASE __DATABASE__ SET log_min_error_statement = 'panic';
