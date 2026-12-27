-- Made-up patients that every site's synth.sql starts from. Each synth.sql only
-- writes them the way that hospital's own systems would. To cover another disease,
-- add rows here and give it a weight in a site's synth.json.
--
-- data.ts first sets the variable patients and fills the table mix (diagnosis, weight).
-- Hash-based, so the same settings always give the same data.

CREATE MACRO rnd(i, salt) AS (hash(i::VARCHAR || salt) % 1000000) / 1000000.0;
CREATE MACRO days(n) AS to_days(n::INT);
CREATE MACRO today() AS DATE '2026-12-01';

-- female: share of patients. ages: at diagnosis. cancer: "spreads" can have a distant metastasis.
CREATE TABLE disease AS FROM (VALUES
  ('breast-cancer',          '254837009', 'C50.911', 0.99, 35, 85, 'spreads'),
  ('ductal-breast-cancer',   '408643008', 'C50.911', 0.99, 35, 85, 'spreads'),
  ('lung-cancer',            '254637007', 'C34.90',  0.48, 45, 88, 'spreads'),
  ('small-cell-lung-cancer', '254632001', 'C34.90',  0.49, 50, 85, 'spreads'),
  ('colon-cancer',           '363406005', 'C18.9',   0.48, 45, 88, 'spreads'),
  ('prostate-cancer',        '399068003', 'C61',     0.00, 50, 90, 'spreads'),
  ('pancreatic-cancer',      '363418001', 'C25.9',   0.48, 50, 88, 'spreads'),
  ('ovarian-cancer',         '363443007', 'C56.9',   1.00, 40, 85, 'spreads'),
  ('melanoma',               '93655004',  'C43.9',   0.42, 25, 88, 'spreads'),
  ('brain-cancer',           '428061005', 'C71.9',   0.43, 20, 80, 'stays'),
  ('acute-myeloid-leukemia', '91861009',  'C92.00',  0.45, 20, 88, 'stays'),
  ('multiple-myeloma',       '109989006', 'C90.00',  0.45, 45, 88, 'stays'),
  ('type-1-diabetes',        '46635009',  'E10.9',   0.48,  4, 35, NULL),
  ('type-2-diabetes',        '44054006',  'E11.9',   0.48, 30, 85, NULL),
  ('hypertension',           '38341003',  'I10',     0.50, 30, 92, NULL),
  ('heart-failure',          '84114007',  'I50.9',   0.47, 50, 95, NULL),
  ('atrial-fibrillation',    '49436004',  'I48.91',  0.45, 50, 95, NULL),
  ('heart-attack',           '22298006',  'I21.4',   0.36, 40, 92, NULL),
  ('stroke',                 '230690007', 'I63.9',   0.49, 45, 95, NULL),
  ('chronic-kidney-disease', '709044004', 'N18.9',   0.52, 35, 90, NULL),
  ('fatty-liver',            '197321007', 'K76.0',   0.46, 25, 80, NULL),
  ('obesity',                '414916001', 'E66.9',   0.55, 12, 75, NULL),
  ('hypothyroidism',         '40930008',  'E03.9',   0.80, 20, 88, NULL),
  ('depression',             '35489007',  'F32.9',   0.65, 14, 85, NULL),
  ('osteoarthritis',         '396275006', 'M17.9',   0.60, 45, 92, NULL),
  ('osteoporosis',           '64859006',  'M81.0',   0.82, 50, 95, NULL),
  ('alzheimers-disease',     '26929004',  'G30.9',   0.63, 60, 98, NULL),
  ('parkinsons-disease',     '49049000',  'G20.A1',  0.40, 50, 92, NULL),
  ('multiple-sclerosis',     '24700007',  'G35',     0.74, 18, 60, NULL),
  ('als',                    '86044005',  'G12.21',  0.43, 40, 80, NULL),
  ('epilepsy',               '84757009',  'G40.909', 0.49,  2, 80, NULL),
  ('rheumatoid-arthritis',   '69896004',  'M05.9',   0.74, 25, 85, NULL),
  ('lupus',                  '55464009',  'M32.9',   0.90, 15, 65, NULL),
  ('psoriasis',              '9014002',   'L40.0',   0.50, 15, 80, NULL),
  ('crohns-disease',         '34000006',  'K50.90',  0.52, 12, 70, NULL),
  ('ulcerative-colitis',     '64766004',  'K51.90',  0.48, 15, 75, NULL),
  ('asthma',                 '195967001', 'J45.909', 0.55,  5, 80, NULL),
  ('copd',                   '13645005',  'J44.9',   0.50, 45, 90, NULL),
  ('cystic-fibrosis',        '190905008', 'E84.0',   0.48,  0, 30, NULL),
  ('sickle-cell-disease',    '417357006', 'D57.1',   0.51,  0, 40, NULL),
  ('covid-19',               '840539006', 'U07.1',   0.52, 18, 92, NULL),
  ('healthy-donor',          NULL,        NULL,      0.55, 18, 75, NULL)
) d(diagnosis, snomed, icd10cm, female, age_from, age_to, cancer);

