-- Medium regional network: FHIR R4 bulk export plus a flat inventory file.
-- Input files are in getvariable('native_dir').

CREATE TEMP MACRO patient_id(subject) AS replace(subject.reference, 'Patient/', '');
CREATE TEMP MACRO code_in(concept, s) AS list_filter(concept.coding, lambda c: c.system = s)[1].code;
-- FHIR dates may be a bare year or month. The event still counts then, from the
-- first day of that period.
CREATE TEMP MACRO first_day(fhir_date) AS CAST(left(fhir_date || '-01-01', 10) AS DATE);

CREATE TEMP TABLE src_patient AS
  FROM read_json(getvariable('native_dir') || '/Patient.ndjson', columns = {id: 'VARCHAR', gender: 'VARCHAR', "birthDate": 'VARCHAR', "deceasedDateTime": 'VARCHAR'});
CREATE TEMP TABLE src_condition AS
  SELECT patient_id(subject) AS patient, code_in(code, 'http://snomed.info/sct') AS snomed, "onsetDateTime" AS onset
  FROM read_json(getvariable('native_dir') || '/Condition.ndjson', columns = {
    subject: 'STRUCT(reference VARCHAR)',
    code: 'STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[])',
    "verificationStatus": 'STRUCT(coding STRUCT(code VARCHAR)[])',
    "onsetDateTime": 'VARCHAR'})
  WHERE "verificationStatus".coding[1].code != 'entered-in-error';
CREATE TEMP TABLE src_inventory AS
  FROM read_csv(getvariable('native_dir') || '/inventory.csv', header = true, all_varchar = true);

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

CREATE TEMP TABLE people AS SELECT *, row_number() OVER (ORDER BY id) AS person_id FROM src_patient;
INSERT INTO person (person_id, gender_concept_id, person_source_value, birth_date)
  SELECT person_id, CASE gender WHEN 'female' THEN 8532 WHEN 'male' THEN 8507 ELSE 0 END, id, TRY_CAST("birthDate" AS DATE) FROM people;

CREATE TEMP TABLE secondary_cancer AS FROM (VALUES ('94222008'), ('94381002'), ('94391008'), ('94225005')) s(snomed);

INSERT INTO condition_occurrence
  SELECT row_number() OVER (ORDER BY person_id, onset), person_id, c.concept_id, first_day(onset)
  FROM src_condition JOIN people ON id = patient
  JOIN concept c ON c.domain_id = 'Condition' AND c.vocabulary_id = 'SNOMED' AND c.concept_code = snomed;

INSERT INTO observation (observation_id, person_id, observation_concept_id, observation_date)
  SELECT row_number() OVER (), * FROM (
    SELECT person_id, c.concept_id, first_day(onset) FROM src_condition JOIN people ON id = patient
    JOIN concept c ON c.domain_id = 'Observation' AND c.vocabulary_id = 'SNOMED' AND c.concept_code = snomed
    UNION ALL
    SELECT person_id, concept_for('SNOMED', '419099009'), first_day("deceasedDateTime") FROM people WHERE "deceasedDateTime" IS NOT NULL
    UNION ALL -- smoking and exercise
    SELECT person_id, concept_for('SNOMED', code_in("valueCodeableConcept", 'http://snomed.info/sct')), first_day("effectiveDateTime")
    FROM read_json(getvariable('native_dir') || '/Observation.ndjson', columns = {
      subject: 'STRUCT(reference VARCHAR)', code: 'STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[])', "effectiveDateTime": 'VARCHAR', "valueCodeableConcept": 'STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[])'})
    JOIN people ON id = patient_id(subject) WHERE code_in(code, 'http://loinc.org') IN ('72166-2', '73985-4'));

INSERT INTO drug_exposure
  SELECT row_number() OVER (), person_id, c.concept_id, first_day("authoredOn")
  FROM read_json(getvariable('native_dir') || '/MedicationRequest.ndjson', columns = {
    subject: 'STRUCT(reference VARCHAR)', "medicationCodeableConcept": 'STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[])', "authoredOn": 'VARCHAR'})
  JOIN people ON id = patient_id(subject)
  JOIN concept c ON c.vocabulary_id = 'RxNorm' AND c.concept_code = code_in("medicationCodeableConcept", 'http://www.nlm.nih.gov/research/umls/rxnorm');

