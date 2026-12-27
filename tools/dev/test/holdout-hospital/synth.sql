-- Fake exports from a veterans' hospital. Does not start from tools/dev/patients.sql, so that it
-- shares none of its habits: most people here have several diseases, all under the hospital's own
-- codes, and come back once a year for up to twelve years.
CREATE MACRO rnd(i, salt) AS (hash(i::VARCHAR || salt) % 1000000) / 1000000.0;
-- VistA dates: years since 1700, then month and day. 1 March 2015 is 3150301.
CREATE MACRO fm(d) AS (year(d) - 1700) * 10000 + month(d) * 100 + day(d);
CREATE MACRO today() AS DATE '2026-12-01';

CREATE TABLE p AS
  SELECT i, i % 12 = 0 AS is_volunteer, rnd(i, 'sex') < 0.9 AS is_male,
         (DATE '1922-01-01' + (rnd(i, 'dob') * 24000)::INT) AS dob, (DATE '2002-01-01' + (rnd(i, 'entry') * 7500)::INT) AS entry
  FROM range(1, 6001) t(i);
-- One in fifty was registered twice, and has clinical rows under both numbers.
CREATE TABLE registration AS
  SELECT 'E' || i AS enterprise_id, i * 10 AS ien, i FROM p
  UNION ALL SELECT 'E' || i, i * 10 + 1, i FROM p WHERE i % 50 = 1;
CREATE TABLE veteran AS
  SELECT ien, enterprise_id, CASE WHEN rnd(i, 'nosex') < 0.02 THEN '' WHEN is_male THEN 'M' ELSE 'F' END AS sex, fm(dob) AS dob FROM registration JOIN p USING (i);

-- share: of everyone who isn't a healthy volunteer, each on its own. repeats: how often it is written down again.
CREATE TABLE habit AS FROM (VALUES
  ('DX', 'DIABETES NOS', 0.35, 4), ('DX', 'HTN', 0.60, 4), ('DX', 'CHF', 0.15, 3), ('DX', 'CKD', 0.20, 3), ('DX', 'COPD', 0.22, 2),
  ('DX', 'CANCER NOS', 0.18, 2), ('DX', 'PARKINSONS', 0.05, 2), ('DX', 'ALZHEIMERS', 0.06, 2), ('DX', 'RHEUM ARTH', 0.04, 2), ('DX', 'PTSD', 0.25, 3),
  ('RX', 'METFORMIN HCL', 0.25, 5), ('RX', 'ATORVASTATIN CA', 0.45, 5), ('RX', 'CARBIDOPA/LEVODOPA', 0.05, 5), ('RX', 'INSULIN', 0.12, 5),
  ('PX', 'RENAL TRANSPLANT', 0.02, 1)
) h(kind, local_code, share, repeats);
CREATE TABLE clinical AS
  SELECT i * 10 + CASE WHEN i % 50 = 1 AND n % 2 = 1 THEN 1 ELSE 0 END AS ien, kind, local_code, NULL::VARCHAR AS result, NULL::VARCHAR AS units,
         fm((entry + (rnd(i, local_code || n) * 5000)::INT)::DATE) AS on_date
  FROM p, habit, range(0, 5) t(n)
  WHERE NOT is_volunteer AND rnd(i, 'has' || local_code) < share AND n < repeats AND entry + (rnd(i, local_code || n) * 5000)::INT < today()
  UNION ALL -- labs in this hospital's units: A1c as a fraction, LDL in mmol/L
  SELECT i * 10, 'LAB', test, round(low + rnd(i, test || n) * (high - low), digits)::VARCHAR, units, fm((entry + (n * 300)::INT)::DATE)
  FROM p, (VALUES ('A1C', 0.045, 0.12, 3, 'fraction'), ('LDL-C', 1.0, 5.5, 2, 'mmol/L'), ('GFR-E', 8, 110, 0, 'mL/min')) l(test, low, high, digits, units), range(0, 6) t(n)
  WHERE rnd(i, 'tests' || test) < 0.5 AND entry + (n * 300)::INT < today()
  UNION ALL -- a result that was never a number
  SELECT i * 10, 'LAB', 'A1C', 'HEMOLYZED', NULL, fm(entry) FROM p WHERE i % 40 = 3
  UNION ALL
  SELECT i * 10, 'HF', 'HEALTHY VOLUNTEER', NULL, NULL, fm(entry) FROM p WHERE is_volunteer;

