-- Fake native data for a medium cancer center: a tumor registry extract and a
-- BSI-style inventory whose clinical extras sit in numbered custom fields.
-- Starts from the people in tools/dev/patients.sql. The exports table says which files to write.

CREATE MACRO mrn(i) AS 'CC' || (700000 + i);
CREATE MACRO compact(d) AS strftime(d, '%Y%m%d');

-- Registry dates are YYYYMMDD text. Topography is ICD-O, with no dot: blood cancers are filed under
-- bone marrow (C42) and melanoma under skin (C44), and only the histology says what they are. Behavior 2
-- is in situ, 3 is malignant. The registry knows about cancer and its treatment, and nothing else about the patient.
CREATE TABLE histology AS FROM (VALUES
  ('small-cell-lung-cancer', '8041', NULL), ('acute-myeloid-leukemia', '9861', 'C421'), ('multiple-myeloma', '9732', 'C421'),
  ('melanoma', '8720', 'C449'), ('brain-cancer', '9440', NULL), ('ovarian-cancer', '8461', NULL)) h(diagnosis, code, topography);
-- Summary of a tumor marker: 1 positive, 0 negative, 9 unknown.
CREATE MACRO marker(i, name, positive) AS CASE WHEN rnd(i, name) < positive THEN '1' WHEN rnd(i, name) < 0.94 THEN '0' ELSE '9' END;
CREATE TABLE registry AS
  SELECT mrn(p.i) AS mrn, coalesce(h.topography, rpad(replace(icd10cm, '.', '')[:4], 4, '9')) AS topography,
         CASE WHEN p.diagnosis = 'breast-cancer' THEN CASE WHEN rnd(p.i, 'lobular') < 0.2 THEN '8520' ELSE '8500' END ELSE coalesce(h.code, '8140') END AS histology,
         CASE WHEN p.diagnosis = 'breast-cancer' AND rnd(p.i, 'insitu') < 0.16 THEN '2' ELSE '3' END AS behavior,
         compact(dx_date) AS date_dx,
         -- 1 to 4 for solid tumors, 0 in situ, 8 not applicable, 9 unknown.
         CASE WHEN p.diagnosis = 'breast-cancer' AND rnd(p.i, 'insitu') < 0.16 THEN '0' WHEN tumor_stage.i IS NULL THEN '8' WHEN rnd(p.i, 'unstaged') < 0.06 THEN '9' ELSE stage::VARCHAR END AS stage_group,
         CASE WHEN mets.on_date = dx_date THEN '1' ELSE '0' END AS mets_at_dx,
         CASE WHEN mets.on_date > dx_date THEN left(compact(mets.on_date), CASE WHEN rnd(p.i, 'noday') < 0.1 THEN 6 ELSE 8 END) END AS date_distant_recurrence, -- day unknown
         CASE WHEN p.diagnosis = 'breast-cancer' THEN marker(p.i, 'er', 0.7) END AS er_summary,
         CASE WHEN p.diagnosis = 'breast-cancer' THEN marker(p.i, 'pr', 0.6) END AS pr_summary,
         CASE WHEN p.diagnosis = 'breast-cancer' THEN marker(p.i, 'her2', 0.16) END AS her2_summary,
         CASE WHEN proc.i IS NULL OR cpt LIKE '382%' THEN '00' WHEN p.diagnosis = 'breast-cancer' THEN '41' ELSE '30' END AS surgery_code,
         CASE WHEN cpt LIKE '382%' THEN '10' ELSE '00' END AS transplant_code, compact(proc.on_date) AS date_surgery,
         upper(first.drug) AS systemic_agent, compact(first.on_date) AS date_systemic
  FROM p LEFT JOIN histology h ON h.diagnosis = p.diagnosis LEFT JOIN mets ON mets.i = p.i LEFT JOIN tumor_stage ON tumor_stage.i = p.i
    LEFT JOIN procedure proc ON proc.i = p.i AND proc.diagnosis = p.diagnosis
    -- Only the first treatment is on file.
    LEFT JOIN (SELECT i, diagnosis, arg_min(drug, on_date) AS drug, min(on_date) AS on_date FROM drug GROUP BY ALL) first ON first.i = p.i AND first.diagnosis = p.diagnosis
  WHERE is_cancer;

CREATE TABLE bsi_study AS FROM (VALUES
  ('ST-01', 'Broad research and AI'), ('ST-02', 'Broad research'), ('ST-03', 'This study only'), ('ST-04', 'Non-profit research')) s(study_id, consent_scope);
