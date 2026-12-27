-- Medium cancer center: tumor registry extract plus a BSI-style inventory.
-- Input files are in getvariable('native_dir').

CREATE TEMP MACRO native(name) AS TABLE
  FROM read_csv(getvariable('native_dir') || '/' || name || '.csv', header = true, all_varchar = true);
CREATE TEMP MACRO day(text) AS strptime(text, '%Y%m%d')::DATE;

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

CREATE TEMP TABLE people AS SELECT *, row_number() OVER (ORDER BY mrn) AS person_id FROM native('bsi_subject');
INSERT INTO person (person_id, gender_concept_id, person_source_value, birth_date)
  SELECT person_id, CASE sex WHEN '2' THEN 8532 WHEN '1' THEN 8507 ELSE 0 END, mrn, day(date_of_birth) FROM people;
INSERT INTO observation
  SELECT row_number() OVER (), person_id, concept_for('SNOMED', '102512003'), day(date_enrolled) FROM people WHERE subject_type = 'Healthy control';

-- Registry topography covers any tumor at that site. Keep malignant ones only
-- (behavior 3, so not in situ). Histology says which kind, where we have a code for it.
CREATE TEMP TABLE tumors AS
  SELECT r.*, row_number() OVER (ORDER BY person_id, date_dx) AS id, person_id, coalesce(concept_for('SNOMED', k.snomed), m.concept_id) AS concept_id
  FROM native('registry') r JOIN people USING (mrn)
  LEFT JOIN (VALUES ('C34', '8041', '254632001'), ('C34', '8140', '254637007'), ('C50', '8500', '408643008'), ('C42', '9861', '91861009'), ('C42', '9732', '109989006'), ('C44', '8720', '93655004')) k(organ, histology, snomed)
    ON k.organ = left(topography, 3) AND k.histology = r.histology
  LEFT JOIN icd10cm_map m ON m.prefix = icd10cm_prefix(topography)
  WHERE behavior = '3' AND coalesce(k.snomed, m.prefix) IS NOT NULL;
INSERT INTO condition_occurrence SELECT id, person_id, concept_id, day(date_dx) FROM tumors;

INSERT INTO drug_exposure
  SELECT id, person_id, c.concept_id, day(date_systemic)
  FROM tumors JOIN concept c ON c.domain_id = 'Drug' AND upper(c.concept_name) = systemic_agent;

-- Surgery codes mean different things for each part of the body.
INSERT INTO procedure_occurrence
  SELECT id, person_id, concept_for('SNOMED', snomed), day(date_surgery)
  FROM tumors JOIN (VALUES ('C50', '41', '172043006'), ('C18', '30', '23968004'), ('C34', '30', '173171007')) t(organ, code, snomed)
    ON organ = left(topography, 3) AND code = surgery_code
  UNION ALL
  SELECT id, person_id, concept_for('SNOMED', '234336002'), day(date_surgery) FROM tumors WHERE transplant_code = '10';

-- Metastatic at diagnosis, or the first distant recurrence. A recurrence with an
-- unknown day (YYYYMM) can't be placed before or after a specimen, so it is left out.
INSERT INTO measurement
  SELECT id, person_id, concept_for('SNOMED', '399409002'),
         CASE WHEN mets_at_dx = '1' THEN day(date_dx) ELSE day(date_distant_recurrence) END, NULL, NULL
  FROM tumors WHERE mets_at_dx = '1' OR length(date_distant_recurrence) = 8;
INSERT INTO measurement
  SELECT -1000000000 - id, person_id, concept_for('SNOMED', code), day(date_dx), NULL, NULL
  FROM tumors JOIN (VALUES ('1', '13104003'), ('2', '60333009'), ('3', '50283003'), ('4', '2640006')) t(stage_group, code) USING (stage_group);
-- Tumor marker summaries: 1 positive, 0 negative, 9 unknown.
INSERT INTO measurement
  SELECT -row_number() OVER (ORDER BY id, loinc), person_id, concept_for('LOINC', loinc), day(date_dx), NULL,
         concept_for('LOINC', CASE summary WHEN '1' THEN 'LA6576-8' ELSE 'LA6577-6' END)
  FROM (SELECT id, person_id, date_dx, unnest(['16112-5', '16113-3', '85319-2']) AS loinc, unnest([er_summary, pr_summary, her2_summary]) AS summary FROM tumors)
  WHERE summary IN ('0', '1');