CREATE TABLE visit AS
  SELECT i, n, (entry + (n * 365 - 100 + rnd(i, 'visit' || n) * 60)::INT)::DATE AS drawn, is_volunteer
  FROM p, range(0, 12) t(n) WHERE n <= rnd(i, 'visits') * 12 AND drawn < today();
CREATE TABLE vial AS
  -- A mother tube of blood. Most are partly split, and what is left goes back in the freezer.
  SELECT 'M' || i || '.' || n AS vial_no, NULL AS split_from, i * 10 AS ien, 'WB' AS contents, fm(drawn) AS drawn,
         round(0.5 + rnd(i, 'left' || n) * 5, 2) AS ml, 0 AS thaws, CASE WHEN rnd(i, 'wb' || n) < 0.6 THEN 1 ELSE 0 END AS in_stock
  FROM visit
  UNION ALL -- many very small vials
  SELECT 'A' || i || '.' || n || '.' || a, 'M' || i || '.' || n, i * 10, CASE WHEN a <= 4 THEN 'PL' WHEN a = 5 THEN 'BC' ELSE 'SE' END, fm(drawn), 0.25,
         CASE WHEN rnd(i, 'nothaw' || n || a) < 0.7 THEN (rnd(i, 'thaw' || n || a) * 5)::INT END, CASE WHEN rnd(i, 'in' || n || a) < 0.55 THEN 1 ELSE 0 END
  FROM visit, range(1, 7) t(a) WHERE rnd(i, 'split' || n) < 0.7 AND rnd(i, 'made' || n || a) < 0.8
  UNION ALL -- collected on their own, and from healthy volunteers too
  SELECT 'X' || i || '.' || n || '.' || contents, NULL, i * 10, contents, fm(drawn), 5, 0, 1
  FROM visit, (VALUES ('UR', 0.3), ('ST', 0.2), ('CSF', 0.15), ('UNLABELLED', 0.05)) x(contents, share) WHERE rnd(i, contents || n) < share;
-- Pieces of tissue from operations. Labels are this hospital's own, and now and then nobody wrote one down.
INSERT INTO vial
  SELECT 'T' || i || '.' || n || '.' || side, NULL, i * 10, 'TIS', fm(drawn), NULL, NULL, 1
  FROM visit, (VALUES ('T', 0.12), ('NL ADJ', 0.08), ('DZ', 0.1), ('?', 0.02)) x(side, share) WHERE NOT is_volunteer AND rnd(i, 'tissue' || side || n) < share;
CREATE TABLE label AS
  SELECT vial_no,
         -- By the color of the cap. Vials split off a mother tube keep its label.
         CASE WHEN contents IN ('WB', 'PL', 'BC', 'SE') AND rnd(ien, 'cap' || drawn) < 0.9 THEN
           CASE WHEN contents = 'SE' THEN 'RED' WHEN rnd(ien, 'color' || drawn) < 0.6 THEN 'LAV' WHEN rnd(ien, 'color' || drawn) < 0.85 THEN 'GRN' ELSE 'BLU' END END AS cap,
         CASE WHEN contents = 'TIS' THEN CASE WHEN rnd(vial_no, 'block') < 0.6 THEN 'BLOCK' ELSE 'LN2' END
              WHEN contents = 'WB' AND rnd(vial_no, 'card') < 0.2 THEN 'CARD' WHEN rnd(vial_no, 'kept') < 0.95 THEN 'MINUS 80' END AS stored,
         CASE WHEN contents = 'TIS' THEN nullif(split_part(vial_no, '.', 3), '?') END AS piece
  FROM vial;
-- Permission is a form per person. The latest one counts, and what it allows is spelled out in letters:
-- U universities, C companies, D DNA work, M machine learning. Some people allow companies only.
CREATE TABLE permission AS
  SELECT 'E' || i AS enterprise_id, CASE WHEN rnd(i, 'form') < 0.3 THEN 'UCDM' WHEN rnd(i, 'form') < 0.6 THEN 'U' WHEN rnd(i, 'form') < 0.8 THEN 'UCM' ELSE 'C' END AS answer,
         fm(entry) AS signed FROM p
  UNION ALL SELECT 'E' || i, 'NONE', fm(entry + 700) FROM p WHERE rnd(i, 'withdrew') < 0.07;

CREATE TABLE exports AS FROM (VALUES ('veteran', 'veteran.csv'), ('clinical', 'clinical.parquet'), ('vial', 'vial.csv'), ('label', 'label.csv'), ('permission', 'permission.csv')) e(table_name, file_name);
