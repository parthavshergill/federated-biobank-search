-- Made-up patients that every site's synth.sql starts from. Each synth.sql only
-- writes them the way that hospital's own systems would. To cover another disease,
-- add rows here and give it a weight in a site's synth.json.
--
-- data.ts first sets the variable patients and fills the table mix (diagnosis, weight).
-- Hash-based, so the same settings always give the same data.

CREATE MACRO rnd(i, salt) AS (hash(i::VARCHAR || salt) % 1000000) / 1000000.0;
CREATE MACRO days(n) AS to_days(n::INT);
CREATE MACRO today() AS DATE '2026-12-01';

-- female: share of patients. ages: at diagnosis.
CREATE TABLE disease AS FROM (VALUES
  ('breast-cancer',          '254837009', 'C50.911', 0.99, 35, 85),
  ('ductal-breast-cancer',   '408643008', 'C50.911', 0.99, 35, 85),
  ('lung-cancer',            '254637007', 'C34.90',  0.48, 45, 88),
  ('colon-cancer',           '363406005', 'C18.9',   0.48, 45, 88),
  ('prostate-cancer',        '399068003', 'C61',     0.00, 50, 90),
  ('type-1-diabetes',        '46635009',  'E10.9',   0.48,  4, 35),
  ('type-2-diabetes',        '44054006',  'E11.9',   0.48, 30, 85),
  ('hypertension',           '38341003',  'I10',     0.50, 30, 92),
  ('heart-failure',          '84114007',  'I50.9',   0.47, 50, 95),
  ('chronic-kidney-disease', '709044004', 'N18.30',  0.52, 35, 90),
  ('alzheimers-disease',     '26929004',  'G30.9',   0.63, 60, 98),
  ('parkinsons-disease',     '49049000',  'G20.A1',  0.40, 50, 92),
  ('multiple-sclerosis',     '24700007',  'G35',     0.74, 18, 60),
  ('rheumatoid-arthritis',   '69896004',  'M06.9',   0.74, 25, 85),
  ('lupus',                  '55464009',  'M32.9',   0.90, 15, 65),
  ('crohns-disease',         '34000006',  'K50.90',  0.52, 12, 70),
  ('ulcerative-colitis',     '64766004',  'K51.90',  0.48, 15, 75),
  ('asthma',                 '195967001', 'J45.909', 0.55,  5, 80),
  ('copd',                   '13645005',  'J44.9',   0.50, 45, 90),
  ('covid-19',               '840539006', 'U07.1',   0.52, 18, 92),
  ('healthy-donor',          NULL,        NULL,      0.55, 18, 75)
) d(diagnosis, snomed, icd10cm, female, age_from, age_to);

-- share: how many of the patients get it.
CREATE TABLE disease_drug AS FROM (VALUES
  ('breast-cancer', 'trastuzumab', '224905', 0.18), ('ductal-breast-cancer', 'trastuzumab', '224905', 0.18),
  ('lung-cancer', 'pembrolizumab', '1547545', 0.35),
  ('type-2-diabetes', 'metformin', '6809', 0.65), ('type-2-diabetes', 'semaglutide', '1991302', 0.20),
  ('hypertension', 'atorvastatin', '83367', 0.35), ('heart-failure', 'atorvastatin', '83367', 0.55),
  ('alzheimers-disease', 'donepezil', '135447', 0.50), ('parkinsons-disease', 'levodopa', '6375', 0.70),
  ('rheumatoid-arthritis', 'methotrexate', '6851', 0.60), ('rheumatoid-arthritis', 'adalimumab', '327361', 0.25),
  ('crohns-disease', 'adalimumab', '327361', 0.40), ('ulcerative-colitis', 'adalimumab', '327361', 0.25)
) d(diagnosis, drug, rxnorm, share);

CREATE TABLE disease_procedure AS FROM (VALUES
  ('breast-cancer', '172043006', '19303', 0.40), ('ductal-breast-cancer', '172043006', '19303', 0.40),
  ('colon-cancer', '23968004', '44140', 0.60), ('ulcerative-colitis', '23968004', '44140', 0.10),
  ('heart-failure', '232717009', '33533', 0.20), ('chronic-kidney-disease', '70536003', '50360', 0.10)
) d(diagnosis, snomed, cpt, share);

-- Results fall evenly between low and high.
CREATE TABLE disease_lab AS FROM (VALUES
  ('type-1-diabetes', '4548-4', 6.0, 11.0), ('type-2-diabetes', '4548-4', 5.8, 11.0),
  ('hypertension', '13457-7', 60, 190), ('heart-failure', '13457-7', 50, 170),
  ('chronic-kidney-disease', '98979-8', 10, 59), ('prostate-cancer', '2857-1', 0.5, 40),
  ('rheumatoid-arthritis', '1988-5', 1, 60), ('crohns-disease', '1988-5', 1, 80), ('ulcerative-colitis', '1988-5', 1, 60)
) d(diagnosis, loinc, low, high);

