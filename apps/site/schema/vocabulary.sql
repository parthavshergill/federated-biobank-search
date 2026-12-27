-- A small stand-in for the OMOP vocabulary. The codes come from packages/contracts/src/vocabulary.json,
-- which build.ts loads into the table vocabulary first. They are real SNOMED CT, LOINC and RxNorm codes;
-- ids of 2 billion and up are local (OMOP reserves those for that). Replace this file with an Athena
-- export to get the official ids and the full hierarchy. Questions use codes, never concept_ids, so
-- nothing else changes.

INSERT INTO concept VALUES
  -- OMOP's own ids.
  (0,        'No matching concept', 'Metadata',   'None',   'No matching concept'),
  (8507,     'MALE',                'Gender',     'Gender', 'M'),
  (8532,     'FEMALE',              'Gender',     'Gender', 'F'),
  (45884084, 'Positive',            'Meas Value', 'LOINC',  'LA6576-8'),
  (45878583, 'Negative',            'Meas Value', 'LOINC',  'LA6577-6');
INSERT INTO concept SELECT 2000000000 + position, name, domain, "system", code FROM vocabulary;

INSERT INTO concept_ancestor
  WITH RECURSIVE wider(ancestor, descendant) AS (
    SELECT concept_id, concept_id FROM concept
    UNION
    SELECT p.concept_id, w.descendant
    FROM wider w JOIN concept c ON c.concept_id = w.ancestor
      JOIN (SELECT "system", code, unnest(parents) AS parent FROM vocabulary) v ON v."system" = c.vocabulary_id AND v.code = c.concept_code
      JOIN concept p ON p.vocabulary_id = v."system" AND p.concept_code = v.parent)
  SELECT * FROM wider;

INSERT INTO measurement_unit SELECT 2000000000 + position, unit FROM vocabulary WHERE unit IS NOT NULL;

-- For site mappings only: ICD-10-CM prefix to canonical concept. C77 (lymph
-- nodes) is in none, because regional nodes are not distant metastasis.
CREATE TEMP TABLE icd10cm_map AS SELECT unnest(icd10cm) AS prefix, 2000000000 + position AS concept_id FROM vocabulary;
-- For site mappings only: a standard code to its concept.
CREATE TEMP MACRO concept_for(vocabulary, code) AS
  (SELECT concept_id FROM concept WHERE vocabulary_id = vocabulary AND concept_code = code);
