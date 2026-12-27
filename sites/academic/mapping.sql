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
  SELECT id, person_id, concept_id, start_date FROM coded WHERE domain_id = 'Condition';

INSERT INTO drug_exposure
  SELECT row_number() OVER (), person_id, c.concept_id, start_date
  FROM native('warehouse_medication') JOIN concept c ON c.domain_id = 'Drug' AND starts_with(drug_name, upper(c.concept_name) || ' ');

INSERT INTO procedure_occurrence
  SELECT row_number() OVER (), person_id, concept_for('SNOMED', snomed), performed_on
  FROM native('warehouse_procedure')
  JOIN (VALUES ('50360', '70536003'), ('33533', '232717009'), ('19303', '172043006'), ('44140', '23968004'), ('32480', '173171007'), ('38240', '234336002'), ('38241', '234336002')) t(cpt, snomed) USING (cpt);

-- Lab results are already in the store's units.
INSERT INTO measurement
  SELECT row_number() OVER (), person_id, concept_for('LOINC', loinc), resulted_on, TRY_CAST(result AS DOUBLE),
         CASE result WHEN 'Positive' THEN concept_for('LOINC', 'LA6576-8') WHEN 'Negative' THEN concept_for('LOINC', 'LA6577-6') END
  FROM native('warehouse_lab')
  JOIN (VALUES ('HGB A1C', '4548-4'), ('LDL CALC', '13457-7'), ('EGFR CKD-EPI', '98979-8'), ('PSA TOTAL', '2857-1'), ('CRP', '1988-5'), ('NT-PROBNP', '33762-6'), ('TSH', '3016-3'), ('ALT', '1742-6'),
               ('ER IHC', '16112-5'), ('PR IHC', '16113-3'), ('HER2 IHC', '85319-2')) t(test_name, loinc)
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
    SELECT person_id, concept_for('SNOMED', '77176002'), start_date FROM native('warehouse_condition') WHERE starts_with(icd10cm, 'F17.2'));

INSERT INTO specimen (specimen_id, person_id, specimen_concept_id, specimen_date, anatomic_site_concept_id, specimen_source_id)
  SELECT specimen_id, person_id, concept_for('SNOMED', t.code), collected_on, concept_for('SNOMED', o.code), label
  FROM linked
  LEFT JOIN (VALUES ('Whole Blood', '258580003'), ('Plasma (EDTA)', '119361006'), ('Plasma (Streck)', '119361006'), ('Plasma (Heparin)', '119361006'), ('Serum', '119364003'), ('DNA', '258566005'), ('FFPE Block', '441652008'), ('Frozen Tissue', '119376003'),
                    ('Stool', '119339001'), ('Urine', '122575003'), ('CSF', '258450006'), ('Synovial Fluid', '119332005'), ('NP Swab', '258500001'),
                    ('Buffy Coat', '258587000'), ('RNA', '441673008'), ('Bone Marrow', '119359002'), ('Saliva', '119342007')) t(specimen_class, code)
    USING (specimen_class)
  LEFT JOIN (VALUES ('breast', '76752008'), ('lung', '39607008'), ('colon', '71854001'), ('prostate', '41216001'), ('kidney', '64033007'), ('heart', '80891009'),
                    ('pancreas', '15776009'), ('ovary', '15497006'), ('skin', '39937001'), ('brain', '12738006'), ('liver', '10200004')) o(organ, code)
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
