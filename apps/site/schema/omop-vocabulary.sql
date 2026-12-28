-- The hospital's own copy of the OMOP vocabulary, in place of vocabulary.sql: files as Athena exports them,
-- in the directory getvariable('vocabulary_dir'). Only standard codes that a question can name are kept.

CREATE TEMP MACRO omop(name) AS TABLE
  FROM read_csv(getvariable('vocabulary_dir') || '/' || name || '.csv', delim = '\t', header = true, quote = '', escape = '', all_varchar = true);

INSERT INTO concept
  SELECT concept_id::BIGINT, concept_name, domain_id, vocabulary_id, concept_code FROM omop('CONCEPT')
  WHERE concept_id = '0' OR (standard_concept = 'S' AND invalid_reason IS NULL
    AND vocabulary_id IN ('SNOMED', 'LOINC', 'RxNorm', 'Gender')
    AND domain_id IN ('Condition', 'Drug', 'Procedure', 'Measurement', 'Observation', 'Specimen', 'Spec Anatomic Site', 'Gender', 'Meas Value'));

-- Mutations and drug classes are not standard codes in OMOP, so they come from our own list, under local ids.
INSERT INTO concept
  SELECT 2000000000 + position, name, domain, "system", code FROM vocabulary WHERE "system" IN ('ClinVar', 'MED-RT');

INSERT INTO concept_ancestor
  SELECT ancestor_concept_id::BIGINT, descendant_concept_id::BIGINT FROM omop('CONCEPT_ANCESTOR')
  SEMI JOIN concept a ON a.concept_id = ancestor_concept_id::BIGINT SEMI JOIN concept d ON d.concept_id = descendant_concept_id::BIGINT
  UNION SELECT concept_id, concept_id FROM concept;
-- What is under a class, and what a mutation is under.
INSERT INTO concept_ancestor
  SELECT DISTINCT over.ancestor_concept_id, under.descendant_concept_id
  FROM vocabulary_parent v JOIN concept p ON p.vocabulary_id = v.parent_system AND p.concept_code = v.parent JOIN concept c ON c.vocabulary_id = v."system" AND c.concept_code = v.code
    JOIN concept_ancestor over ON over.descendant_concept_id = p.concept_id JOIN concept_ancestor under ON under.ancestor_concept_id = c.concept_id
  WHERE v."system" != v.parent_system
  EXCEPT FROM concept_ancestor;

-- OMOP doesn't fix units, so they come from our own list.
INSERT INTO measurement_unit
  SELECT concept_id, unit, scale.min, scale.max, coalesce(scale.whole, false) FROM vocabulary v JOIN concept ON vocabulary_id = v."system" AND concept_code = v.code WHERE unit IS NOT NULL;

CREATE TEMP TABLE icd10cm_map AS
  SELECT s.concept_code AS prefix, c.concept_id
  FROM omop('CONCEPT') s JOIN omop('CONCEPT_RELATIONSHIP') r ON r.concept_id_1 = s.concept_id JOIN concept c ON c.concept_id = r.concept_id_2::BIGINT
  WHERE s.vocabulary_id = 'ICD10CM' AND r.relationship_id = 'Maps to' AND r.invalid_reason IS NULL;
