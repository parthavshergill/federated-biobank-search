-- Medium cancer center: tumor registry extract plus a BSI-style inventory.
-- Input files are in getvariable('native_dir').

CREATE TEMP MACRO native(name) AS TABLE
  FROM read_csv(getvariable('native_dir') || '/' || name || '.csv', header = true, all_varchar = true);
CREATE TEMP MACRO day(text) AS strptime(text, '%Y%m%d')::DATE;

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

CREATE TEMP TABLE people AS SELECT *, row_number() OVER (ORDER BY mrn) AS person_id FROM native('bsi_subject');
INSERT INTO person (person_id, gender_concept_id, person_source_value, birth_date)
  SELECT person_id, CASE sex WHEN '2' THEN 8532 WHEN '1' THEN 8507 ELSE 0 END, mrn, day(date_of_birth) FROM people;
INSERT INTO observation (observation_id, person_id, observation_concept_id, observation_date)
  SELECT row_number() OVER (), person_id, concept_for('SNOMED', CASE WHEN day(date_enrolled) < day(date_of_birth) + INTERVAL 18 YEAR THEN '102506008' ELSE '102512003' END), day(date_enrolled) FROM people WHERE subject_type = 'Healthy control';

-- Registry topography covers any tumor at that site. Keep malignant ones (behavior 3), and
-- of those in situ (2) only the ductal breast ones. Histology says which kind, where we have a code for it.
CREATE TEMP TABLE tumors AS
  SELECT r.*, row_number() OVER (ORDER BY person_id, date_dx) AS id, person_id, CASE WHEN behavior = '2' THEN concept_for('SNOMED', '109889007') ELSE coalesce(concept_for('SNOMED', k.snomed), m.concept_id) END AS concept_id
  FROM native('registry') r JOIN people USING (mrn)
  LEFT JOIN (VALUES ('C34', '8041', '254632001'), ('C56', '8441', '1259384008'), ('C34', '8140', '254626006'), ('C50', '8500', '408643008'), ('C42', '9861', '91861009'), ('C42', '9732', '109989006'), ('C44', '8720', '93655004'),
             ('C64', '8312', '702391001'), ('C10', '8070', '716659002'), ('C77', '9650', '118599009'), ('C77', '9680', '109969005'), ('C77', '9690', '308121000'),
             ('C77', '9673', '443487006'), ('C42', '9823', '92814006'), ('C42', '9811', '91857003'), ('C42', '9875', '92818009'), ('C42', '9989', '109995007'),
             ('C41', '9180', '307576001'), ('C38', '9050', '109378008'), ('C71', '9440', '393563007'), ('C74', '9500', '432328008'), ('C44', '8247', '253001006'),
             ('C16', '8936', '420120006'), ('C34', '8070', '723301009'),
             ('C34', '8046', '254637007'),
             ('C73', '8345', '255032005'), ('C73', '8260', '255029007'), ('C64', '8960', '302849000'), ('C41', '9260', '307608006'), ('C71', '9470', '443333004'), ('C69', '9510', '370967009'), ('C49', '8910', '302847003'),
             ('C22', '8970', '109843000'), ('C49', '8890', '443719001'), ('C49', '8850', '254829001'), ('C71', '9400', '147101000119108'), ('C71', '9450', '443936004'), ('C44', '9700', '118618005'), ('C77', '9702', '109977009'),
             ('C77', '9699', '447100004'), ('C77', '9687', '118617000'), ('C42', '9761', '190818004'), ('C42', '9940', '118613001'), ('C42', '9945', '127225006'), ('C42', '9866', '110004001'), ('C69', '8720', '1197334002'),
             ('C21', '8070', '363352004'), ('C23', '8140', '363353009'), ('C32', '8070', '363429002'), ('C11', '8072', '187692001'), ('C37', '8580', '444231005'), ('C74', '8370', '255035007'), ('C50', '8520', '278054005')) k(organ, histology, snomed)
    ON k.organ = left(topography, 3) AND k.histology = r.histology
  LEFT JOIN icd10cm_map m ON m.prefix = icd10cm_prefix(left(topography, 3) || '.' || substr(topography, 4))
  WHERE (behavior = '3' AND coalesce(k.snomed, m.prefix) IS NOT NULL) OR (behavior = '2' AND left(topography, 3) = 'C50' AND r.histology = '8500');
INSERT INTO condition_occurrence SELECT id, person_id, concept_id, day(date_dx) FROM tumors;

INSERT INTO drug_exposure
  SELECT row_number() OVER (), person_id, c.concept_id, day(date_started)
  FROM native('treatment') JOIN people USING (mrn) JOIN concept c ON c.domain_id = 'Drug' AND upper(c.concept_name) = agent;

