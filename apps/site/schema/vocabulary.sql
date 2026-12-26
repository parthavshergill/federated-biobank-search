-- A small stand-in for the OMOP vocabulary. Codes are real SNOMED CT, LOINC and
-- RxNorm codes; ids of 2 billion and up are local (OMOP reserves those for that).
-- Replace this file with an Athena export to get the official ids and the full
-- hierarchy. Questions use codes, never concept_ids, so nothing else changes.

INSERT INTO concept VALUES
  -- OMOP's own ids.
  (0,          'No matching concept',                       'Metadata',    'None',   'No matching concept'),
  (8507,       'MALE',                                      'Gender',      'Gender', 'M'),
  (8532,       'FEMALE',                                    'Gender',      'Gender', 'F'),
  (45884084,   'Positive',                                  'Meas Value',  'LOINC',  'LA6576-8'),
  (45878583,   'Negative',                                  'Meas Value',  'LOINC',  'LA6577-6'),

  (2000000001, 'Malignant neoplastic disease',              'Condition',   'SNOMED', '363346000'),
  (2000000002, 'Malignant neoplasm of breast',              'Condition',   'SNOMED', '254837009'),
  (2000000003, 'Non-small cell lung cancer',                'Condition',   'SNOMED', '254637007'),
  (2000000004, 'Malignant tumor of colon',                  'Condition',   'SNOMED', '363406005'),
  (2000000005, 'Hypertensive disorder',                     'Condition',   'SNOMED', '38341003'),
  (2000000006, 'Infiltrating duct carcinoma of breast',     'Condition',   'SNOMED', '408643008'),
  (2000000007, 'Malignant neoplasm of prostate',            'Condition',   'SNOMED', '399068003'),
  (2000000008, 'Diabetes mellitus',                         'Condition',   'SNOMED', '73211009'),
  (2000000009, 'Type 1 diabetes mellitus',                  'Condition',   'SNOMED', '46635009'),
  (2000000010, 'Type 2 diabetes mellitus',                  'Condition',   'SNOMED', '44054006'),
  (2000000011, 'Disorder of cardiovascular system',         'Condition',   'SNOMED', '49601007'),
  (2000000012, 'Heart failure',                             'Condition',   'SNOMED', '84114007'),
  (2000000013, 'Chronic kidney disease',                    'Condition',   'SNOMED', '709044004'),
  (2000000014, 'Disorder of nervous system',                'Condition',   'SNOMED', '118940003'),
  (2000000015, 'Alzheimer''s disease',                      'Condition',   'SNOMED', '26929004'),
  (2000000016, 'Parkinson''s disease',                      'Condition',   'SNOMED', '49049000'),
  (2000000017, 'Multiple sclerosis',                        'Condition',   'SNOMED', '24700007'),
  (2000000018, 'Autoimmune disease',                        'Condition',   'SNOMED', '85828009'),
  (2000000019, 'Rheumatoid arthritis',                      'Condition',   'SNOMED', '69896004'),
  (2000000020, 'Systemic lupus erythematosus',              'Condition',   'SNOMED', '55464009'),
  (2000000021, 'Inflammatory bowel disease',                'Condition',   'SNOMED', '24526004'),
  (2000000022, 'Crohn''s disease',                          'Condition',   'SNOMED', '34000006'),
  (2000000023, 'Ulcerative colitis',                        'Condition',   'SNOMED', '64766004'),
  (2000000024, 'Disorder of respiratory system',            'Condition',   'SNOMED', '50043002'),
  (2000000025, 'Asthma',                                    'Condition',   'SNOMED', '195967001'),
  (2000000026, 'Chronic obstructive pulmonary disease',     'Condition',   'SNOMED', '13645005'),
  (2000000027, 'COVID-19',                                  'Condition',   'SNOMED', '840539006'),

  (2000000101, 'Specimen',                                  'Specimen',    'SNOMED', '123038009'),
  (2000000102, 'Blood specimen',                            'Specimen',    'SNOMED', '119297000'),
  (2000000103, 'Plasma specimen',                           'Specimen',    'SNOMED', '119361006'),
  (2000000104, 'Serum specimen',                            'Specimen',    'SNOMED', '119364003'),
  (2000000105, 'Tissue specimen',                           'Specimen',    'SNOMED', '119376003'),
  (2000000106, 'DNA specimen',                              'Specimen',    'SNOMED', '258566005'),
  (2000000107, 'Whole blood specimen',                      'Specimen',    'SNOMED', '258580003'),
  (2000000108, 'Buffy coat',                                'Specimen',    'SNOMED', '258587000'),
  (2000000109, 'Formalin-fixed paraffin-embedded tissue specimen', 'Specimen', 'SNOMED', '441652008'),
  (2000000110, 'Urine specimen',                            'Specimen',    'SNOMED', '122575003'),
  (2000000111, 'Cerebrospinal fluid specimen',              'Specimen',    'SNOMED', '258450006'),
  (2000000112, 'Stool specimen',                            'Specimen',    'SNOMED', '119339001'),
  (2000000113, 'Synovial fluid specimen',                   'Specimen',    'SNOMED', '119332005'),
  (2000000114, 'Nasopharyngeal swab',                       'Specimen',    'SNOMED', '258500001'),

  -- The official home of this one is Athena's Cancer Modifier vocabulary, as a measurement.
  (2000000201, 'Distant metastasis present',                'Measurement', 'SNOMED', '399409002'),
  (2000000202, 'Hemoglobin A1c in blood',                   'Measurement', 'LOINC',  '4548-4'),
  (2000000203, 'C reactive protein in serum or plasma',     'Measurement', 'LOINC',  '1988-5'),
  (2000000204, 'Prostate specific antigen in serum or plasma', 'Measurement', 'LOINC', '2857-1'),
  (2000000205, 'LDL cholesterol in serum or plasma',        'Measurement', 'LOINC',  '13457-7'),
  (2000000206, 'Glomerular filtration rate, estimated from creatinine', 'Measurement', 'LOINC', '98979-8'),
  (2000000207, 'Estrogen receptor in tissue',               'Measurement', 'LOINC',  '16112-5'),

  (2000000301, 'Metformin',                                 'Drug',        'RxNorm', '6809'),
  (2000000302, 'Semaglutide',                               'Drug',        'RxNorm', '1991302'),
  (2000000303, 'Atorvastatin',                              'Drug',        'RxNorm', '83367'),
  (2000000304, 'Adalimumab',                                'Drug',        'RxNorm', '327361'),
  (2000000305, 'Methotrexate',                              'Drug',        'RxNorm', '6851'),
  (2000000306, 'Donepezil',                                 'Drug',        'RxNorm', '135447'),
  (2000000307, 'Levodopa',                                  'Drug',        'RxNorm', '6375'),
  (2000000308, 'Trastuzumab',                               'Drug',        'RxNorm', '224905'),
  (2000000309, 'Pembrolizumab',                             'Drug',        'RxNorm', '1547545'),

  (2000000401, 'Transplant of kidney',                      'Procedure',   'SNOMED', '70536003'),
  (2000000402, 'Coronary artery bypass graft',              'Procedure',   'SNOMED', '232717009'),
  (2000000403, 'Excision of breast tissue',                 'Procedure',   'SNOMED', '69031006'),
  (2000000404, 'Excision of colon',                         'Procedure',   'SNOMED', '23968004'),

  (2000000501, 'Well adult',                                'Observation', 'SNOMED', '102512003'),
  (2000000502, 'Smoker',                                    'Observation', 'SNOMED', '77176002'),

  (2000000601, 'Breast structure',                          'Spec Anatomic Site', 'SNOMED', '76752008'),
  (2000000602, 'Lung structure',                            'Spec Anatomic Site', 'SNOMED', '39607008'),
  (2000000603, 'Colon structure',                           'Spec Anatomic Site', 'SNOMED', '71854001'),
  (2000000604, 'Prostate',                                  'Spec Anatomic Site', 'SNOMED', '41216001'),
  (2000000605, 'Kidney structure',                          'Spec Anatomic Site', 'SNOMED', '64033007'),
  (2000000606, 'Heart structure',                           'Spec Anatomic Site', 'SNOMED', '80891009');

