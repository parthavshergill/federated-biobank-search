-- Large academic system: clinical warehouse plus a separate specimen system.
-- Input files are in getvariable('native_dir').

CREATE TEMP TABLE src_person      AS FROM read_parquet(getvariable('native_dir') || '/warehouse_person.parquet');
CREATE TEMP TABLE src_condition   AS FROM read_parquet(getvariable('native_dir') || '/warehouse_condition.parquet');
CREATE TEMP TABLE src_participant AS FROM read_parquet(getvariable('native_dir') || '/lims_participant.parquet');
CREATE TEMP TABLE src_specimen    AS FROM read_parquet(getvariable('native_dir') || '/lims_specimen.parquet');

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

INSERT INTO person SELECT person_id, mrn::VARCHAR FROM src_person;

CREATE TEMP TABLE coded AS
  SELECT row_number() OVER (ORDER BY c.person_id, c.start_date, c.icd10cm) AS id, c.person_id, m.prefix, m.concept_id, c.start_date
  FROM src_condition c JOIN icd10cm_map m ON m.prefix = left(c.icd10cm, 3);

INSERT INTO condition_occurrence
  SELECT id, person_id, concept_id, start_date FROM coded WHERE prefix NOT IN ('C78', 'C79');

-- This system records metastasis only as a secondary-cancer diagnosis code, so
-- the first such code dates it. The primary it came from is not recorded.
INSERT INTO measurement
  SELECT min(id), person_id, concept_id, min(start_date), NULL
  FROM coded WHERE prefix IN ('C78', 'C79') GROUP BY person_id, concept_id;

-- The specimen system pads MRNs ("MRN-00000042"). Participants whose MRN has no
-- match in the warehouse are left out: we can't say what disease they had.
CREATE TEMP TABLE linked AS
  SELECT s.*, p.person_id, sp.consent, row_number() OVER (ORDER BY s.label) AS specimen_id
  FROM src_specimen s
  JOIN src_participant sp USING (participant)
  JOIN src_person p ON p.mrn = CAST(replace(sp.mrn, 'MRN-', '') AS BIGINT);

INSERT INTO specimen
  SELECT l.specimen_id, l.person_id, c.concept_id, l.collected_on, l.label
  FROM linked l
  LEFT JOIN (VALUES ('Whole Blood', '119297000'), ('Plasma (EDTA)', '119361006'), ('Serum', '119364003')) t(class, code)
    ON t.class = l.specimen_class
  LEFT JOIN concept c ON c.vocabulary_id = 'SNOMED' AND c.concept_code = t.code;

INSERT INTO specimen_inventory
  SELECT l.specimen_id, parent.specimen_id, l.storage_status = 'Stored'
  FROM linked l LEFT JOIN linked parent ON parent.label = l.parent_label;

-- Consent is per participant. This system keeps no reason beyond the status.
INSERT INTO specimen_consent
  SELECT specimen_id, 'biobank consent', DATE '2026-12-01', consent = 'Active' FROM linked;