-- When each line of therapy started, how the tumor responded, for each of the line's drugs, and deaths.
CREATE TEMP TABLE lines AS SELECT person_id, line_no, date_started, best_response, date_response, date_progression, c.concept_id AS drug
  FROM native('treatment') JOIN people USING (mrn) JOIN concept c ON c.vocabulary_id = 'RxNorm' AND upper(c.concept_name) = agent;
INSERT INTO observation (observation_id, person_id, observation_concept_id, observation_date, drug_concept_id)
  SELECT -row_number() OVER (), * FROM (
    SELECT person_id, concept_for('SNOMED', code), day(date_started), drug FROM lines JOIN (VALUES ('1', '708255002'), ('2', '708256001'), ('3', '708257005')) t(line_no, code) USING (line_no)
    UNION ALL
    SELECT person_id, concept_for('SNOMED', code), day(date_response), drug FROM lines JOIN (VALUES ('CR', '399056007'), ('PR', '399204005')) t(best_response, code) USING (best_response)
    UNION ALL
    SELECT person_id, concept_for('SNOMED', '1371415000'), day(date_progression), drug FROM lines WHERE date_progression IS NOT NULL
    UNION ALL
    SELECT DISTINCT person_id, concept_for('SNOMED', '419099009'), day(date_of_death), NULL FROM native('registry') JOIN people USING (mrn) WHERE vital_status = '0');

-- Surgery codes mean different things for each part of the body.
INSERT INTO procedure_occurrence
  SELECT id, person_id, concept_for('SNOMED', snomed), day(date_surgery)
  FROM tumors JOIN (VALUES ('C50', '41', '172043006'), ('C18', '30', '23968004'), ('C34', '30', '173171007'),
    ('C16', '40', '53442002'), ('C25', '40', '33149006'), ('C50', '22', '392021009'), ('C53', '40', '236886002'), ('C54', '40', '236886002'), ('C56', '25', '83152002'),
    ('C61', '50', '90470006'), ('C64', '40', '108022006'), ('C73', '50', '13619001'), ('C67', '50', '108034003'), ('C62', '30', '120001005'), ('C64', '30', '81516001'), ('C15', '30', '45900003'), ('C22', '30', '107963000'), ('C23', '30', '38102005'), ('C71', '30', '25353009')) t(organ, code, snomed)
    ON organ = left(topography, 3) AND code = surgery_code
  UNION ALL
  SELECT id, person_id, concept_for('SNOMED', '234336002'), day(date_surgery) FROM tumors WHERE transplant_code = '10'
  UNION ALL
  SELECT -id, person_id, concept_for('SNOMED', '1287742003'), day(date_radiation) FROM tumors WHERE date_radiation IS NOT NULL
  UNION ALL
  SELECT -1000000000 - id, person_id, concept_for('SNOMED', '367336001'), day(date_chemo) FROM tumors WHERE date_chemo IS NOT NULL;

-- Metastatic at diagnosis, or the first distant recurrence. A recurrence with an
-- unknown day (YYYYMM) can't be placed before or after a specimen, so it is left out.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
  SELECT id, person_id, concept_for('SNOMED', '399409002'),
         CASE WHEN mets_at_dx = '1' THEN day(date_dx) ELSE day(date_distant_recurrence) END, NULL, NULL
  FROM tumors WHERE behavior = '3' AND (mets_at_dx = '1' OR length(date_distant_recurrence) = 8);
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
  SELECT -1000000000 - id, person_id, concept_for('SNOMED', code), day(date_dx), NULL, NULL
  FROM tumors JOIN (VALUES ('1', '13104003'), ('2', '60333009'), ('3', '50283003'), ('4', '2640006')) t(stage_group, code) USING (stage_group);