CREATE TABLE bsi_subject AS
  SELECT mrn(i) AS mrn, CASE WHEN is_female THEN '2' ELSE '1' END AS sex, compact(birth_date) AS date_of_birth,
         CASE WHEN is_cancer THEN 'Patient' ELSE 'Healthy control' END AS subject_type, compact(dx_date) AS date_enrolled
  FROM p;

-- UDF_101 is the MRN here, UDF_102 the hours from collection to freezer, UDF_103 the tube and
-- UDF_104 whether tissue is tumor (T) or normal tissue from beside it (N). The
-- numbers would differ at another BSI site.
CREATE TABLE draw AS
  SELECT i, diagnosis, d, (dx_date - days(60) + days(rnd(i, 'draw' || d) * 1500))::DATE AS drawn
  FROM p, range(1, 4) t(d) WHERE (d = 1 OR rnd(i, 'draws' || d) < 0.25) AND drawn < today();
-- share: how many of the draws have it. Aliquots are split from the first tube of whole blood; the second is kept whole.
CREATE TABLE kind AS FROM (VALUES
  (1, 'Whole Blood', 1.0, false), (2, 'Plasma', 1.0, true), (3, 'FFPE Block', 1.0, false), (4, 'Buffy Coat', 0.5, true),
  (5, 'Serum', 0.4, false), (6, 'Whole Blood', 0.2, false), (7, 'Bone Marrow', 1.0, false),
  (8, 'Frozen Tissue', 0.4, false), (9, 'FFPE Block', 0.45, false), (10, 'Frozen Tissue', 0.2, false)) m(n, material, share, is_aliquot);
CREATE TABLE bsi_vial AS
  SELECT 'V' || lpad(i::VARCHAR, 6, '0') || '-' || d || '-' || m.n AS vial_id,
         CASE WHEN is_aliquot THEN 'V' || lpad(i::VARCHAR, 6, '0') || '-' || d || '-1' END AS parent_id,
         m.material AS material_type, CASE WHEN is_tissue THEN organ END AS anatomic_site, strftime(drawn, '%d-%b-%Y') AS date_drawn,
         CASE WHEN NOT is_tissue THEN round(0.3 + rnd(i, 'vol' || d || m.n) * 1.5, 1) END AS volume, 'mL' AS volume_unit,
         CASE WHEN NOT is_tissue THEN floor(rnd(i, 'thaw' || d || m.n) ** 2 * 5)::INT END AS thaws,
         CASE WHEN rnd(i, 'status' || d || m.n) < 0.8 THEN 'In' ELSE 'Out' END AS vial_status,
         CASE WHEN m.n = 3 AND rnd(i, 'wes' || d) < 0.25 THEN 'WES' WHEN m.n IN (3, 7) AND rnd(i, 'wes' || d) < 0.6 THEN 'PANEL' END AS genomics,
         CASE WHEN rnd(i, 'study') < 0.33 THEN 'ST-01' WHEN rnd(i, 'study') < 0.5 THEN 'ST-02' WHEN rnd(i, 'study') < 0.667 THEN 'ST-04' ELSE 'ST-03' END AS study_id, mrn(i) AS "UDF_101",
         -- One in ten has no recorded processing time.
         CASE WHEN rnd(i, 'nohours' || d) >= 0.1 THEN round(0.5 + rnd(i, 'hours' || d) ** 2 * 24, 1) END AS "UDF_102",
         CASE WHEN is_tissue THEN NULL WHEN m.material = 'Serum' THEN 'SST' WHEN m.material = 'Bone Marrow' THEN 'HEP' WHEN rnd(i, 'tube' || d) < 0.45 AND drawn >= DATE '2017-01-01' THEN 'STRECK' WHEN rnd(i, 'tube' || d) > 0.92 THEN 'ACD' ELSE 'EDTA' END AS "UDF_103",
         CASE WHEN is_tissue AND rnd(i, 'reviewed' || d || m.n) < 0.95 THEN CASE WHEN m.n IN (9, 10) THEN 'N' ELSE 'T' END END AS "UDF_104"
  FROM draw LEFT JOIN (FROM disease_material WHERE material = 'tissue') t USING (diagnosis) LEFT JOIN (SELECT diagnosis, true AS has_marrow FROM disease_material WHERE material = 'marrow') USING (diagnosis), (SELECT *, material IN ('FFPE Block', 'Frozen Tissue') AS is_tissue FROM kind) m
  WHERE (NOT is_tissue OR organ IS NOT NULL) AND (m.material != 'Bone Marrow' OR has_marrow) AND rnd(i, 'kept' || d || m.n) < share;

CREATE TABLE exports AS SELECT t AS table_name, t || '.csv' AS file_name FROM (VALUES ('registry'), ('bsi_study'), ('bsi_subject'), ('bsi_vial')) e(t);