-- UDF_101 holds the MRN at this site, UDF_102 the hours from collection to freezer, UDF_103 the tube and UDF_104 tumor or normal.
CREATE TEMP TABLE vials AS
  SELECT v.*, p.person_id, s.consent_scope, row_number() OVER (ORDER BY vial_id) AS specimen_id
  FROM native('bsi_vial') v JOIN people p ON p.mrn = v."UDF_101" JOIN native('bsi_study') s USING (study_id);
INSERT INTO specimen (specimen_id, person_id, specimen_concept_id, specimen_date, anatomic_site_concept_id, specimen_source_id)
  SELECT specimen_id, person_id, concept_for('SNOMED', t.code), strptime(date_drawn, '%d-%b-%Y')::DATE, concept_for('SNOMED', o.code), vial_id
  FROM vials
  LEFT JOIN (VALUES ('Whole Blood', '258580003'), ('Plasma', '119361006'), ('Serum', '119364003'), ('Buffy Coat', '258587000'),
                    ('Bone Marrow', '119359002'), ('FFPE Block', '441652008'), ('Frozen Tissue', '119376003')) t(material_type, code) USING (material_type)
  LEFT JOIN (VALUES ('breast', '76752008'), ('lung', '39607008'), ('colon', '71854001'), ('prostate', '41216001'),
                    ('pancreas', '15776009'), ('ovary', '15497006'), ('skin', '39937001'), ('brain', '12738006')) o(anatomic_site, code) USING (anatomic_site);

INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, volume_ml, freeze_thaw_cycles, hours_to_processing, tube_type, preservation, tissue_status)
  SELECT v.specimen_id, parent.specimen_id, v.vial_status = 'In', v.volume::DOUBLE, v.thaws::INTEGER, v."UDF_102"::DOUBLE,
         CASE v."UDF_103" WHEN 'EDTA' THEN 'edta' WHEN 'STRECK' THEN 'cfdna-stabilizer' WHEN 'ACD' THEN 'acid-citrate-dextrose' WHEN 'SST' THEN 'serum-separator' WHEN 'HEP' THEN 'heparin' END,
         CASE WHEN v.material_type = 'FFPE Block' THEN 'formalin-fixed' ELSE 'frozen' END,
         CASE WHEN v."UDF_104" IS NULL THEN NULL WHEN v."UDF_104" = 'T' THEN 'tumor' WHEN v."UDF_104" = 'N' THEN 'normal-adjacent' ELSE error('unknown UDF_104: ' || v."UDF_104") END
  FROM vials v LEFT JOIN vials parent ON parent.vial_id = v.parent_id;

INSERT INTO specimen_analysis
  SELECT specimen_id, analysis FROM vials JOIN (VALUES ('WES', 'whole-exome-sequencing'), ('PANEL', 'targeted-sequencing')) t(genomics, analysis) USING (genomics);

-- Vials collected for a single study can't be offered to anyone else. A scope we don't know
-- gives no basis, which stops the build.
INSERT INTO specimen_consent
  SELECT specimen_id, CASE WHEN consent_scope IN ('Broad research and AI', 'Broad research', 'Non-profit research', 'This study only')
    THEN 'study consent: ' || lower(consent_scope) END, DATE '2026-12-01' FROM vials;
INSERT INTO specimen_permitted_use
  SELECT specimen_id, permitted_use FROM vials JOIN (VALUES
    ('Non-profit research', 'academic-research'), ('Non-profit research', 'genetic-research'),
    ('Broad research', 'academic-research'), ('Broad research', 'commercial-research'), ('Broad research', 'genetic-research'),
    ('Broad research and AI', 'academic-research'), ('Broad research and AI', 'commercial-research'), ('Broad research and AI', 'genetic-research'), ('Broad research and AI', 'ai-training')
  ) u(consent_scope, permitted_use) USING (consent_scope);