-- Grade 1 to 4, 9 unknown. HER2 low is 1 or empty.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date)
  SELECT -3000000000 - row_number() OVER (), person_id, concept_for('SNOMED', code), day(date_dx) FROM (
    SELECT person_id, date_dx, code FROM tumors JOIN (VALUES ('1', '1228848004'), ('2', '1228850007'), ('3', '1228851006'), ('4', '1228852004')) t(grade_group, code) USING (grade_group)
    UNION ALL SELECT person_id, date_dx, code FROM tumors JOIN (VALUES ('1', '860742008'), ('2', '860743003'), ('3', '860744009'), ('4', '860745005'), ('5', '860746006')) t(gleason_grade_group, code) USING (gleason_grade_group)
    UNION ALL SELECT person_id, date_dx, '1381317004' FROM tumors WHERE her2_low = '1');
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number)
  SELECT -4000000000 - row_number() OVER (), person_id, concept_for('LOINC', loinc), day(reported), value::DOUBLE FROM (
    SELECT person_id, '35266-6' AS loinc, date_dx AS reported, gleason_score AS value FROM tumors WHERE gleason_score IS NOT NULL
    UNION ALL SELECT person_id, loinc, date_reported, value FROM native('pathology_score') JOIN people USING (mrn) JOIN (VALUES ('PDL1 TPS', '105304-0'), ('KI67 PCT', '29593-1'), ('TMB', '94076-7')) t(score, loinc) USING (score));
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_concept_id)
  SELECT -5000000000 - row_number() OVER (), person_id, concept_for('ClinVar', variant), day(date_reported), concept_for('LOINC', 'LA6576-8')
  FROM native('hotspot') JOIN people USING (mrn) JOIN (VALUES
    ('KRAS G12C', '12578'), ('KRAS G12D', '12582'), ('KRAS G12V', '12583'), ('KRAS G12R', '12579'), ('KRAS G13D', '12580'), ('KRAS Q61H', '177881'), ('EGFR L858R', '16609'), ('EGFR T790M', '16613'), ('EGFR EX19DEL', '163343'),
    ('BRAF V600K', '375941'), ('NRAS Q61R', '13900'), ('NRAS Q61K', '73058'), ('PIK3CA H1047R', '13652'), ('PIK3CA E545K', '13655'), ('PIK3CA E542K', '31944'), ('IDH1 R132H', '156444'), ('IDH2 R140Q', '14716'), ('IDH2 R172K', '375987'),
    ('RET M918T', '13919')) t(name, variant) USING (name);
-- Tumor marker summaries: 1 positive, 0 negative, 9 unknown.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
  SELECT -row_number() OVER (ORDER BY id, loinc), person_id, concept_for('LOINC', loinc), day(date_dx), NULL,
         concept_for('LOINC', CASE summary WHEN '1' THEN 'LA6576-8' ELSE 'LA6577-6' END)
  FROM (SELECT id, person_id, date_dx, unnest(['16112-5', '16113-3', '85319-2']) AS loinc, unnest([er_summary, pr_summary, her2_summary]) AS summary FROM tumors)
  WHERE summary IN ('0', '1');
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
  SELECT -2000000000 - row_number() OVER (ORDER BY person_id, loinc), person_id, concept_for('LOINC', loinc), day(date_reported), NULL, concept_for('LOINC', CASE result WHEN 'DETECTED' THEN 'LA6576-8' WHEN 'NOT DETECTED' THEN 'LA6577-6' END)
  FROM native('molecular') JOIN people USING (mrn)
  JOIN (VALUES ('FLT3 D835', '92843-2'), ('IDH1 MUT', '100022-3'), ('IDH2 MUT', '100023-1'), ('P16 IHC', '49556-4'), ('ABL1 KD MUT', '55135-8'), ('EGFR MUT', '21665-5'), ('KRAS MUT', '21702-6'), ('ALK FISH', '78205-2'), ('ROS1 MUT', '102038-7'), ('BRAF V600E', '58415-1'), ('BRCA1 MUT', '21636-6'),
               ('BRCA2 MUT', '38530-2'), ('PIK3CA MUT', '60033-8'), ('TP53 MUT', '21739-8'), ('PD-L1 IHC', '83052-1'), ('MSI IHC', '62862-8'), ('HER2 TISSUE IHC', '18474-7'),
               ('RET FUSION', '90927-5'), ('MET AMP', '90926-7'), ('MET MUT', '100026-4'), ('NTRK FUSION', '93813-4'), ('ESR1 MUT', '104295-1'), ('ATM MUT', '21624-2'), ('NRAS MUT', '21719-0'), ('BRAF MUT', '58483-9'), ('FGFR2 FUSION', '95784-5'),
               ('FGFR3 MUT', '21676-2'), ('NPM1 MUT', '54448-6'), ('KIT EX11', '77171-7'), ('PDGFRA MUT', '104293-6'), ('FRA IHC', '105010-3'), ('MGMT METH', '60252-4'), ('MYCN AMP', '93796-1'), ('KI-67 IHC', '33055-5'), ('AR IHC', '49457-5'),
               ('MYD88 MUT', '96969-1'), ('PML-RARA', '21551-7'), ('APC MUT', '20990-8'), ('MLH1 MUT', '41086-0'), ('MSH2 MUT', '41084-5'), ('RB1 MUT', '21731-5'), ('RET MUT', '21733-1')) t(test, loinc) USING (test);

-- UDF_101 holds the MRN at this site, UDF_102 the hours from collection to freezer, UDF_103 the tube, UDF_104 tumor or normal,
-- UDF_105 primary or metastasis, UDF_106 the percentage of tumor cells and UDF_107 the RNA integrity number.
CREATE TEMP TABLE vials AS
  SELECT v.*, p.person_id, s.consent_scope, row_number() OVER (ORDER BY vial_id) AS specimen_id
  FROM native('bsi_vial') v JOIN people p ON p.mrn = v."UDF_101" JOIN native('bsi_study') s USING (study_id);
