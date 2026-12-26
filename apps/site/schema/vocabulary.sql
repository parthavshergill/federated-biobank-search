-- A small stand-in for the OMOP vocabulary. Codes are real SNOMED CT codes; the
-- concept_ids are local (OMOP reserves 2 billion and up for that). Replace this
-- file with an Athena export to get the official ids and the full hierarchy.
-- Questions use codes, never concept_ids, so nothing else changes.

INSERT INTO concept VALUES
  (2000000001, 'Malignant neoplastic disease',              'SNOMED', '363346000'),
  (2000000002, 'Malignant neoplasm of breast',              'SNOMED', '254837009'),
  (2000000003, 'Non-small cell lung cancer',                'SNOMED', '254637007'),
  (2000000004, 'Malignant tumor of colon',                  'SNOMED', '363406005'),
  (2000000005, 'Hypertensive disorder',                     'SNOMED', '38341003'),
  (2000000006, 'Infiltrating duct carcinoma of breast',     'SNOMED', '408643008'),
  (2000000101, 'Specimen',                                  'SNOMED', '123038009'),
  (2000000102, 'Blood specimen',                            'SNOMED', '119297000'),
  (2000000103, 'Plasma specimen',                           'SNOMED', '119361006'),
  (2000000104, 'Serum specimen',                            'SNOMED', '119364003'),
  (2000000105, 'Tissue specimen',                           'SNOMED', '119376003'),
  (2000000106, 'DNA specimen',                              'SNOMED', '258566005'),
  -- The index event. Athena's Cancer Modifier vocabulary has the official concept.
  (2000000201, 'Distant metastasis',                        'FBS',    'distant-metastasis');

INSERT INTO concept_ancestor
  SELECT concept_id, concept_id FROM concept
  UNION ALL VALUES
  (2000000001, 2000000002), (2000000001, 2000000003), (2000000001, 2000000004), (2000000001, 2000000006),
  (2000000002, 2000000006),
  (2000000101, 2000000102), (2000000101, 2000000103), (2000000101, 2000000104), (2000000101, 2000000105), (2000000101, 2000000106);

-- For site mappings only: ICD-10-CM prefix to canonical concept. C77 (lymph
-- nodes) is left out because regional nodes are not distant metastasis.
CREATE TEMP TABLE icd10cm_map AS
  SELECT prefix, concept_id FROM (VALUES
    ('C50', 2000000002), ('C34', 2000000003), ('C18', 2000000004), ('I10', 2000000005),
    ('C78', 2000000201), ('C79', 2000000201)
  ) m(prefix, concept_id);