-- What people often have as well, each decided on its own. The shares are made up, but follow
-- the usual pattern: diabetes, heart, kidney and blood pressure problems go together.
CREATE TABLE disease_also AS FROM (VALUES
  ('type-2-diabetes', 'hypertension', 0.60), ('type-2-diabetes', 'chronic-kidney-disease', 0.22), ('type-2-diabetes', 'heart-failure', 0.12),
  ('type-1-diabetes', 'chronic-kidney-disease', 0.15), ('type-1-diabetes', 'hypothyroidism', 0.15), ('hypertension', 'type-2-diabetes', 0.20), ('hypertension', 'chronic-kidney-disease', 0.10),
  ('heart-failure', 'hypertension', 0.65), ('heart-failure', 'type-2-diabetes', 0.35), ('heart-failure', 'chronic-kidney-disease', 0.35), ('heart-failure', 'copd', 0.20),
  ('chronic-kidney-disease', 'hypertension', 0.70), ('chronic-kidney-disease', 'type-2-diabetes', 0.35), ('chronic-kidney-disease', 'heart-failure', 0.20),
  ('copd', 'hypertension', 0.40), ('copd', 'heart-failure', 0.15), ('lung-cancer', 'copd', 0.35), ('lung-cancer', 'type-2-diabetes', 0.15),
  ('breast-cancer', 'hypertension', 0.30), ('breast-cancer', 'type-2-diabetes', 0.12), ('ductal-breast-cancer', 'hypertension', 0.30), ('ductal-breast-cancer', 'type-2-diabetes', 0.12),
  ('colon-cancer', 'type-2-diabetes', 0.18), ('prostate-cancer', 'hypertension', 0.45), ('alzheimers-disease', 'hypertension', 0.40), ('alzheimers-disease', 'type-2-diabetes', 0.15),
  ('rheumatoid-arthritis', 'hypertension', 0.35), ('lupus', 'chronic-kidney-disease', 0.20), ('covid-19', 'hypertension', 0.30), ('covid-19', 'type-2-diabetes', 0.15),
  ('type-2-diabetes', 'obesity', 0.40), ('type-2-diabetes', 'fatty-liver', 0.25), ('obesity', 'type-2-diabetes', 0.25), ('obesity', 'hypertension', 0.40), ('obesity', 'osteoarthritis', 0.20),
  ('fatty-liver', 'obesity', 0.50), ('fatty-liver', 'type-2-diabetes', 0.35), ('atrial-fibrillation', 'hypertension', 0.65), ('atrial-fibrillation', 'heart-failure', 0.30),
  ('atrial-fibrillation', 'stroke', 0.12), ('heart-attack', 'hypertension', 0.60), ('heart-attack', 'heart-failure', 0.25), ('heart-attack', 'type-2-diabetes', 0.30),
  ('stroke', 'hypertension', 0.65), ('stroke', 'atrial-fibrillation', 0.20), ('heart-failure', 'atrial-fibrillation', 0.30), ('hypertension', 'obesity', 0.30),
  ('hypertension', 'osteoarthritis', 0.15), ('hypertension', 'hypothyroidism', 0.08), ('osteoarthritis', 'hypertension', 0.50), ('osteoarthritis', 'depression', 0.15),
  ('osteoporosis', 'osteoarthritis', 0.30), ('depression', 'obesity', 0.25), ('asthma', 'depression', 0.12), ('multiple-sclerosis', 'depression', 0.25),
  ('psoriasis', 'obesity', 0.25), ('small-cell-lung-cancer', 'copd', 0.45), ('pancreatic-cancer', 'type-2-diabetes', 0.35), ('cystic-fibrosis', 'type-1-diabetes', 0.05)
) a(diagnosis, other, share);