INSERT INTO specimen (specimen_id, person_id, specimen_concept_id, specimen_date, anatomic_site_concept_id, specimen_source_id)
  SELECT specimen_id, person_id, concept_for('SNOMED', t.code), strptime(date_drawn, '%d-%b-%Y')::DATE, concept_for('SNOMED', o.code), vial_id
  FROM vials
  LEFT JOIN (VALUES ('Whole Blood', '258580003'), ('Plasma', '119361006'), ('Serum', '119364003'), ('Buffy Coat', '258587000'),
                    ('Bone Marrow', '119359002'), ('FFPE Block', '441652008'), ('Frozen Tissue', '119376003')) t(material_type, code) USING (material_type)
  LEFT JOIN (VALUES ('breast', '76752008'), ('lung', '39607008'), ('colon', '71854001'), ('prostate', '41216001'),
                    ('pancreas', '15776009'), ('ovary', '15497006'), ('skin', '39937001'), ('brain', '12738006'), ('kidney', '64033007'), ('liver', '10200004'),
                    ('bladder', '89837001'), ('stomach', '69695003'), ('esophagus', '32849002'), ('oropharynx', '31389004'), ('thyroid', '69748006'), ('cervix', '71252005'),
               ('uterus', '35039007'), ('rectum', '34402009'), ('testis', '40689003'), ('lymph node', '59441001'), ('muscle', '71616004'), ('bone', '272673000'), ('adrenal', '23451007'),
               ('adipose', '55603005'), ('bile duct', '28273000'), ('endometrium', '2739003'), ('eye', '81745001'), ('fallopian tube', '31435000'), ('gallbladder', '28231008'), ('larynx', '4596009'), ('nose', '45206002'), ('thymus', '9875009'), ('mouth', '74262004'), ('small intestine', '30315005')) o(anatomic_site, code) USING (anatomic_site);

INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, volume_ml, freeze_thaw_cycles, hours_to_processing, tube_type, preservation, tissue_status, tumor_origin, tumor_percent, rna_integrity)
  SELECT v.specimen_id, parent.specimen_id, v.vial_status = 'In', v.volume::DOUBLE, v.thaws::INTEGER, v."UDF_102"::DOUBLE,
         CASE v."UDF_103" WHEN 'EDTA' THEN 'edta' WHEN 'STRECK' THEN 'cfdna-stabilizer' WHEN 'ACD' THEN 'acid-citrate-dextrose' WHEN 'SST' THEN 'serum-separator' WHEN 'HEP' THEN 'heparin' END,
         CASE WHEN v.material_type = 'FFPE Block' THEN 'formalin-fixed' ELSE 'frozen' END,
         CASE WHEN v."UDF_104" IS NULL THEN NULL WHEN v."UDF_104" = 'T' THEN 'tumor' WHEN v."UDF_104" = 'N' THEN 'normal-adjacent' ELSE error('unknown UDF_104: ' || v."UDF_104") END,
         CASE v."UDF_105" WHEN 'P' THEN 'primary' WHEN 'M' THEN 'metastasis' END, v."UDF_106"::DOUBLE, v."UDF_107"::DOUBLE
  FROM vials v LEFT JOIN vials parent ON parent.vial_id = v.parent_id;

INSERT INTO specimen_analysis
  SELECT specimen_id, analysis FROM vials JOIN (VALUES ('WES', 'whole-exome-sequencing'), ('PANEL', 'targeted-sequencing')) t(genomics, analysis) USING (genomics);

-- Vials collected for a single study can't be offered to anyone else. A scope we don't know
-- gives no basis, which stops the build.
INSERT INTO specimen_consent
  SELECT specimen_id, CASE WHEN consent_scope IN ('Broad research and AI', 'Broad research', 'Non-profit research', 'This study only')
    THEN 'study consent: ' || lower(consent_scope) END, DATE '2026-12-01' FROM vials;
INSERT INTO specimen_permitted_use
  SELECT specimen_id, permitted_use FROM vials JOIN (VALUES
    ('Non-profit research', 'academic-research'), ('Non-profit research', 'genetic-research'),
    ('Broad research', 'academic-research'), ('Broad research', 'commercial-research'), ('Broad research', 'genetic-research'),
    ('Broad research and AI', 'academic-research'), ('Broad research and AI', 'commercial-research'), ('Broad research and AI', 'genetic-research'), ('Broad research and AI', 'ai-training')
  ) u(consent_scope, permitted_use) USING (consent_scope);
