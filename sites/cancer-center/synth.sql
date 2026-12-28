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
  ('melanoma', '8720', 'C449'), ('brain-cancer', '9380', NULL), ('ovarian-cancer', '8380', NULL), ('serous-ovarian-cancer', '8441', NULL),
  ('bladder-cancer', '8120', NULL), ('kidney-cancer', '8312', NULL), ('liver-cancer', '8170', NULL), ('bile-duct-cancer', '8160', NULL), ('stomach-cancer', '8140', NULL),
  ('head-neck-cancer', '8070', NULL), ('thyroid-cancer', '8330', NULL), ('cervical-cancer', '8070', NULL), ('endometrial-cancer', '8380', NULL),
  ('testicular-cancer', '9061', NULL), ('hodgkin-lymphoma', '9650', 'C779'), ('diffuse-large-b-cell-lymphoma', '9680', 'C779'), ('follicular-lymphoma', '9690', 'C779'),
  ('mantle-cell-lymphoma', '9673', 'C779'), ('chronic-lymphocytic-leukemia', '9823', 'C421'), ('acute-lymphoblastic-leukemia', '9811', 'C421'),
  ('chronic-myeloid-leukemia', '9875', 'C421'), ('myelodysplastic-syndrome', '9989', 'C421'), ('soft-tissue-sarcoma', '8800', NULL), ('osteosarcoma', '9180', NULL),
  ('mesothelioma', '9050', 'C384'), ('glioblastoma', '9440', NULL), ('neuroblastoma', '9500', NULL), ('merkel-cell-carcinoma', '8247', 'C449'), ('gist', '8936', 'C169'),
  ('medullary-thyroid-cancer', '8345', NULL), ('papillary-thyroid-cancer', '8260', NULL), ('wilms-tumor', '8960', NULL), ('ewing-sarcoma', '9260', NULL), ('medulloblastoma', '9470', NULL), ('retinoblastoma', '9510', NULL),
  ('rhabdomyosarcoma', '8910', NULL), ('hepatoblastoma', '8970', NULL), ('leiomyosarcoma', '8890', NULL), ('liposarcoma', '8850', NULL), ('astrocytoma', '9400', NULL), ('oligodendroglioma', '9450', NULL),
  ('cutaneous-t-cell-lymphoma', '9700', 'C449'), ('peripheral-t-cell-lymphoma', '9702', 'C779'), ('marginal-zone-lymphoma', '9699', 'C779'), ('burkitt-lymphoma', '9687', 'C779'), ('waldenstrom', '9761', 'C421'),
  ('hairy-cell-leukemia', '9940', 'C421'), ('cmml', '9945', 'C421'), ('acute-promyelocytic-leukemia', '9866', 'C421'), ('uveal-melanoma', '8720', 'C694'), ('anal-cancer', '8070', NULL), ('gallbladder-cancer', '8140', NULL),
  ('laryngeal-cancer', '8070', NULL), ('nasopharyngeal-cancer', '8072', NULL), ('thymoma', '8580', 'C379'), ('adrenocortical-carcinoma', '8370', NULL),
  ('vulvar-cancer', '8070', NULL), ('vaginal-cancer', '8070', NULL), ('penile-cancer', '8070', NULL), ('oral-cancer', '8070', NULL)) h(diagnosis, code, topography);