-- share: how many of the patients get it.
CREATE TABLE disease_drug AS FROM (VALUES
  ('breast-cancer', 'trastuzumab', '224905', 0.18), ('ductal-breast-cancer', 'trastuzumab', '224905', 0.18),
  ('lung-cancer', 'pembrolizumab', '1547545', 0.35),
  ('type-2-diabetes', 'metformin', '6809', 0.65), ('type-2-diabetes', 'semaglutide', '1991302', 0.20),
  ('hypertension', 'atorvastatin', '83367', 0.35), ('heart-failure', 'atorvastatin', '83367', 0.55),
  ('alzheimers-disease', 'donepezil', '135447', 0.50), ('parkinsons-disease', 'levodopa', '6375', 0.70),
  ('rheumatoid-arthritis', 'methotrexate', '6851', 0.60), ('rheumatoid-arthritis', 'adalimumab', '327361', 0.25),
  ('crohns-disease', 'adalimumab', '327361', 0.40), ('ulcerative-colitis', 'adalimumab', '327361', 0.25),
  ('breast-cancer', 'tamoxifen', '10324', 0.40), ('breast-cancer', 'paclitaxel', '56946', 0.30), ('ductal-breast-cancer', 'tamoxifen', '10324', 0.40),
  ('lung-cancer', 'osimertinib', '1721560', 0.12), ('lung-cancer', 'carboplatin', '40048', 0.40), ('small-cell-lung-cancer', 'carboplatin', '40048', 0.70),
  ('ovarian-cancer', 'carboplatin', '40048', 0.70), ('ovarian-cancer', 'olaparib', '1597582', 0.20), ('melanoma', 'pembrolizumab', '1547545', 0.40),
  ('type-1-diabetes', 'insulin glargine', '274783', 0.70), ('type-2-diabetes', 'insulin glargine', '274783', 0.20), ('obesity', 'semaglutide', '1991302', 0.12),
  ('hypertension', 'lisinopril', '29046', 0.45), ('heart-failure', 'lisinopril', '29046', 0.50), ('heart-attack', 'atorvastatin', '83367', 0.75), ('stroke', 'atorvastatin', '83367', 0.60),
  ('atrial-fibrillation', 'apixaban', '1364430', 0.55), ('depression', 'sertraline', '36437', 0.35), ('hypothyroidism', 'levothyroxine', '10582', 0.80),
  ('asthma', 'albuterol', '435', 0.70), ('copd', 'albuterol', '435', 0.60), ('lupus', 'prednisone', '8640', 0.50), ('rheumatoid-arthritis', 'prednisone', '8640', 0.35),
  ('multiple-sclerosis', 'ocrelizumab', '1876366', 0.30), ('psoriasis', 'adalimumab', '327361', 0.15), ('sickle-cell-disease', 'hydroxyurea', '5552', 0.55)
) d(diagnosis, drug, rxnorm, share);

CREATE TABLE disease_procedure AS FROM (VALUES
  ('breast-cancer', '172043006', '19303', 0.40), ('ductal-breast-cancer', '172043006', '19303', 0.40),
  ('colon-cancer', '23968004', '44140', 0.60), ('ulcerative-colitis', '23968004', '44140', 0.10),
  ('heart-failure', '232717009', '33533', 0.20), ('chronic-kidney-disease', '70536003', '50360', 0.10),
  ('heart-attack', '232717009', '33533', 0.15), ('lung-cancer', '173171007', '32480', 0.25),
  ('acute-myeloid-leukemia', '234336002', '38240', 0.30), ('multiple-myeloma', '234336002', '38241', 0.35)
) d(diagnosis, snomed, cpt, share);

