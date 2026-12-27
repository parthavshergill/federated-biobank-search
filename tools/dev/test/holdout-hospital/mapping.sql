-- A veterans' hospital: one long table of clinical entries under local codes, and a vial list.
-- Input files are in getvariable('native_dir').
CREATE TEMP MACRO native_csv(name) AS TABLE FROM read_csv(getvariable('native_dir') || '/' || name || '.csv', header = true, all_varchar = true);
CREATE TEMP MACRO day(vista) AS strptime((vista::BIGINT + 17000000)::VARCHAR, '%Y%m%d')::DATE;

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

-- Registrations of one person share an enterprise id.
CREATE TEMP TABLE people AS
  SELECT dense_rank() OVER (ORDER BY enterprise_id) AS person_id, * FROM native_csv('veteran');
INSERT INTO person (person_id, gender_concept_id, person_source_value, birth_date)
  SELECT person_id, any_value(CASE sex WHEN 'M' THEN 8507 WHEN 'F' THEN 8532 ELSE 0 END), enterprise_id, any_value(day(dob)) FROM people GROUP BY person_id, enterprise_id;

-- Codes with no standard counterpart here, such as PTSD and insulin, are left out.
CREATE TEMP TABLE entry AS
  SELECT row_number() OVER (ORDER BY person_id, kind, local_code, on_date, result) AS id, person_id, kind, concept_for(vocabulary, code) AS concept_id, day(on_date) AS on_date,
         TRY_CAST(result AS DOUBLE) * factor AS value
  FROM read_parquet(getvariable('native_dir') || '/clinical.parquet') c JOIN people ON people.ien = c.ien::VARCHAR
  JOIN (VALUES
    ('DX', 'DIABETES NOS', 'SNOMED', '73211009', NULL), ('DX', 'HTN', 'SNOMED', '38341003', NULL), ('DX', 'CHF', 'SNOMED', '84114007', NULL),
    ('DX', 'CKD', 'SNOMED', '709044004', NULL), ('DX', 'COPD', 'SNOMED', '13645005', NULL), ('DX', 'CANCER NOS', 'SNOMED', '363346000', NULL),
    ('DX', 'PARKINSONS', 'SNOMED', '49049000', NULL), ('DX', 'ALZHEIMERS', 'SNOMED', '26929004', NULL), ('DX', 'RHEUM ARTH', 'SNOMED', '69896004', NULL),
    ('RX', 'METFORMIN HCL', 'RxNorm', '6809', NULL), ('RX', 'ATORVASTATIN CA', 'RxNorm', '83367', NULL), ('RX', 'CARBIDOPA/LEVODOPA', 'RxNorm', '6375', NULL),
    ('PX', 'RENAL TRANSPLANT', 'SNOMED', '70536003', NULL), ('HF', 'HEALTHY VOLUNTEER', 'SNOMED', '102512003', NULL),
    ('LAB', 'A1C', 'LOINC', '4548-4', 100), ('LAB', 'LDL-C', 'LOINC', '13457-7', 38.67), ('LAB', 'GFR-E', 'LOINC', '98979-8', 1)
  ) m(kind, local_code, vocabulary, code, factor) USING (kind, local_code);
INSERT INTO condition_occurrence (condition_occurrence_id, person_id, condition_concept_id, condition_start_date)
  SELECT id, person_id, concept_id, on_date FROM entry WHERE kind = 'DX';
INSERT INTO drug_exposure (drug_exposure_id, person_id, drug_concept_id, drug_exposure_start_date)
  SELECT id, person_id, concept_id, on_date FROM entry WHERE kind = 'RX';
INSERT INTO procedure_occurrence (procedure_occurrence_id, person_id, procedure_concept_id, procedure_date)
  SELECT id, person_id, concept_id, on_date FROM entry WHERE kind = 'PX';
INSERT INTO observation (observation_id, person_id, observation_concept_id, observation_date)
  SELECT id, person_id, concept_id, on_date FROM entry WHERE kind = 'HF';
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number)
  SELECT id, person_id, concept_id, on_date, value FROM entry WHERE kind = 'LAB' AND value IS NOT NULL;

CREATE TEMP TABLE vials AS
  SELECT v.*, person_id, enterprise_id, row_number() OVER (ORDER BY vial_no) AS specimen_id FROM native_csv('vial') v JOIN people USING (ien);
INSERT INTO specimen (specimen_id, person_id, specimen_concept_id, specimen_date, specimen_source_id)
  SELECT specimen_id, person_id, concept_for('SNOMED', code), day(drawn), vial_no
  FROM vials JOIN (VALUES ('WB', '258580003'), ('PL', '119361006'), ('SE', '119364003'), ('BC', '258587000'), ('UR', '122575003'), ('ST', '119339001'),
                          ('CSF', '258450006'), ('TIS', '119376003'), ('UNLABELLED', '123038009')) t(contents, code) USING (contents);
INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, volume_ml, freeze_thaw_cycles, tube_type, preservation, tissue_status)
  SELECT v.specimen_id, mother.specimen_id, v.in_stock = '1', v.ml::DOUBLE, v.thaws::INTEGER,
         CASE cap WHEN 'LAV' THEN 'edta' WHEN 'GRN' THEN 'heparin' WHEN 'BLU' THEN 'citrate' WHEN 'RED' THEN 'clot-activator' END,
         CASE stored WHEN 'MINUS 80' THEN 'frozen' WHEN 'LN2' THEN 'frozen' WHEN 'BLOCK' THEN 'formalin-fixed' WHEN 'CARD' THEN 'dried' END,
         CASE piece WHEN 'T' THEN 'tumor' WHEN 'NL ADJ' THEN 'normal-adjacent' WHEN 'DZ' THEN 'affected' END
  FROM vials v JOIN native_csv('label') USING (vial_no) LEFT JOIN vials mother ON mother.vial_no = v.split_from;
-- An answer with letters we don't know gives no basis, which stops the build.
CREATE TEMP TABLE form AS SELECT enterprise_id, arg_max(answer, signed::BIGINT) AS answer FROM native_csv('permission') GROUP BY 1;
INSERT INTO specimen_consent (specimen_id, basis, checked_on)
  SELECT specimen_id, CASE WHEN answer = 'NONE' OR regexp_full_match(answer, '[UCDM]+') THEN 'latest signed form' END, DATE '2026-12-01' FROM vials JOIN form USING (enterprise_id);
INSERT INTO specimen_permitted_use (specimen_id, permitted_use)
  SELECT specimen_id, permitted_use FROM vials JOIN form USING (enterprise_id)
  JOIN (VALUES ('U', 'academic-research'), ('C', 'commercial-research'), ('D', 'genetic-research'), ('M', 'ai-training')) u(letter, permitted_use)
    ON answer != 'NONE' AND contains(answer, letter);