-- Summary of a tumor marker: 1 positive, 0 negative, 9 unknown.
CREATE MACRO summary(p, test) AS (SELECT CASE WHEN bool_or(is_positive) THEN '1' WHEN count(*) > 0 THEN '0' ELSE '9' END FROM marker WHERE marker.i = p AND loinc = test);
CREATE TABLE registry AS
  SELECT mrn(p.i) AS mrn, coalesce(h.topography, rpad(replace(icd10cm, '.', '')[:4], 4, '9')) AS topography,
         CASE WHEN p.diagnosis = 'breast-cancer' THEN CASE WHEN rnd(p.i, 'lobular') < 0.2 THEN '8520' ELSE '8500' END WHEN p.diagnosis = 'lung-cancer' THEN CASE WHEN rnd(p.i, 'cell type') < 0.3 THEN '8070' WHEN rnd(p.i, 'cell type') < 0.42 THEN '8046' ELSE '8140' END ELSE coalesce(h.code, '8140') END AS histology,
         CASE WHEN p.diagnosis = 'breast-cancer' AND rnd(p.i, 'insitu') < 0.16 THEN '2' ELSE '3' END AS behavior,
         compact(dx_date) AS date_dx,
         -- 1 to 4 for solid tumors, 0 in situ, 8 not applicable, 9 unknown.
         CASE WHEN p.diagnosis = 'breast-cancer' AND rnd(p.i, 'insitu') < 0.16 THEN '0' WHEN tumor_stage.i IS NULL THEN '8' WHEN rnd(p.i, 'unstaged') < 0.06 THEN '9' ELSE stage::VARCHAR END AS stage_group,
         -- 1 to 4, or 9 for unknown. Prostate cancer has a Gleason score instead.
         coalesce(tumor_grade.grade, 9)::VARCHAR AS grade_group, gleason.score AS gleason_score, gleason.grade_group AS gleason_grade_group,
         CASE WHEN mets.on_date = dx_date THEN '1' ELSE '0' END AS mets_at_dx,
         CASE WHEN mets.on_date > dx_date THEN left(compact(mets.on_date), CASE WHEN rnd(p.i, 'noday') < 0.1 THEN 6 ELSE 8 END) END AS date_distant_recurrence, -- day unknown
         CASE WHEN p.diagnosis = 'breast-cancer' THEN summary(p.i, '16112-5') END AS er_summary,
         CASE WHEN p.diagnosis = 'breast-cancer' THEN summary(p.i, '16113-3') END AS pr_summary,
         CASE WHEN p.diagnosis = 'breast-cancer' THEN summary(p.i, '85319-2') END AS her2_summary, CASE WHEN her2_low.i IS NOT NULL THEN '1' END AS her2_low,
         CASE WHEN proc.i IS NULL OR proc.cpt LIKE '3824%' THEN '00' WHEN p.diagnosis = 'breast-cancer' AND proc.cpt = '19303' THEN '41' ELSE coalesce(op.code, '30') END AS surgery_code,
         CASE WHEN proc.cpt LIKE '3824%' THEN '10' ELSE '00' END AS transplant_code, compact(proc.on_date) AS date_surgery,
         compact(radiation.on_date) AS date_radiation, compact(chemo.on_date) AS date_chemo, CASE WHEN death.i IS NULL THEN '1' ELSE '0' END AS vital_status, compact(death.died_on) AS date_of_death
  FROM p LEFT JOIN histology h ON h.diagnosis = p.diagnosis LEFT JOIN mets ON mets.i = p.i LEFT JOIN tumor_stage ON tumor_stage.i = p.i LEFT JOIN tumor_grade ON tumor_grade.i = p.i LEFT JOIN gleason ON gleason.i = p.i LEFT JOIN her2_low ON her2_low.i = p.i
    -- Only the first operation is on file.
    LEFT JOIN (SELECT i, diagnosis, arg_min(cpt, on_date) AS cpt, min(on_date) AS on_date FROM procedure WHERE cpt IN ('19303', '19301', '44140', '32480', '55866', '58661', '58150', '50230', '48150', '43620', '60240', '38240', '38241', '51595', '54530', '50240', '43107', '47120', '47562', '61304') GROUP BY ALL) proc ON proc.i = p.i AND proc.diagnosis = p.diagnosis
    LEFT JOIN (VALUES ('breast-cancer', '19301', '22'), ('prostate-cancer', '55866', '50'), ('ovarian-cancer', '58661', '25'), ('serous-ovarian-cancer', '58661', '25'), ('endometrial-cancer', '58150', '40'),
      ('cervical-cancer', '58150', '40'), ('kidney-cancer', '50230', '40'), ('pancreatic-cancer', '48150', '40'), ('stomach-cancer', '43620', '40'),
      ('thyroid-cancer', '60240', '50'), ('papillary-thyroid-cancer', '60240', '50'), ('medullary-thyroid-cancer', '60240', '50'), ('wilms-tumor', '50230', '40'), ('bladder-cancer', '51595', '50')) op(diagnosis, cpt, code) ON op.diagnosis = p.diagnosis AND op.cpt = proc.cpt
    LEFT JOIN procedure radiation ON radiation.i = p.i AND radiation.diagnosis = p.diagnosis AND radiation.cpt = '77427'
    LEFT JOIN procedure chemo ON chemo.i = p.i AND chemo.diagnosis = p.diagnosis AND chemo.cpt = '96413'
    LEFT JOIN death ON death.i = p.i
  WHERE is_cancer;

