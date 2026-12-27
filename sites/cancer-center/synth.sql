-- Fake native data for a medium cancer center: a tumor registry extract and a
-- BSI-style inventory whose clinical extras sit in numbered custom fields.
-- Starts from the people in tools/dev/patients.sql. The exports table says which files to write.

CREATE MACRO mrn(i) AS 'CC' || (700000 + i);
CREATE MACRO compact(d) AS strftime(d, '%Y%m%d');

-- Registry dates are YYYYMMDD text. Topography has no dot. Behavior 2 is in
-- situ, 3 is malignant. Histology 8041 is small cell, 8500 ductal and 8520 lobular. The registry knows about
-- cancer and its treatment, and nothing else about the patient.
CREATE TABLE registry AS
  SELECT mrn(p.i) AS mrn, rpad(replace(icd10cm, '.', '')[:4], 4, '9') AS topography,
         CASE WHEN diagnosis = 'lung-cancer' AND rnd(p.i, 'small') < 0.13 THEN '8041'
              WHEN p.diagnosis = 'breast-cancer' THEN CASE WHEN rnd(p.i, 'lobular') < 0.2 THEN '8520' ELSE '8500' END ELSE '8140' END AS histology,
         CASE WHEN diagnosis = 'breast-cancer' AND rnd(p.i, 'insitu') < 0.16 THEN '2' ELSE '3' END AS behavior,
         compact(dx_date) AS date_dx,
         CASE WHEN mets.on_date = dx_date THEN '1' ELSE '0' END AS mets_at_dx,
         CASE WHEN mets.on_date > dx_date THEN left(compact(mets.on_date), CASE WHEN rnd(p.i, 'noday') < 0.1 THEN 6 ELSE 8 END) END AS date_distant_recurrence, -- day unknown
         CASE WHEN diagnosis != 'breast-cancer' THEN NULL WHEN rnd(p.i, 'er') < 0.7 THEN '1' WHEN rnd(p.i, 'er') < 0.93 THEN '0' ELSE '9' END AS er_summary,
         CASE WHEN proc.i IS NULL THEN '00' WHEN diagnosis = 'breast-cancer' THEN '41' ELSE '30' END AS surgery_code, compact(proc.on_date) AS date_surgery,
         upper(drug.drug) AS systemic_agent, compact(drug.on_date) AS date_systemic
  FROM p LEFT JOIN mets ON mets.i = p.i LEFT JOIN procedure proc ON proc.i = p.i LEFT JOIN drug ON drug.i = p.i
  WHERE is_cancer;

CREATE TABLE bsi_study AS FROM (VALUES
  ('ST-01', 'Broad research and AI'), ('ST-02', 'Broad research'), ('ST-03', 'This study only'), ('ST-04', 'Non-profit research')) s(study_id, consent_scope);
CREATE TABLE bsi_subject AS
  SELECT mrn(i) AS mrn, CASE WHEN is_female THEN '2' ELSE '1' END AS sex, compact(birth_date) AS date_of_birth,
         CASE WHEN is_cancer THEN 'Patient' ELSE 'Healthy control' END AS subject_type, compact(dx_date) AS date_enrolled
  FROM p;

-- UDF_101 is the MRN here, UDF_102 the hours from collection to freezer. The
-- numbers would differ at another BSI site.
CREATE TABLE draw AS
  SELECT i, diagnosis, d, (dx_date - days(60) + days(rnd(i, 'draw' || d) * 1500))::DATE AS drawn
  FROM p, range(1, 4) t(d) WHERE (d = 1 OR rnd(i, 'draws' || d) < 0.25) AND drawn < today();
CREATE TABLE bsi_vial AS
  SELECT 'V' || lpad(i::VARCHAR, 6, '0') || '-' || d || '-' || m.n AS vial_id,
         CASE WHEN m.material = 'Plasma' THEN 'V' || lpad(i::VARCHAR, 6, '0') || '-' || d || '-1' END AS parent_id,
         m.material AS material_type, CASE WHEN m.material = 'FFPE Block' THEN organ END AS anatomic_site, strftime(drawn, '%d-%b-%Y') AS date_drawn,
         CASE WHEN m.material != 'FFPE Block' THEN round(0.3 + rnd(i, 'vol' || d || m.n) * 1.5, 1) END AS volume, 'mL' AS volume_unit,
         CASE WHEN m.material != 'FFPE Block' THEN floor(rnd(i, 'thaw' || d || m.n) ** 2 * 5)::INT END AS thaws,
         CASE WHEN rnd(i, 'status' || d || m.n) < 0.8 THEN 'In' ELSE 'Out' END AS vial_status,
         CASE WHEN rnd(i, 'wes' || d) < 0.25 AND m.material = 'FFPE Block' THEN 'WES' END AS genomics,
         CASE WHEN rnd(i, 'study') < 0.33 THEN 'ST-01' WHEN rnd(i, 'study') < 0.5 THEN 'ST-02' WHEN rnd(i, 'study') < 0.667 THEN 'ST-04' ELSE 'ST-03' END AS study_id, mrn(i) AS "UDF_101",
         -- One in ten has no recorded processing time.
         CASE WHEN rnd(i, 'nohours' || d) >= 0.1 THEN round(0.5 + rnd(i, 'hours' || d) ** 2 * 24, 1) END AS "UDF_102"
  FROM draw LEFT JOIN disease_material USING (diagnosis), (VALUES (1, 'Whole Blood'), (2, 'Plasma'), (3, 'FFPE Block')) m(n, material)
  WHERE m.material != 'FFPE Block' OR organ IS NOT NULL;

CREATE TABLE exports AS SELECT t AS table_name, t || '.csv' AS file_name FROM (VALUES ('registry'), ('bsi_study'), ('bsi_subject'), ('bsi_vial')) e(t);
