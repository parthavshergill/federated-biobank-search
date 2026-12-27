-- Large academic system: clinical warehouse plus a separate specimen system.
-- Input files are in getvariable('native_dir').

CREATE TEMP MACRO native(name) AS TABLE FROM read_parquet(getvariable('native_dir') || '/' || name || '.parquet');

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

INSERT INTO person (person_id, gender_concept_id, person_source_value, birth_date)
  SELECT person_id, coalesce(concept_for('Gender', sex), 0), mrn::VARCHAR, birth_date FROM native('warehouse_person');

CREATE TEMP TABLE coded AS
  SELECT row_number() OVER (ORDER BY c.person_id, c.start_date, c.icd10cm) AS id, c.person_id, m.concept_id, m.domain_id, c.start_date
  FROM (SELECT *, icd10cm_prefix(icd10cm) AS prefix FROM native('warehouse_condition')) c JOIN (FROM icd10cm_map JOIN concept USING (concept_id)) m USING (prefix);

INSERT INTO condition_occurrence
  SELECT id, person_id, concept_id, start_date FROM coded WHERE domain_id = 'Condition'
  UNION ALL -- one code can name both the diabetes and what it has damaged
  SELECT -row_number() OVER (ORDER BY person_id, start_date, icd10cm), person_id, concept_for('SNOMED', snomed), start_date
  FROM native('warehouse_condition') JOIN (VALUES ('E1[01]\.2', '127013003'), ('E1[01]\.3[1-5]', '4855003'), ('E1[01]\.4', '230572002')) t(pattern, snomed) ON regexp_matches(icd10cm, '^' || pattern);

INSERT INTO drug_exposure
  SELECT row_number() OVER (), person_id, c.concept_id, start_date
  FROM native('warehouse_medication') JOIN concept c ON c.domain_id = 'Drug' AND drug_name = upper(c.concept_name) || ' INJ/TAB';

INSERT INTO procedure_occurrence
  SELECT row_number() OVER (), person_id, concept_for('SNOMED', snomed), performed_on
  FROM native('warehouse_procedure')
  JOIN (VALUES ('50360', '70536003'), ('33533', '232717009'), ('19303', '172043006'), ('44140', '23968004'), ('32480', '173171007'), ('38240', '234336002'), ('38241', '234336002'), ('47000', '86259008'), ('50200', '7246002'), ('38228', '1156961008'), ('35301', '233296007'), ('49320', '73632009'),
               ('19301', '392021009'), ('44150', '26390003'), ('55866', '90470006'), ('58661', '83152002'), ('58150', '236886002'), ('50230', '108022006'), ('48150', '33149006'),
               ('43620', '53442002'), ('60240', '13619001'), ('77427', '1287742003'), ('47135', '18027006'), ('33945', '32413006'), ('32853', '88039007'), ('92928', '415070008'),
               ('93656', '18286008'), ('33208', '307280005'), ('27130', '52734007'), ('27447', '609588000'), ('90935', '302497006'), ('47562', '38102005'), ('59510', '11466000'),
               ('45378', '73761001'), ('94002', '40617009'), ('96413', '367336001')) t(cpt, snomed) USING (cpt);