-- The clinic's treatment log has a row for each drug in each line of therapy, and what the scans showed.
CREATE TABLE treatment AS
  SELECT mrn(i) AS mrn, line AS line_no, upper(drug) AS agent, compact(t.on_date) AS date_started, upper(left(r.outcome, 1)) || 'R' AS best_response, compact(r.seen_on) AS date_response, compact(x.seen_on) AS date_progression
  FROM treatment_line t JOIN cancer_drug USING (i, line) LEFT JOIN (FROM response WHERE outcome != 'progression') r USING (i, line) LEFT JOIN (FROM response WHERE outcome = 'progression') x USING (i, line);
-- The molecular lab's reports, by the name of the test.
CREATE TABLE molecular AS
  SELECT mrn(i) AS mrn, test, CASE WHEN is_positive THEN 'DETECTED' ELSE 'NOT DETECTED' END AS result, compact(on_date) AS date_reported
  FROM marker JOIN (VALUES ('92843-2', 'FLT3 D835'), ('100022-3', 'IDH1 MUT'), ('100023-1', 'IDH2 MUT'), ('49556-4', 'P16 IHC'), ('55135-8', 'ABL1 KD MUT'), ('21665-5', 'EGFR MUT'), ('21702-6', 'KRAS MUT'), ('78205-2', 'ALK FISH'), ('102038-7', 'ROS1 MUT'), ('58415-1', 'BRAF V600E'), ('21636-6', 'BRCA1 MUT'),
               ('38530-2', 'BRCA2 MUT'), ('60033-8', 'PIK3CA MUT'), ('21739-8', 'TP53 MUT'), ('83052-1', 'PD-L1 IHC'), ('62862-8', 'MSI IHC'), ('18474-7', 'HER2 TISSUE IHC'),
               ('90927-5', 'RET FUSION'), ('90926-7', 'MET AMP'), ('100026-4', 'MET MUT'), ('93813-4', 'NTRK FUSION'), ('104295-1', 'ESR1 MUT'), ('21624-2', 'ATM MUT'), ('21719-0', 'NRAS MUT'), ('58483-9', 'BRAF MUT'), ('95784-5', 'FGFR2 FUSION'),
               ('21676-2', 'FGFR3 MUT'), ('54448-6', 'NPM1 MUT'), ('77171-7', 'KIT EX11'), ('104293-6', 'PDGFRA MUT'), ('105010-3', 'FRA IHC'), ('60252-4', 'MGMT METH'), ('93796-1', 'MYCN AMP'), ('33055-5', 'KI-67 IHC'), ('49457-5', 'AR IHC'),
               ('96969-1', 'MYD88 MUT'), ('21551-7', 'PML-RARA'), ('20990-8', 'APC MUT'), ('41086-0', 'MLH1 MUT'), ('41084-5', 'MSH2 MUT'), ('21731-5', 'RB1 MUT'), ('21733-1', 'RET MUT')) n(loinc, test) USING (loinc);
-- Its panel tells apart the common mutations of a few genes, by name.
CREATE TABLE hotspot AS
  SELECT mrn(i) AS mrn, name, compact(on_date) AS date_reported FROM variant JOIN (VALUES
    ('12578', 'KRAS G12C'), ('12582', 'KRAS G12D'), ('12583', 'KRAS G12V'), ('12579', 'KRAS G12R'), ('12580', 'KRAS G13D'), ('177881', 'KRAS Q61H'), ('16609', 'EGFR L858R'), ('16613', 'EGFR T790M'), ('163343', 'EGFR EX19DEL'),
    ('375941', 'BRAF V600K'), ('13900', 'NRAS Q61R'), ('73058', 'NRAS Q61K'), ('13652', 'PIK3CA H1047R'), ('13655', 'PIK3CA E545K'), ('31944', 'PIK3CA E542K'), ('156444', 'IDH1 R132H'), ('14716', 'IDH2 R140Q'), ('375987', 'IDH2 R172K'),
    ('13919', 'RET M918T')) n(variant, name) USING (variant);