-- Results fall evenly between low and high.
CREATE TABLE disease_lab AS FROM (VALUES
  ('type-1-diabetes', '4548-4', 6.0, 11.0), ('type-2-diabetes', '4548-4', 5.8, 11.0),
  ('hypertension', '13457-7', 60, 190), ('heart-failure', '13457-7', 50, 170),
  ('chronic-kidney-disease', '98979-8', 10, 59), ('prostate-cancer', '2857-1', 0.5, 40),
  ('rheumatoid-arthritis', '1988-5', 1, 60), ('crohns-disease', '1988-5', 1, 80), ('ulcerative-colitis', '1988-5', 1, 60),
  ('heart-failure', '33762-6', 300, 9000), ('atrial-fibrillation', '33762-6', 100, 3000), ('hypothyroidism', '3016-3', 0.4, 20), ('fatty-liver', '1742-6', 20, 180), ('lupus', '98979-8', 25, 110)
) d(diagnosis, loinc, low, high);

-- What is collected besides blood, and the part of the body tissue comes from.
CREATE TABLE disease_material AS FROM (VALUES
  ('breast-cancer', 'tissue', 'breast'), ('ductal-breast-cancer', 'tissue', 'breast'), ('lung-cancer', 'tissue', 'lung'),
  ('colon-cancer', 'tissue', 'colon'), ('prostate-cancer', 'tissue', 'prostate'), ('ulcerative-colitis', 'tissue', 'colon'),
  ('crohns-disease', 'tissue', 'colon'), ('chronic-kidney-disease', 'tissue', 'kidney'), ('heart-failure', 'tissue', 'heart'),
  ('crohns-disease', 'stool', NULL), ('ulcerative-colitis', 'stool', NULL), ('chronic-kidney-disease', 'urine', NULL),
  ('type-1-diabetes', 'urine', NULL), ('alzheimers-disease', 'csf', NULL), ('parkinsons-disease', 'csf', NULL),
  ('healthy-donor', 'csf', NULL), ('healthy-donor', 'urine', NULL), ('healthy-donor', 'stool', NULL),
  ('multiple-sclerosis', 'csf', NULL), ('rheumatoid-arthritis', 'synovial fluid', NULL), ('covid-19', 'swab', NULL),
  ('small-cell-lung-cancer', 'tissue', 'lung'), ('pancreatic-cancer', 'tissue', 'pancreas'), ('ovarian-cancer', 'tissue', 'ovary'), ('melanoma', 'tissue', 'skin'),
  ('brain-cancer', 'tissue', 'brain'), ('brain-cancer', 'csf', NULL), ('fatty-liver', 'tissue', 'liver'), ('psoriasis', 'tissue', 'skin'),
  ('acute-myeloid-leukemia', 'marrow', NULL), ('multiple-myeloma', 'marrow', NULL), ('als', 'csf', NULL), ('epilepsy', 'csf', NULL),
  ('depression', 'saliva', NULL), ('cystic-fibrosis', 'saliva', NULL), ('healthy-donor', 'saliva', NULL)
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
  SELECT i, diagnosis, snomed, icd10cm, cancer IS NOT NULL AS is_cancer, coalesce(cancer = 'spreads', false) AS spreads, rnd(i, 'sex') < female AS is_female,
         CASE WHEN diagnosis = 'covid-19' THEN DATE '2020-03-15' + days(rnd(i, 'dxdate') * 1500)
              ELSE DATE '2013-01-01' + days(rnd(i, 'dxdate') * 4300) END::DATE AS dx_date,
         (dx_date - days((age_from + rnd(i, 'age') * (age_to - age_from)) * 365.25))::DATE AS birth_date,
         rnd(i, 'smoker') < CASE WHEN diagnosis IN ('lung-cancer', 'small-cell-lung-cancer', 'copd') THEN 0.6 WHEN diagnosis = 'healthy-donor' THEN 0.05 ELSE 0.15 END AS is_smoker
  FROM picked JOIN disease USING (diagnosis);

-- Everything they were diagnosed with, up to four years before or after the first.
CREATE TABLE has_disease AS
  SELECT i, diagnosis, dx_date FROM p
  UNION ALL
  SELECT i, other, (dx_date + days((rnd(i, 'also date ' || other) - 0.5) * 2900))::DATE AS on_date
  FROM p JOIN disease_also USING (diagnosis) WHERE rnd(i, 'also ' || other) < share AND on_date < today();
-- How far a disease has gone, where doctors stage it. Three in ten have none on record. low and high: what the lab below then measures.
CREATE TABLE disease_stage AS FROM (VALUES
  ('chronic-kidney-disease', 1, 0.05, '431855005', 'N18.1',  90, 110), ('chronic-kidney-disease', 2, 0.20, '431856006', 'N18.2', 60, 89),
  ('chronic-kidney-disease', 3, 0.70, '433144002', 'N18.30', 30, 59),  ('chronic-kidney-disease', 4, 0.90, '431857002', 'N18.4', 15, 29),
  ('chronic-kidney-disease', 5, 1.00, '433146000', 'N18.5',   5, 14)
) d(diagnosis, stage, upto, snomed, icd10cm, low, high);
CREATE TABLE staged AS
  SELECT i, diagnosis, s.stage, s.snomed, s.icd10cm, low, high, rnd(i, 'stage on record') < 0.7 AS on_record
  FROM (SELECT DISTINCT i, diagnosis FROM has_disease) JOIN disease_stage s USING (diagnosis) WHERE rnd(i, 'stage') < upto
  QUALIFY row_number() OVER (PARTITION BY i, diagnosis ORDER BY s.stage) = 1;
CREATE TABLE condition AS
  SELECT i, CASE WHEN on_record THEN s.snomed ELSE d.snomed END AS snomed, CASE WHEN on_record THEN s.icd10cm ELSE d.icd10cm END AS icd10cm, dx_date AS on_date
  FROM has_disease JOIN disease d USING (diagnosis) LEFT JOIN staged s USING (i, diagnosis) WHERE d.snomed IS NOT NULL;

-- First distant metastasis: some at diagnosis, most later.
CREATE TABLE mets AS
  SELECT i, (dx_date + days(CASE WHEN rnd(i, 'mets') < 0.05 THEN 0 ELSE 120 + rnd(i, 'metsdate') * 2000 END))::DATE AS on_date
  FROM p WHERE spreads AND rnd(i, 'mets') < 0.25 AND on_date < today();

-- Stage of a solid tumor at diagnosis, 1 to 4. Stage 4 is one that had already spread.
CREATE TABLE tumor_stage AS
  SELECT p.i, CASE WHEN mets.on_date = dx_date THEN 4 WHEN rnd(p.i, 'stage') < 0.45 THEN 1 WHEN rnd(p.i, 'stage') < 0.78 THEN 2 ELSE 3 END AS stage, dx_date AS on_date
  FROM p LEFT JOIN mets USING (i) WHERE spreads;

CREATE TABLE drug AS
  SELECT i, diagnosis, drug, rxnorm, (dx_date + days(15 + rnd(i, 'start' || drug) * 900))::DATE AS on_date
  FROM has_disease JOIN disease_drug USING (diagnosis) WHERE rnd(i, 'takes' || drug) < share AND on_date < today()
  QUALIFY row_number() OVER (PARTITION BY i, drug ORDER BY on_date) = 1;

CREATE TABLE procedure AS
  SELECT i, diagnosis, d.snomed, cpt, (dx_date + days(20 + rnd(i, 'procdate') * 700))::DATE AS on_date
  FROM has_disease JOIN disease_procedure d USING (diagnosis) WHERE rnd(i, 'proc') < share AND on_date < today();

CREATE TABLE lab AS
  SELECT i, loinc, round(coalesce(s.low, l.low) + rnd(i, 'value' || n) * (coalesce(s.high, l.high) - coalesce(s.low, l.low)), 1) AS value, (dx_date + days(rnd(i, 'labdate' || n) * 1500))::DATE AS on_date
  FROM has_disease JOIN disease_lab l USING (diagnosis) LEFT JOIN staged s USING (i, diagnosis), range(1, 4) t(n) WHERE on_date < today();
