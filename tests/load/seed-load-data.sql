-- Load-test data for a LOCAL database only. Never run against staging or production.
-- Clones one existing report N times so list/search queries run against realistic volume
-- (topic NFR: 100,000+ reports).
--
-- Clones use terminal statuses (Closed / Rejected / Duplicate) and breached/overdue flags,
-- so SLA, overdue and auto-close Hangfire jobs ignore them and send no notifications.
-- Clones are owned by citizen@greenlens.dev (or admin@greenlens.com.vn if the demo citizen was not seeded),
-- so /v1/reports/my has volume too. On an empty database a template report LT-0000000 is created first.
--
-- Run:     psql "$DB" -v n=100000 -f tests/load/seed-load-data.sql
-- Cleanup: psql "$DB" -c "DELETE FROM reports WHERE code LIKE 'LT-%';"

\set ON_ERROR_STOP on
\if :{?n}
\else
  \set n 100000
\endif

SELECT set_config('lt.n', :'n', false);

DO $$
DECLARE
    n        int  := current_setting('lt.n')::int;
    citizen  uuid := COALESCE(
                        (SELECT id FROM users WHERE email = 'citizen@greenlens.dev' LIMIT 1),
                        (SELECT id FROM users WHERE email = 'admin@greenlens.com.vn' LIMIT 1));
    tmpl     uuid := (SELECT id FROM reports WHERE deleted_at IS NULL AND NOT is_hidden AND code NOT LIKE 'LT-%'
                      ORDER BY created_at DESC LIMIT 1);
    cols     text;
    vals     text;
BEGIN
    IF EXISTS (SELECT 1 FROM reports WHERE code LIKE 'LT-%') THEN
        RAISE EXCEPTION 'Load-test reports already exist. Run the cleanup command first.';
    END IF;

    -- Empty database (demo seeders skipped): build one template report LT-0000000 to clone.
    IF tmpl IS NULL THEN
        tmpl := gen_random_uuid();
        SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position),
               string_agg(CASE
                   WHEN column_name = 'id'             THEN quote_literal(tmpl) || '::uuid'
                   WHEN column_name = 'code'           THEN '''LT-0000000'''
                   WHEN column_name = 'status'         THEN '''Closed'''
                   WHEN column_name = 'severity'       THEN '''Medium'''
                   WHEN column_name = 'severity_set_by' THEN '''User'''
                   WHEN column_name = 'category_id'    THEN '(SELECT id FROM pollution_categories ORDER BY 1 LIMIT 1)'
                   WHEN column_name = 'reporter_id'    THEN COALESCE(quote_literal(citizen) || '::uuid', 'NULL')
                   WHEN column_name = 'description'    THEN '''Load test: rac thai, khoi bui, nuoc thai ven kenh'''
                   WHEN column_name = 'address'        THEN '''Phuong 1, TP. Ho Chi Minh'''
                   WHEN column_name = 'latitude'       THEN '10.7769'
                   WHEN column_name = 'longitude'      THEN '106.7009'
                   WHEN data_type = 'boolean'          THEN 'false'
                   WHEN data_type IN ('integer', 'bigint', 'smallint', 'numeric', 'double precision', 'real') THEN '0'
                   WHEN data_type LIKE 'timestamp%'    THEN 'now()'
                   ELSE 'NULL'
               END, ', ' ORDER BY ordinal_position)
          INTO cols, vals
          FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'reports' AND is_generated = 'NEVER'
           AND ((is_nullable = 'NO' AND column_default IS NULL)
                OR column_name IN ('id', 'code', 'status', 'reporter_id', 'description', 'address'));

        IF NOT EXISTS (SELECT 1 FROM pollution_categories) THEN
            RAISE EXCEPTION 'No pollution categories. Start the API once so the seeders run.';
        END IF;
        EXECUTE format('INSERT INTO reports (%s) VALUES (%s)', cols, vals);
    END IF;

    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position),
           string_agg(CASE column_name
               WHEN 'id'                   THEN 'gen_random_uuid()'
               WHEN 'code'                 THEN '''LT-'' || lpad(g::text, 7, ''0'')'
               WHEN 'status'               THEN '(ARRAY[''Closed'',''Closed'',''Closed'',''Closed'',''Closed'',''Closed'',''Closed'',''Rejected'',''Rejected'',''Duplicate''])[1 + g % 10]'
               WHEN 'created_at'           THEN 'now() - (g % 2160) * interval ''20 minutes'''
               WHEN 'updated_at'           THEN 'now()'
               WHEN 'closed_at'            THEN 'now()'
               WHEN 'reporter_id'          THEN 'COALESCE($1, t.reporter_id)'
               WHEN 'is_overdue'           THEN 'true'
               WHEN 'sla_verify_breached'  THEN 'true'
               WHEN 'sla_resolve_breached' THEN 'true'
               WHEN 'has_pending_reopen_request' THEN 'false'
               ELSE 't.' || quote_ident(column_name)
           END, ', ' ORDER BY ordinal_position)
      INTO cols, vals
      FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'reports' AND is_generated = 'NEVER';

    EXECUTE format(
        'INSERT INTO reports (%s) SELECT %s FROM reports t CROSS JOIN generate_series(1, %s) g WHERE t.id = $2',
        cols, vals, n)
    USING citizen, tmpl;

    RAISE NOTICE 'Inserted % load-test reports (code LT-*).', n;
END $$;

ANALYZE reports;
SELECT count(*) AS total_reports FROM reports;
