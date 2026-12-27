-- For site mappings only: a standard code to its concept.
CREATE TEMP MACRO concept_for(vocabulary, code) AS
  (SELECT concept_id FROM concept WHERE vocabulary_id = vocabulary AND concept_code = code);
-- The entry of icd10cm_map that fits a diagnosis code most closely.
CREATE TEMP MACRO icd10cm_prefix(code) AS
  (SELECT max_by(prefix, n) FROM (SELECT unnest(range(3, 9)) AS n, left(code, n) AS prefix) SEMI JOIN icd10cm_map USING (prefix));