-- Lab results are already in the store's units.
INSERT INTO measurement
  SELECT row_number() OVER (), person_id, concept_for('LOINC', loinc), resulted_on, TRY_CAST(result AS DOUBLE),
         CASE result WHEN 'Positive' THEN concept_for('LOINC', 'LA6576-8') WHEN 'Negative' THEN concept_for('LOINC', 'LA6577-6') END
  FROM native('warehouse_lab')
  JOIN (VALUES ('HGB A1C', '4548-4'), ('LDL CALC', '13457-7'), ('EGFR CKD-EPI', '98979-8'), ('PSA TOTAL', '2857-1'), ('CRP', '1988-5'), ('NT-PROBNP', '33762-6'), ('TSH', '3016-3'), ('ALT', '1742-6'), ('TRAB', '5385-0'), ('TTG IGA', '31017-7'), ('CSF PTAU181', '72260-3'), ('PTAU181 PLASMA', '103675-5'), ('PTAU217', '104663-0'), ('ACE', '2742-5'), ('UPCR', '2890-2'),
               ('FACTOR VIII', '3209-4'), ('FLT3 D835', '92843-2'), ('IDH1 MUT', '100022-3'), ('IDH2 MUT', '100023-1'), ('P16 IHC', '49556-4'), ('SSA AB', '8093-7'), ('ACHR AB', '43625-3'),
               ('APOE MUT', '21619-2'), ('MTB NAA', '48174-7'), ('HCV RNA', '104715-8'), ('FVIII INHIBITOR', '3206-0'), ('HLA-B27', '4821-5'), ('ABL1 KD MUT', '55135-8'), ('CFTR MUT', '21654-9'),
               
               ('ER IHC', '16112-5'), ('PR IHC', '16113-3'), ('HER2 IHC', '85319-2'),
               ('TRIG', '2571-8'), ('HDL', '2085-9'), ('CHOL', '2093-3'), ('LP(A)', '10835-7'), ('GLUC FAST', '1558-6'), ('C-PEPTIDE', '1986-9'), ('LVEF', '10230-1'),
               ('HS-TNI', '89579-7'), ('D-DIMER', '48065-7'), ('URIC ACID', '3084-1'), ('TESTO', '2986-8'), ('E2', '2243-4'), ('LH', '10501-5'), ('FSH', '15067-2'), ('HCG', '19080-1'),
               ('FT4', '3024-7'), ('CORTISOL', '2143-6'), ('PTH', '2731-8'), ('CALCIUM', '17861-6'), ('VIT D', '1989-3'), ('B12', '2132-9'), ('CREAT', '2160-0'), ('UACR', '9318-7'),
               ('ALB', '1751-7'), ('AST', '1920-8'), ('ALP', '6768-6'), ('GGT', '2324-2'), ('TBILI', '1975-2'), ('LIPASE', '3040-3'), ('INR', '6301-6'), ('CALPRO', '38445-3'),
               ('ESR', '4537-7'), ('RF', '11572-5'), ('ANTI-CCP', '33935-8'), ('DSDNA', '5130-0'), ('C3', '4485-9'), ('C4', '4498-2'), ('IGG', '2465-3'), ('IGE', '19113-0'),
               ('EOS ABS', '711-2'), ('WBC', '6690-2'), ('NEUT ABS', '751-8'), ('LYMPH ABS', '731-0'), ('HGB', '718-7'), ('HCT', '4544-3'), ('PLT', '777-3'), ('FERRITIN', '2276-4'),
               ('CK', '2157-6'), ('CERULO', '2064-4'), ('LACTATE', '2524-7'), ('PCT', '33959-8'), ('IL-6', '26881-3'), ('CD4 ABS', '24467-3'), ('HIV VL', '20447-9'), ('AFP', '1834-1'),
               ('CEA', '2039-6'), ('CA 19-9', '24108-3'), ('CA 125', '10334-1'), ('CA 15-3', '6875-9'), ('CGA', '9811-1'), ('NFL', '101281-4'), ('CSF TAU', '30160-6'),
               ('CSF AB42', '33203-1'), ('FVC', '19868-9'), ('BMI', '39156-5'), ('SBP', '8480-6'), ('DBP', '8462-4'), ('EGFR MUT', '21665-5'), ('KRAS MUT', '21702-6'),
               ('ALK FISH', '78205-2'), ('ROS1 MUT', '102038-7'), ('BRAF V600E', '58415-1'), ('BRCA1 MUT', '21636-6'), ('BRCA2 MUT', '38530-2'), ('PIK3CA MUT', '60033-8'),
               ('TP53 MUT', '21739-8'), ('PD-L1 IHC', '83052-1'), ('MSI IHC', '62862-8'), ('HER2 TISSUE IHC', '18474-7'), ('ANA', '8061-4'), ('HBSAG', '5196-1'),
               ('SARS-COV-2 PCR', '94500-6')) t(test_name, loinc)
    USING (test_name);