-- What is collected besides blood, and the part of the body tissue comes from.
CREATE TABLE disease_material AS FROM (VALUES
  ('breast-cancer', 'tissue', 'breast'), ('ductal-breast-cancer', 'tissue', 'breast'), ('lung-cancer', 'tissue', 'lung'),
  ('colon-cancer', 'tissue', 'colon'), ('prostate-cancer', 'tissue', 'prostate'), ('ulcerative-colitis', 'tissue', 'colon'),
  ('crohns-disease', 'tissue', 'colon'), ('chronic-kidney-disease', 'tissue', 'kidney'), ('heart-failure', 'tissue', 'heart'),
  ('crohns-disease', 'stool', NULL), ('ulcerative-colitis', 'stool', NULL), ('chronic-kidney-disease', 'urine', NULL),
  ('type-1-diabetes', 'urine', NULL), ('alzheimers-disease', 'csf', NULL), ('parkinsons-disease', 'csf', NULL),
  ('multiple-sclerosis', 'csf', NULL), ('rheumatoid-arthritis', 'synovial fluid', NULL), ('covid-19', 'swab', NULL)
) d(diagnosis, material, organ);

SELECT CASE WHEN count(*) > 0 THEN error('synth.json names an unknown diagnosis: ' || any_value(diagnosis)) END
FROM mix ANTI JOIN disease USING (diagnosis);

-- One person per number. dx_date is the day of diagnosis, or of enrolment for a healthy donor.
CREATE TABLE p AS
  WITH slots AS (
    SELECT diagnosis, sum(weight) OVER (ORDER BY diagnosis) / sum(weight) OVER () AS upto FROM mix),
  picked AS (
    SELECT i, (SELECT arg_min(diagnosis, upto) FROM slots WHERE rnd(i, 'dx') < upto) AS diagnosis
    FROM range(1, getvariable('patients')::BIGINT + 1) r(i))
  SELECT i, diagnosis, snomed, icd10cm, diagnosis LIKE '%-cancer' AS is_cancer, rnd(i, 'sex') < female AS is_female,
         CASE WHEN diagnosis = 'covid-19' THEN DATE '2020-03-15' + days(rnd(i, 'dxdate') * 1500)
              ELSE DATE '2013-01-01' + days(rnd(i, 'dxdate') * 4300) END::DATE AS dx_date,
         (dx_date - days((age_from + rnd(i, 'age') * (age_to - age_from)) * 365.25))::DATE AS birth_date,
         rnd(i, 'smoker') < CASE WHEN diagnosis IN ('lung-cancer', 'copd') THEN 0.6 WHEN diagnosis = 'healthy-donor' THEN 0.05 ELSE 0.15 END AS is_smoker
  FROM picked JOIN disease USING (diagnosis);

-- Everything they were diagnosed with. Some also have high blood pressure.
CREATE TABLE condition AS
  SELECT i, snomed, icd10cm, dx_date AS on_date FROM p WHERE snomed IS NOT NULL
  UNION ALL
  SELECT i, '38341003', 'I10', (dx_date - days(rnd(i, 'htndate') * 1500))::DATE
  FROM p WHERE diagnosis IN ('type-2-diabetes', 'heart-failure', 'chronic-kidney-disease', 'alzheimers-disease') AND rnd(i, 'htn') < 0.4;

-- First distant metastasis: some at diagnosis, most later.
CREATE TABLE mets AS
  SELECT i, (dx_date + days(CASE WHEN rnd(i, 'mets') < 0.05 THEN 0 ELSE 120 + rnd(i, 'metsdate') * 2000 END))::DATE AS on_date
  FROM p WHERE is_cancer AND rnd(i, 'mets') < 0.25 AND on_date < today();

CREATE TABLE drug AS
  SELECT i, drug, rxnorm, (dx_date + days(15 + rnd(i, 'start' || drug) * 900))::DATE AS on_date
  FROM p JOIN disease_drug USING (diagnosis) WHERE rnd(i, 'takes' || drug) < share AND on_date < today();

CREATE TABLE procedure AS
  SELECT i, d.snomed, cpt, (dx_date + days(20 + rnd(i, 'procdate') * 700))::DATE AS on_date
  FROM p JOIN disease_procedure d USING (diagnosis) WHERE rnd(i, 'proc') < share AND on_date < today();

CREATE TABLE lab AS
  SELECT i, loinc, round(low + rnd(i, 'value' || n) * (high - low), 1) AS value, (dx_date + days(rnd(i, 'labdate' || n) * 1500))::DATE AS on_date
  FROM p JOIN disease_lab USING (diagnosis), range(1, 4) t(n) WHERE on_date < today();