INSERT INTO concept_ancestor
  SELECT concept_id, concept_id FROM concept
  UNION ALL
  SELECT ancestor, unnest(descendants) FROM (VALUES
    (2000000001, [2000000002, 2000000003, 2000000004, 2000000006, 2000000007]),
    (2000000002, [2000000006]),
    (2000000008, [2000000009, 2000000010]),
    (2000000011, [2000000005, 2000000012]),
    (2000000014, [2000000015, 2000000016, 2000000017]),
    (2000000018, [2000000019, 2000000020]),
    (2000000021, [2000000022, 2000000023]),
    (2000000024, [2000000003, 2000000025, 2000000026]),
    (2000000101, range(2000000102, 2000000115)),
    (2000000102, [2000000103, 2000000104, 2000000107]),
    (2000000105, [2000000109])
  ) h(ancestor, descendants);

INSERT INTO measurement_unit VALUES
  (2000000202, '%'), (2000000203, 'mg/L'), (2000000204, 'ng/mL'), (2000000205, 'mg/dL'), (2000000206, 'mL/min/{1.73_m2}');

-- For site mappings only: ICD-10-CM prefix to canonical concept. C77 (lymph
-- nodes) is left out because regional nodes are not distant metastasis.
CREATE TEMP TABLE icd10cm_map AS
  SELECT prefix, concept_id FROM (VALUES
    ('C50', 2000000002), ('C34', 2000000003), ('C18', 2000000004), ('C61', 2000000007), ('I10', 2000000005),
    ('E10', 2000000009), ('E11', 2000000010), ('I50', 2000000012), ('N18', 2000000013), ('G30', 2000000015),
    ('G20', 2000000016), ('G35', 2000000017), ('M06', 2000000019), ('M32', 2000000020), ('K50', 2000000022),
    ('K51', 2000000023), ('J45', 2000000025), ('J44', 2000000026), ('U07.1', 2000000027),
    ('C78', 2000000201), ('C79', 2000000201)
  ) m(prefix, concept_id);
-- For site mappings only: a standard code to its concept.
CREATE TEMP MACRO concept_for(vocabulary, code) AS
  (SELECT concept_id FROM concept WHERE vocabulary_id = vocabulary AND concept_code = code);