-- This system records metastasis only as a secondary-cancer diagnosis code, so
-- the first such code dates it.
INSERT INTO measurement
  SELECT -min(id), person_id, concept_id, min(start_date), NULL, NULL
  FROM coded WHERE domain_id = 'Measurement' GROUP BY person_id, concept_id;

-- Stage groups can have a letter, such as IIA.
INSERT INTO measurement
  SELECT -1000000000 - row_number() OVER (ORDER BY person_id), person_id, concept_for('SNOMED', code), staged_on, NULL, NULL
  FROM native('warehouse_staging') JOIN (VALUES ('I', '13104003'), ('II', '60333009'), ('III', '50283003'), ('IV', '2640006')) t(stage, code) ON stage = rtrim(stage_group, 'ABC');

-- The specimen system pads MRNs ("MRN-00000042"). Participants whose MRN has no
-- match in the warehouse are left out: we can't say what disease they had.
CREATE TEMP TABLE participants AS
  SELECT sp.*, p.person_id
  FROM native('lims_participant') sp JOIN native('warehouse_person') p ON p.mrn = CAST(replace(sp.mrn, 'MRN-', '') AS BIGINT);
CREATE TEMP TABLE linked AS
  SELECT s.*, person_id, consent, consent_form, allows_industry, allows_genetics, allows_ai, row_number() OVER (ORDER BY s.label) AS specimen_id
  FROM native('lims_specimen') s JOIN participants USING (participant);

INSERT INTO observation
  SELECT row_number() OVER (), * FROM (
    SELECT person_id, concept_for('SNOMED', '102512003'), enrolled_on FROM participants WHERE cohort = 'Healthy volunteer'
    UNION ALL
    SELECT person_id, concept_for('SNOMED', snomed), start_date FROM native('warehouse_condition')
    JOIN (VALUES ('F17.2', '77176002'), ('Z87.891', '8517006'), ('Z34', '77386006'), ('Z78.0', '76498008'), ('Z80.3', '429740004')) t(code, snomed) ON starts_with(icd10cm, code)
    UNION ALL
    SELECT person_id, concept_for('SNOMED', '419099009'), death_date FROM native('warehouse_person') WHERE death_date IS NOT NULL
    UNION ALL
    SELECT person_id, concept_for('SNOMED', '266919005'), asked_on FROM native('warehouse_social') WHERE tobacco = 'Never'
    UNION ALL -- the oncology log: when each line of therapy started and how the tumor responded
    SELECT person_id, concept_for('SNOMED', ['708255002', '708256001', '708257005'][line_no]), started_on FROM native('warehouse_oncology')
    UNION ALL
    SELECT person_id, concept_for('SNOMED', CASE best_response WHEN 'complete' THEN '399056007' WHEN 'partial' THEN '399204005' END), responded_on FROM native('warehouse_oncology') WHERE best_response IS NOT NULL
    UNION ALL
    SELECT person_id, concept_for('SNOMED', '1371415000'), progressed_on FROM native('warehouse_oncology') WHERE progressed_on IS NOT NULL);