-- Pathology scores that are numbers.
CREATE TABLE pathology_score AS
  SELECT mrn(i) AS mrn, score, value, compact(on_date) AS date_reported FROM lab JOIN (VALUES ('105304-0', 'PDL1 TPS'), ('29593-1', 'KI67 PCT'), ('94076-7', 'TMB')) n(loinc, score) USING (loinc);

CREATE TABLE bsi_study AS FROM (VALUES
  ('ST-01', 'Broad research and AI'), ('ST-02', 'Broad research'), ('ST-03', 'This study only'), ('ST-04', 'Non-profit research')) s(study_id, consent_scope);
CREATE TABLE bsi_subject AS
  SELECT mrn(i) AS mrn, CASE WHEN is_female THEN '2' ELSE '1' END AS sex, compact(birth_date) AS date_of_birth,
         CASE WHEN is_cancer THEN 'Patient' ELSE 'Healthy control' END AS subject_type, compact(dx_date) AS date_enrolled
  FROM p;

-- UDF_101 is the MRN here, UDF_102 the hours from collection to freezer, UDF_103 the tube and
-- UDF_104 whether tissue is tumor (T) or normal tissue from beside it (N). UDF_105 is P for the primary tumor and
-- M for a metastasis, UDF_106 the percentage of tumor cells and UDF_107 the RNA integrity number of tissue. The
-- numbers would differ at another BSI site.
CREATE TABLE draw AS
  SELECT i, diagnosis, d, (dx_date - days(60) + days(rnd(i, 'draw' || d) * 1500))::DATE AS drawn
  FROM p LEFT JOIN death USING (i), range(1, 4) t(d) WHERE (d = 1 OR rnd(i, 'draws' || d) < 0.25) AND drawn >= birth_date AND drawn < coalesce(death.died_on, today());
-- share: how many of the draws have it. Aliquots are split from the first tube of whole blood; the second is kept whole.
CREATE TABLE kind AS FROM (VALUES
  (1, 'Whole Blood', 1.0, false), (2, 'Plasma', 1.0, true), (3, 'FFPE Block', 1.0, false), (4, 'Buffy Coat', 0.5, true),
  (5, 'Serum', 0.4, false), (6, 'Whole Blood', 0.2, false), (7, 'Bone Marrow', 1.0, false),
  (8, 'Frozen Tissue', 0.4, false), (9, 'FFPE Block', 0.45, false), (10, 'Frozen Tissue', 0.2, false)) m(n, material, share, is_aliquot);