INSERT INTO procedure_occurrence
  SELECT row_number() OVER (), person_id, c.concept_id, first_day("performedDateTime")
  FROM read_json(getvariable('native_dir') || '/Procedure.ndjson', columns = {
    subject: 'STRUCT(reference VARCHAR)', code: 'STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[])', "performedDateTime": 'VARCHAR'})
  JOIN people ON id = patient_id(subject)
  JOIN concept c ON c.domain_id = 'Procedure' AND c.vocabulary_id = 'SNOMED' AND c.concept_code = code_in(code, 'http://snomed.info/sct');

-- Numbers go in only in the store's unit. CRP comes in mg/dL and is converted;
-- anything else in an unexpected unit is left out.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, range_low, range_high)
  SELECT row_number() OVER (), person_id, c.concept_id, first_day("effectiveDateTime"), "valueQuantity".value * scale, "referenceRange"[1].low.value * scale, "referenceRange"[1].high.value * scale
  FROM read_json(getvariable('native_dir') || '/Observation.ndjson', columns = {
    subject: 'STRUCT(reference VARCHAR)', code: 'STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[])', "effectiveDateTime": 'VARCHAR',
    "valueQuantity": 'STRUCT("value" DOUBLE, code VARCHAR)', "referenceRange": 'STRUCT(low STRUCT("value" DOUBLE), high STRUCT("value" DOUBLE))[]'})
  JOIN people ON id = patient_id(subject)
  JOIN concept c ON c.domain_id = 'Measurement' AND c.vocabulary_id = 'LOINC' AND c.concept_code = code_in(code, 'http://loinc.org')
  JOIN measurement_unit u ON u.measurement_concept_id = c.concept_id, LATERAL (SELECT CASE WHEN u.unit = 'mg/L' AND "valueQuantity".code = 'mg/dL' THEN 10 ELSE 1 END AS scale)
  WHERE "valueQuantity".code = u.unit OR (u.unit = 'mg/L' AND "valueQuantity".code = 'mg/dL');

-- A metastasis with only a year can't be placed before or after a specimen. If
-- any of a patient's records is like that, their first metastasis is unknown,
-- so the patient gets no date at all rather than a wrong one.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
  SELECT -row_number() OVER (ORDER BY person_id), person_id, concept_for('SNOMED', '399409002'),
         min(TRY_CAST(left(onset, 10) AS DATE)), NULL, NULL
  FROM src_condition JOIN secondary_cancer USING (snomed) JOIN people ON id = patient
  GROUP BY person_id
  HAVING bool_and(length(onset) >= 10);

-- The inventory records no lineage, volume or handling, so every row stands alone.
CREATE TEMP TABLE items AS
  SELECT i.*, p.person_id, row_number() OVER (ORDER BY barcode) AS specimen_id
  FROM src_inventory i JOIN people p ON p.id = i.patient_ref;
INSERT INTO specimen (specimen_id, person_id, specimen_concept_id, specimen_date, specimen_source_id)
  SELECT specimen_id, person_id, concept_for('SNOMED', t.code), strptime(collected, '%m/%d/%Y')::DATE, barcode
  FROM items
  LEFT JOIN (VALUES ('EDTA-PL', '119361006'), ('DNA', '258566005'), ('URINE', '122575003'), ('NPSWAB', '258500001'), ('SERUM', '119364003'), ('EDTA-WB', '258580003')) t(material, code) USING (material);
-- Two material codes name the tube.
INSERT INTO specimen_inventory (specimen_id, is_available, tube_type)
  SELECT specimen_id, disposition = 'IN FREEZER', CASE WHEN material IN ('EDTA-PL', 'EDTA-WB') THEN 'edta' END FROM items;

-- Leftover clinical samples: used unless the patient opted out, of everything or of use by
-- companies. The notice says nothing about training AI, so that is not permitted. An answer we
-- don't know gives no basis, which stops the build.
INSERT INTO specimen_consent
  SELECT specimen_id, CASE WHEN opted_out IN ('Y', 'N') AND no_industry IN ('Y', 'N') THEN 'opt-out notice' END, DATE '2026-12-01' FROM items;
INSERT INTO specimen_permitted_use
  SELECT specimen_id, permitted_use FROM items, (VALUES ('academic-research'), ('commercial-research'), ('genetic-research')) u(permitted_use)
  WHERE opted_out = 'N' AND NOT (no_industry = 'Y' AND permitted_use = 'commercial-research');
