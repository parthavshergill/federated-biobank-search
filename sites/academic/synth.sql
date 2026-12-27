-- Fake native data for a large academic system: a clinical warehouse and a
-- separate specimen system that write the same MRN differently.
-- Starts from the people in tools/dev/patients.sql. The exports table says which files to write.

-- Clinical warehouse: MRNs are plain numbers. Diagnoses are ICD-10-CM, procedures CPT,
-- drugs and lab tests are names.
CREATE TABLE warehouse_person AS
  SELECT 500000 + i AS person_id, i AS mrn, CASE WHEN is_female THEN 'F' ELSE 'M' END AS sex, birth_date FROM p;
CREATE TABLE warehouse_condition AS
  SELECT 500000 + i AS person_id, icd10cm, on_date AS start_date FROM condition
  UNION ALL
  SELECT 500000 + i, CASE WHEN rnd(i, 'msite') < 0.5 THEN 'C78.7' ELSE 'C79.51' END, on_date FROM mets
  UNION ALL -- lymph node spread, which is not distant metastasis
  SELECT 500000 + i, 'C77.3', (dx_date + days(10))::DATE FROM p WHERE spreads AND rnd(i, 'node') < 0.3
  UNION ALL -- smoking is recorded as a diagnosis code here
  SELECT 500000 + i, 'F17.210', dx_date FROM p WHERE is_smoker;
CREATE TABLE warehouse_medication AS
  SELECT 500000 + i AS person_id, upper(drug) || ' INJ/TAB' AS drug_name, on_date AS start_date FROM drug;
CREATE TABLE warehouse_procedure AS SELECT 500000 + i AS person_id, cpt, on_date AS performed_on FROM procedure;
CREATE TABLE warehouse_lab AS
  SELECT 500000 + i AS person_id, n.test_name, value::VARCHAR AS result, on_date AS resulted_on
  FROM lab JOIN (VALUES ('4548-4', 'HGB A1C'), ('13457-7', 'LDL CALC'), ('98979-8', 'EGFR CKD-EPI'), ('2857-1', 'PSA TOTAL'), ('1988-5', 'CRP'),
                        ('33762-6', 'NT-PROBNP'), ('3016-3', 'TSH'), ('1742-6', 'ALT')) n(loinc, test_name) USING (loinc)
  UNION ALL
  SELECT 500000 + i, test_name, CASE WHEN rnd(i, marker) < positive THEN 'Positive' ELSE 'Negative' END, (dx_date + days(7))::DATE
  FROM p, (VALUES ('ER IHC', 'er', 0.78), ('PR IHC', 'pr', 0.65), ('HER2 IHC', 'her2', 0.15)) m(test_name, marker, positive) WHERE diagnosis = 'breast-cancer';

-- Tumor boards write the stage as a group, such as IIA, and skip one patient in five.
CREATE TABLE warehouse_staging AS
  SELECT 500000 + i AS person_id, ['I', 'II', 'III', 'IV'][stage] || CASE WHEN stage < 4 THEN ['', 'A', 'B'][1 + floor(rnd(i, 'substage') * 3)::INT] ELSE '' END AS stage_group,
         on_date AS staged_on
  FROM tumor_stage WHERE rnd(i, 'tumor board') < 0.8;

-- Specimen system: MRNs are padded text, and 1% were mistyped.
-- Each new consent form asked more, and 3 in 10 earlier participants signed the latest one since.
CREATE TABLE signed AS
  SELECT i, CASE WHEN dx_date >= DATE '2024-01-01' OR rnd(i, 'signed again') < 0.3 THEN 2024 WHEN dx_date >= DATE '2018-01-01' THEN 2018 ELSE 2012 END AS form FROM p;
CREATE MACRO answered(i, topic, share) AS CASE WHEN rnd(i, topic) < share THEN 'Yes' ELSE 'No' END;
CREATE TABLE lims_participant AS
  SELECT 'BB' || i AS participant,
         'MRN-' || lpad((CASE WHEN rnd(i, 'typo') < 0.01 THEN i + 90000000 ELSE i END)::VARCHAR, 8, '0') AS mrn,
         CASE WHEN rnd(i, 'consent') < 0.04 THEN 'Withdrawn' ELSE 'Active' END AS consent,
         CASE WHEN diagnosis = 'healthy-donor' THEN 'Healthy volunteer' ELSE 'Patient' END AS cohort, dx_date AS enrolled_on,
         -- Empty if the form didn't ask.
         form::VARCHAR AS consent_form,
         CASE WHEN form >= 2018 THEN answered(i, 'industry', 0.75) END AS allows_industry,
         CASE WHEN form >= 2018 THEN answered(i, 'genetics', 0.85) END AS allows_genetics,
         CASE WHEN form >= 2024 THEN answered(i, 'ai', 0.6) END AS allows_ai
  FROM p JOIN signed USING (i);
-- Most people gave blood once to six times over the years. One in twelve is in a study that draws blood every quarter.
CREATE TABLE draw AS
  SELECT i, d, (dx_date - days(200) + days(rnd(i, 'draw' || d) * 2400))::DATE AS drawn
  FROM p, range(1, 7) t(d) WHERE rnd(i, 'quarterly') >= 0.08 AND d <= 1 + (rnd(i, 'draws') * 5)::INT AND drawn < today()
  UNION ALL
  SELECT i, d, (dx_date + days(d * 91 - 150 + rnd(i, 'draw' || d) * 20))::DATE AS on_date
  FROM p, range(1, 9) t(d) WHERE rnd(i, 'quarterly') < 0.08 AND on_date < today();
