-- Medium regional network: FHIR R4 bulk export plus a flat inventory file.
-- Input files are in getvariable('native_dir').

CREATE TEMP TABLE src_patient AS
  FROM read_json(getvariable('native_dir') || '/Patient.ndjson', columns = {id: 'VARCHAR'});
CREATE TEMP TABLE src_condition AS
  SELECT replace(subject.reference, 'Patient/', '') AS patient,
         list_filter(code.coding, lambda c: c.system = 'http://snomed.info/sct')[1].code AS snomed,
         "onsetDateTime" AS onset
  FROM read_json(getvariable('native_dir') || '/Condition.ndjson', columns = {
    subject: 'STRUCT(reference VARCHAR)',
    code: 'STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[])',
    "verificationStatus": 'STRUCT(coding STRUCT(code VARCHAR)[])',
    "onsetDateTime": 'VARCHAR'})
  WHERE "verificationStatus".coding[1].code != 'entered-in-error';
CREATE TEMP TABLE src_inventory AS
  FROM read_csv(getvariable('native_dir') || '/inventory.csv', header = true, all_varchar = true);

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

CREATE TEMP TABLE people AS SELECT id, row_number() OVER (ORDER BY id) AS person_id FROM src_patient;
INSERT INTO person SELECT person_id, id FROM people;

CREATE TEMP TABLE secondary_cancer AS FROM (VALUES ('94222008'), ('94381002')) s(snomed);

-- FHIR dates may be a bare year or month. A diagnosis still counts then, from
-- the first day of that period.
INSERT INTO condition_occurrence
  SELECT row_number() OVER (ORDER BY person_id, onset), person_id, c.concept_id,
         CAST(left(onset || '-01-01', 10) AS DATE)
  FROM src_condition JOIN people ON id = patient
  JOIN concept c ON c.vocabulary_id = 'SNOMED' AND c.concept_code = snomed;

-- A metastasis with only a year can't be placed before or after a specimen. If
-- any of a patient's records is like that, their first metastasis is unknown,
-- so the patient gets no date at all rather than a wrong one.
INSERT INTO measurement
  SELECT row_number() OVER (ORDER BY person_id), person_id,
         (SELECT concept_id FROM concept WHERE vocabulary_id = 'FBS' AND concept_code = 'distant-metastasis'),
         min(TRY_CAST(left(onset, 10) AS DATE)), NULL
  FROM src_condition JOIN secondary_cancer USING (snomed) JOIN people ON id = patient
  GROUP BY person_id
  HAVING bool_and(length(onset) >= 10);

-- The inventory records no lineage, so every row stands alone.
CREATE TEMP TABLE items AS
  SELECT i.*, p.person_id, row_number() OVER (ORDER BY barcode) AS specimen_id
  FROM src_inventory i JOIN people p ON p.id = i.patient_ref;
INSERT INTO specimen
  SELECT specimen_id, person_id, c.concept_id, strptime(collected, '%m/%d/%Y')::DATE, barcode
  FROM items
  LEFT JOIN (VALUES ('EDTA-PL', '119361006'), ('DNA', '258566005')) t(material, code) USING (material)
  LEFT JOIN concept c ON c.vocabulary_id = 'SNOMED' AND c.concept_code = t.code;
INSERT INTO specimen_inventory
  SELECT specimen_id, NULL, disposition = 'IN FREEZER' FROM items;

-- Leftover clinical samples: used unless the patient opted out.
INSERT INTO specimen_consent
  SELECT specimen_id, 'opt-out notice', DATE '2026-12-01', opted_out = 'N' FROM items;