CREATE TABLE bsi_vial AS
  SELECT 'V' || lpad(i::VARCHAR, 6, '0') || '-' || d || '-' || m.n AS vial_id,
         CASE WHEN is_aliquot THEN 'V' || lpad(i::VARCHAR, 6, '0') || '-' || d || '-1' END AS parent_id,
         m.material AS material_type, CASE WHEN is_tissue THEN organ END AS anatomic_site, strftime(CASE WHEN is_tissue AND d = 1 THEN coalesce(CASE WHEN m.n = 3 THEN biopsied_on ELSE operated_on END, drawn) ELSE drawn END, '%d-%b-%Y') AS date_drawn,
         CASE WHEN NOT is_tissue THEN round(0.3 + rnd(i, 'vol' || d || m.n) * 1.5, 1) END AS volume, 'mL' AS volume_unit,
         CASE WHEN NOT is_tissue THEN floor(rnd(i, 'thaw' || d || m.n) ** 2 * 5)::INT END AS thaws,
         CASE WHEN rnd(i, 'status' || d || m.n) < 0.8 THEN 'In' ELSE 'Out' END AS vial_status,
         CASE WHEN m.n = 3 AND rnd(i, 'wes' || d) < 0.25 THEN 'WES' WHEN m.n IN (3, 7) AND rnd(i, 'wes' || d) < 0.6 THEN 'PANEL' END AS genomics,
         CASE WHEN rnd(i, 'study') < 0.33 THEN 'ST-01' WHEN rnd(i, 'study') < 0.5 THEN 'ST-02' WHEN rnd(i, 'study') < 0.667 THEN 'ST-04' ELSE 'ST-03' END AS study_id, mrn(i) AS "UDF_101",
         -- One in ten has no recorded processing time.
         CASE WHEN rnd(i, 'nohours' || d) >= 0.1 THEN round(0.5 + rnd(i, 'hours' || d) ** 2 * 24, 1) END AS "UDF_102",
         CASE WHEN is_tissue THEN NULL WHEN m.material = 'Serum' THEN 'SST' WHEN m.material = 'Bone Marrow' THEN 'HEP' WHEN rnd(i, 'tube' || d) < 0.45 AND drawn >= DATE '2017-01-01' THEN 'STRECK' WHEN rnd(i, 'tube' || d) > 0.92 THEN 'ACD' ELSE 'EDTA' END AS "UDF_103",
         CASE WHEN is_tissue AND rnd(i, 'reviewed' || d || m.n) < 0.95 THEN CASE WHEN m.n IN (9, 10) THEN 'N' ELSE 'T' END END AS "UDF_104",
         CASE WHEN "UDF_104" = 'T' THEN CASE d WHEN 9 THEN 'M' ELSE 'P' END END AS "UDF_105",
         CASE WHEN "UDF_104" = 'T' AND rnd(i, 'tumor content seen' || d || m.n) < 0.85 THEN 5 * (3 + (rnd(i, 'tumor content' || d || m.n) ** 0.7 * 16)::INT) END AS "UDF_106",
         -- Fixing tissue in formalin breaks RNA.
         CASE WHEN is_tissue AND rnd(i, 'rin seen' || d || m.n) < 0.8 THEN round(CASE m.material WHEN 'Frozen Tissue' THEN 5 + rnd(i, 'rin' || d || m.n) * 4.6 ELSE 1.6 + rnd(i, 'rin' || d || m.n) * 3 END, 1) END AS "UDF_107"
  FROM (SELECT i, diagnosis, d, drawn, organs[1 + floor(rnd(i, 'organ') * len(organs))::INT] AS organ
        FROM draw LEFT JOIN (SELECT diagnosis, list(organ ORDER BY organ) AS organs FROM disease_material WHERE material = 'tissue' GROUP BY diagnosis) USING (diagnosis)
        UNION ALL -- a biopsy of the first metastasis, for one person in three
        SELECT i, diagnosis, 9, (on_date + days(rnd(i, 'metastasis biopsy') * 21))::DATE AS taken_on, site
        FROM mets JOIN (SELECT i, diagnosis FROM p) USING (i) LEFT JOIN death USING (i) WHERE rnd(i, 'biopsied metastasis') < 0.35 AND taken_on < coalesce(died_on, today()))
    LEFT JOIN (SELECT i, organ, min(on_date) AS biopsied_on, max(on_date) AS operated_on FROM procedure JOIN procedure_tissue USING (snomed) WHERE on_date >= DATE '2012-06-01' GROUP BY ALL) USING (i, organ) LEFT JOIN (SELECT diagnosis, true AS has_marrow FROM disease_material WHERE material = 'marrow') USING (diagnosis), (SELECT *, material IN ('FFPE Block', 'Frozen Tissue') AS is_tissue FROM kind) m
  WHERE (NOT is_tissue OR organ IS NOT NULL) AND (d < 9 OR m.n IN (3, 8)) AND (m.material != 'Bone Marrow' OR has_marrow) AND rnd(i, 'kept' || d || m.n) < share;

CREATE TABLE exports AS SELECT t AS table_name, t || '.csv' AS file_name FROM (VALUES ('registry'), ('treatment'), ('molecular'), ('hotspot'), ('pathology_score'), ('bsi_study'), ('bsi_subject'), ('bsi_vial')) e(t);
