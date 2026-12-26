-- Fake native data for a medium regional network: a FHIR R4 bulk export from
-- the EHR and one flat inventory file kept by the biobank.
-- Set the variable patients first. The exports table says which files to write.

CREATE MACRO rnd(i, salt) AS (hash(i::VARCHAR || salt) % 1000000) / 1000000.0;
CREATE MACRO days(n) AS to_days(n::INT);
CREATE MACRO snomed(c) AS {'coding': [{'system': 'http://snomed.info/sct', 'code': c}]};

CREATE TABLE p AS
  SELECT i, 'rn-' || md5(i::VARCHAR)[:12] AS id,
         CASE WHEN rnd(i, 'r-dx') < 0.03 THEN '254837009' -- breast
              WHEN rnd(i, 'r-dx') < 0.05 THEN '408643008' -- breast, more specific
              WHEN rnd(i, 'r-dx') < 0.07 THEN '254637007'
              WHEN rnd(i, 'r-dx') < 0.09 THEN '363406005'
              ELSE '38341003' END AS code,
         (DATE '2014-01-01' + days(rnd(i, 'r-dxdate') * 4000))::DATE AS dx_date
  FROM range(1, getvariable('patients')::BIGINT + 1) r(i);

CREATE TABLE mets AS
  SELECT i, id, (dx_date + days(120 + rnd(i, 'r-metsdate') * 1800))::DATE AS mets_date
  FROM p WHERE code != '38341003' AND rnd(i, 'r-mets') < 0.22;

CREATE TABLE fhir_patient AS SELECT 'Patient' AS "resourceType", id FROM p;
CREATE TABLE fhir_condition AS
  SELECT 'Condition' AS "resourceType", {'reference': 'Patient/' || id} AS subject, snomed(code) AS code,
         -- 1% of records were entered in error and never removed.
         {'coding': [{'code': CASE WHEN rnd(i, 'r-err') < 0.01 THEN 'entered-in-error' ELSE 'confirmed' END}]} AS "verificationStatus",
         dx_date::VARCHAR AS "onsetDateTime"
  FROM p
  UNION ALL
  SELECT 'Condition', {'reference': 'Patient/' || id},
         snomed(CASE WHEN rnd(i, 'r-msite') < 0.5 THEN '94222008' ELSE '94381002' END),
         {'coding': [{'code': 'confirmed'}]},
         -- FHIR allows a bare year, and 15% of these have only that.
         CASE WHEN rnd(i, 'r-partial') < 0.15 THEN year(mets_date)::VARCHAR ELSE mets_date::VARCHAR END
  FROM mets WHERE mets_date < DATE '2026-12-01';

CREATE TABLE draw AS
  SELECT i, id, d, (dx_date - days(300) + days(rnd(i, 'r-draw' || d) * 2400))::DATE AS drawn
  FROM p, range(1, 4) t(d) WHERE d = 1 OR (d = 2 AND rnd(i, 'r-draws') < 0.2) OR (d = 3 AND rnd(i, 'r-draws') < 0.06);
CREATE TABLE inventory AS
  SELECT 'RN' || lpad(i::VARCHAR, 7, '0') || d || m.n AS barcode, id AS patient_ref, m.material,
         strftime(drawn, '%m/%d/%Y') AS collected,
         CASE WHEN rnd(i, 'r-gone' || d || m.n) < 0.85 THEN 'IN FREEZER' ELSE 'USED' END AS disposition,
         CASE WHEN rnd(i, 'r-optout') < 0.03 THEN 'Y' ELSE 'N' END AS opted_out
  FROM draw, (VALUES (1, 'EDTA-PL'), (2, 'DNA')) m(n, material) WHERE drawn < DATE '2026-12-01';

CREATE TABLE exports AS FROM (VALUES
  ('fhir_patient', 'Patient.ndjson'), ('fhir_condition', 'Condition.ndjson'), ('inventory', 'inventory.csv')
) e(table_name, file_name);