-- Since 2019 many cancer studies draw into tubes that keep cell-free DNA. A few other people's blood goes into heparin.
CREATE MACRO plasma(i, d, is_cancer, drawn) AS CASE WHEN is_cancer AND drawn >= DATE '2019-01-01' AND rnd(i, 'streck' || d) < 0.35 THEN 'Plasma (Streck)' WHEN rnd(i, 'heparin') < 0.06 THEN 'Plasma (Heparin)' ELSE 'Plasma (EDTA)' END;
CREATE TABLE tube AS
  SELECT i, d, 0 AS a, NULL AS parent_label, 'Whole Blood' AS specimen_class, NULL AS organ, drawn, 10000 AS volume_ul FROM draw
  UNION ALL
  SELECT i, d, a, 'BB' || i || '-' || d, CASE WHEN a <= 3 THEN plasma(i, d, is_cancer, drawn) ELSE 'Serum' END, NULL, drawn,
         200 + (rnd(i, 'vol' || d || '-' || a) * 16)::INT * 50
  FROM draw JOIN (SELECT i, is_cancer FROM p) USING (i), range(1, 7) t(a)
  UNION ALL -- some blood is kept whole, or only as cells
  SELECT i, d, a, NULL, class, NULL, drawn, 500 + (rnd(i, 'vol' || d || '-' || a) * 7)::INT * 500
  FROM draw, (VALUES (20, 'Whole Blood', 0.15), (21, 'Buffy Coat', 0.2)) t(a, class, share) WHERE rnd(i, 'kept' || d || '-' || a) < share
  UNION ALL
  SELECT i, 1, a, NULL, class, NULL, drawn, 100 FROM draw, (VALUES (7, 'DNA', 0.3), (22, 'RNA', 0.08)) t(a, class, share) WHERE d = 1 AND rnd(i, lower(class)) < share
  UNION ALL -- everything else is collected around the time of diagnosis
  SELECT i, 1, 8 + row_number() OVER (PARTITION BY i ORDER BY material),
         NULL, m.class, organ, (dx_date + days(rnd(i, 'extra') * 60))::DATE, CASE WHEN material != 'tissue' THEN 500 + (rnd(i, 'xvol') * 30)::INT * 50 END
  FROM p JOIN disease_material USING (diagnosis)
  JOIN (VALUES ('tissue', 'FFPE Block'), ('stool', 'Stool'), ('urine', 'Urine'), ('csf', 'CSF'), ('synovial fluid', 'Synovial Fluid'), ('swab', 'NP Swab'), ('marrow', 'Bone Marrow'), ('saliva', 'Saliva')) m(material, class) USING (material)
  WHERE rnd(i, 'collects' || material) < CASE WHEN diagnosis = 'healthy-donor' THEN 0.2 ELSE 0.5 END AND dx_date < DATE '2026-09-01'
  UNION ALL -- some operations also give frozen tissue, or healthy tissue from beside the tumor
  SELECT i, 1, extra.a, NULL, class, organ, (dx_date + days(rnd(i, 'extra') * 60))::DATE, NULL
  FROM p JOIN disease_material USING (diagnosis), (VALUES (30, 'Frozen Tissue', 0.3), (31, 'FFPE Block', 0.35), (32, 'Frozen Tissue', 0.12)) extra(a, class, share)
  WHERE material = 'tissue' AND rnd(i, 'collectstissue') < 0.5 AND (extra.a = 30 OR is_cancer) AND rnd(i, 'also' || extra.a) < share AND dx_date < DATE '2026-09-01';
CREATE TABLE lims_specimen AS
  SELECT 'BB' || i || '-' || d || CASE WHEN a > 0 THEN '-' || a ELSE '' END AS label, 'BB' || i AS participant, parent_label,
         specimen_class, organ, drawn AS collected_on,
         -- Filled in by pathology, for 19 pieces of tissue in 20.
         CASE WHEN organ IS NULL OR rnd(i, 'pathology' || a) < 0.05 THEN NULL WHEN a IN (31, 32) THEN 'Adjacent normal' WHEN is_cancer THEN 'Tumor' ELSE 'Lesional' END AS pathology,
         -- Older tubes were not always measured.
         CASE WHEN drawn >= DATE '2016-01-01' OR rnd(i, 'measured' || d) < 0.6 THEN volume_ul END AS volume_ul,
         CASE WHEN volume_ul IS NOT NULL THEN floor(rnd(i, 'thaw' || d || '-' || a) ** 2 * 4)::INT END AS thaw_count,
         CASE WHEN a = 0 THEN 'Processed' WHEN rnd(i, 'status' || d || '-' || a) < 0.75 THEN 'Stored'
              WHEN rnd(i, 'status' || d || '-' || a) < 0.9 THEN 'Distributed' ELSE 'Depleted' END AS storage_status
  FROM tube JOIN (SELECT i, is_cancer FROM p) USING (i);
CREATE TABLE lims_assay AS
  SELECT label, assay FROM lims_specimen
  JOIN (VALUES ('DNA', 'WGS 30x', 0.4), ('DNA', 'SNP Array', 0.5), ('DNA', 'EPIC Array', 0.1), ('FFPE Block', 'RNA-Seq', 0.3), ('FFPE Block', 'Tumor Panel', 0.2),
               ('Bone Marrow', 'Single-Cell RNA', 0.15), ('Plasma (EDTA)', 'Olink', 0.04), ('Serum', 'Metabolomics', 0.03)) t(specimen_class, assay, share)
  USING (specimen_class) WHERE rnd(label, assay) < share;

CREATE TABLE exports AS SELECT t AS table_name, t || '.parquet' AS file_name FROM (VALUES
  ('warehouse_person'), ('warehouse_condition'), ('warehouse_medication'), ('warehouse_procedure'), ('warehouse_lab'), ('warehouse_staging'),
  ('lims_participant'), ('lims_specimen'), ('lims_assay')) e(t);