INSERT INTO specimen (specimen_id, person_id, specimen_concept_id, specimen_date, anatomic_site_concept_id, specimen_source_id)
  SELECT specimen_id, person_id, concept_for('SNOMED', t.code), collected_on, concept_for('SNOMED', o.code), label
  FROM linked
  LEFT JOIN (VALUES ('Whole Blood', '258580003'), ('Plasma (EDTA)', '119361006'), ('Plasma (Streck)', '119361006'), ('Plasma (Heparin)', '119361006'), ('Serum', '119364003'), ('DNA', '258566005'), ('FFPE Block', '441652008'), ('Frozen Tissue', '119376003'),
                    ('Stool', '119339001'), ('Urine', '122575003'), ('CSF', '258450006'), ('Synovial Fluid', '119332005'), ('NP Swab', '258500001'),
                    ('Buffy Coat', '258587000'), ('RNA', '441673008'), ('Bone Marrow', '119359002'), ('Saliva', '119342007'),
                    ('PBMC', '404798000'), ('Cord Blood', '122556008'), ('Sputum', '119334006'), ('BAL', '258607008'), ('Breast Milk', '446676001'), ('Amniotic Fluid', '119373006'),
               ('Placenta', '122736005'), ('Pleural Fluid', '418564007'), ('Ascites', '309201001'), ('Semen', '119347001'), ('Aqueous Humor', '258444001'), ('Nasal Swab', '697989009'), ('Vitreous', '258438000'), ('Tears', '122594008'), ('Dried Blood Spot', '440500007'), ('Hair', '119326000'),
               ('Vaginal Swab', '258520000')) t(specimen_class, code)
    USING (specimen_class)
  LEFT JOIN (VALUES ('breast', '76752008'), ('lung', '39607008'), ('colon', '71854001'), ('prostate', '41216001'), ('kidney', '64033007'), ('heart', '80891009'),
                    ('pancreas', '15776009'), ('ovary', '15497006'), ('skin', '39937001'), ('brain', '12738006'), ('liver', '10200004'), ('aorta', '15825003'), ('carotid artery', '69105007'),
                    ('bladder', '89837001'), ('stomach', '69695003'), ('esophagus', '32849002'), ('oropharynx', '31389004'), ('thyroid', '69748006'), ('cervix', '71252005'),
               ('uterus', '35039007'), ('rectum', '34402009'), ('testis', '40689003'), ('lymph node', '59441001'), ('muscle', '71616004'), ('bone', '272673000'),
               ('small intestine', '30315005'), ('placenta', '78067005'), ('nose', '45206002')) o(organ, code)
    USING (organ);

-- Time to processing is not recorded here. The tube is part of the name for plasma only.
INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, volume_ml, freeze_thaw_cycles, tube_type, preservation, tissue_status)
  SELECT l.specimen_id, parent.specimen_id, l.storage_status = 'Stored', l.volume_ul / 1000, l.thaw_count,
         CASE l.specimen_class WHEN 'Plasma (EDTA)' THEN 'edta' WHEN 'Plasma (Streck)' THEN 'cfdna-stabilizer' WHEN 'Plasma (Heparin)' THEN 'heparin' END,
         CASE WHEN l.specimen_class = 'FFPE Block' THEN 'formalin-fixed' ELSE 'frozen' END,
         CASE WHEN l.pathology IS NULL THEN NULL WHEN l.pathology = 'Tumor' THEN 'tumor' WHEN l.pathology = 'Adjacent normal' THEN 'normal-adjacent' WHEN l.pathology = 'Lesional' THEN 'affected'
              ELSE error('unknown pathology label: ' || l.pathology) END
  FROM linked l LEFT JOIN linked parent ON parent.label = l.parent_label;

INSERT INTO specimen_analysis
  SELECT specimen_id, analysis FROM native('lims_assay')
  JOIN (VALUES ('WGS 30x', 'whole-genome-sequencing'), ('SNP Array', 'genotyping-array'), ('RNA-Seq', 'rna-sequencing'), ('Olink', 'proteomics'),
               ('EPIC Array', 'dna-methylation'), ('Tumor Panel', 'targeted-sequencing'), ('Single-Cell RNA', 'single-cell-rna-sequencing'), ('Metabolomics', 'metabolomics')) t(assay, analysis) USING (assay)
  JOIN linked USING (label);

-- Consent is per participant. What a form didn't ask isn't permitted. A status we don't know
-- gives no basis, which stops the build.
INSERT INTO specimen_consent
  SELECT specimen_id, CASE WHEN consent IN ('Active', 'Withdrawn') THEN 'biobank consent form ' || consent_form END, DATE '2026-12-01' FROM linked;
INSERT INTO specimen_permitted_use
  SELECT specimen_id, 'academic-research' FROM linked WHERE consent = 'Active'
  UNION ALL SELECT specimen_id, 'commercial-research' FROM linked WHERE consent = 'Active' AND allows_industry = 'Yes'
  UNION ALL SELECT specimen_id, 'genetic-research' FROM linked WHERE consent = 'Active' AND allows_genetics = 'Yes'
  UNION ALL SELECT specimen_id, 'ai-training' FROM linked WHERE consent = 'Active' AND allows_ai = 'Yes';
