-- Fake native data for a large academic system: a clinical warehouse and a
-- separate specimen system that write the same MRN differently.
-- Set the variable patients first. The exports table says which files to write.
-- Hash-based, so the same size always gives the same data.

CREATE MACRO rnd(i, salt) AS (hash(i::VARCHAR || salt) % 1000000) / 1000000.0;
CREATE MACRO days(n) AS to_days(n::INT);

CREATE TABLE p AS
  SELECT i,
         CASE WHEN rnd(i, 'dx') < 0.12 THEN 'C50.' || (rnd(i, 'sub') * 9)::INT || '11'
              WHEN rnd(i, 'dx') < 0.18 THEN 'C34.90'
              WHEN rnd(i, 'dx') < 0.24 THEN 'C18.9'
              ELSE 'I10' END AS icd,
         (DATE '2012-01-01' + days(rnd(i, 'dxdate') * 4700))::DATE AS dx_date
  FROM range(1, getvariable('patients')::BIGINT + 1) r(i);

CREATE TABLE mets AS
  SELECT i, (dx_date + days(CASE WHEN rnd(i, 'mets') < 0.05 THEN 0 ELSE 120 + rnd(i, 'metsdate') * 2000 END))::DATE AS mets_date
  FROM p WHERE icd LIKE 'C%' AND rnd(i, 'mets') < 0.25;

-- Clinical warehouse: MRNs are plain numbers, diagnoses are ICD-10-CM.
CREATE TABLE warehouse_person AS SELECT 500000 + i AS person_id, i AS mrn FROM p;
CREATE TABLE warehouse_condition AS
  SELECT 500000 + i AS person_id, icd AS icd10cm, dx_date AS start_date FROM p
  UNION ALL
  SELECT 500000 + i, CASE WHEN rnd(i, 'msite') < 0.5 THEN 'C78.7' ELSE 'C79.51' END, mets_date
  FROM mets WHERE mets_date < DATE '2026-12-01'
  UNION ALL -- lymph node spread, which is not distant metastasis
  SELECT 500000 + i, 'C77.3', (dx_date + days(10))::DATE FROM p WHERE icd LIKE 'C%' AND rnd(i, 'node') < 0.3;

-- Specimen system: MRNs are padded text, and 1% were mistyped.
CREATE TABLE lims_participant AS
  SELECT 'BB' || i AS participant,
         'MRN-' || lpad((CASE WHEN rnd(i, 'typo') < 0.01 THEN i + 90000000 ELSE i END)::VARCHAR, 8, '0') AS mrn,
         CASE WHEN rnd(i, 'consent') < 0.04 THEN 'Withdrawn' ELSE 'Active' END AS consent
  FROM p;
CREATE TABLE draw AS
  SELECT i, d, (dx_date - days(200) + days(rnd(i, 'draw' || d) * 2400))::DATE AS drawn
  FROM p, range(1, 7) t(d) WHERE d <= 1 + (rnd(i, 'draws') * 5)::INT;
CREATE TABLE lims_specimen AS
  SELECT 'BB' || i || '-' || d AS label, 'BB' || i AS participant, NULL AS parent_label,
         'Whole Blood' AS specimen_class, drawn AS collected_on, 'Processed' AS storage_status
  FROM draw WHERE drawn < DATE '2026-12-01'
  UNION ALL
  SELECT 'BB' || i || '-' || d || '-' || a, 'BB' || i, 'BB' || i || '-' || d,
         CASE WHEN a <= 3 THEN 'Plasma (EDTA)' ELSE 'Serum' END, drawn,
         CASE WHEN rnd(i, 'status' || d || '-' || a) < 0.75 THEN 'Stored'
              WHEN rnd(i, 'status' || d || '-' || a) < 0.9 THEN 'Distributed' ELSE 'Depleted' END
  FROM draw, range(1, 7) t(a) WHERE drawn < DATE '2026-12-01';

CREATE TABLE exports AS FROM (VALUES
  ('warehouse_person', 'warehouse_person.parquet'), ('warehouse_condition', 'warehouse_condition.parquet'),
  ('lims_participant', 'lims_participant.parquet'), ('lims_specimen', 'lims_specimen.parquet')
) e(table_name, file_name);
