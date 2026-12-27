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
-- (behavior 3, so not in situ). Histology says which kind of lung or breast cancer.
CREATE TEMP TABLE tumors AS
  SELECT r.*, row_number() OVER (ORDER BY person_id, date_dx) AS id, person_id,
         CASE WHEN m.prefix = 'C34' THEN concept_for('SNOMED', CASE histology WHEN '8041' THEN '254632001' ELSE '254637007' END)
              WHEN m.prefix = 'C50' AND histology = '8500' THEN concept_for('SNOMED', '408643008') ELSE m.concept_id END AS concept_id
  FROM native('registry') r JOIN people USING (mrn)
  JOIN icd10cm_map m ON starts_with(topography, m.prefix)
  WHERE behavior = '3';
INSERT INTO condition_occurrence SELECT id, person_id, concept_id, day(date_dx) FROM tumors;

INSERT INTO drug_exposure
  SELECT id, person_id, concept_for('RxNorm', rxnorm), day(date_systemic)
  FROM tumors JOIN (VALUES ('TRASTUZUMAB', '224905'), ('PEMBROLIZUMAB', '1547545')) t(systemic_agent, rxnorm) USING (systemic_agent);

-- Surgery codes mean different things for each part of the body.
INSERT INTO procedure_occurrence
  SELECT id, person_id, concept_for('SNOMED', snomed), day(date_surgery)
  FROM tumors JOIN (VALUES ('C50', '41', '172043006'), ('C18', '30', '23968004')) t(organ, code, snomed)
    ON organ = left(topography, 3) AND code = surgery_code;

-- Metastatic at diagnosis, or the first distant recurrence. A recurrence with an
-- unknown day (YYYYMM) can't be placed before or after a specimen, so it is left out.
INSERT INTO measurement
  SELECT id, person_id, concept_for('SNOMED', '399409002'),
         CASE WHEN mets_at_dx = '1' THEN day(date_dx) ELSE day(date_distant_recurrence) END, NULL, NULL
  FROM tumors WHERE mets_at_dx = '1' OR length(date_distant_recurrence) = 8;
-- Estrogen receptor summary: 1 positive, 0 negative, 9 unknown.
INSERT INTO measurement
  SELECT -id, person_id, concept_for('LOINC', '16112-5'), day(date_dx), NULL,
         concept_for('LOINC', CASE er_summary WHEN '1' THEN 'LA6576-8' ELSE 'LA6577-6' END)
  FROM tumors WHERE er_summary IN ('0', '1');

-- UDF_101 holds the MRN at this site, UDF_102 the hours from collection to freezer.
CREATE TEMP TABLE vials AS
  SELECT v.*, p.person_id, s.consent_scope, row_number() OVER (ORDER BY vial_id) AS specimen_id
  FROM native('bsi_vial') v JOIN people p ON p.mrn = v."UDF_101" JOIN native('bsi_study') s USING (study_id);
INSERT INTO specimen (specimen_id, person_id, specimen_concept_id, specimen_date, anatomic_site_concept_id, specimen_source_id)
  SELECT specimen_id, person_id, concept_for('SNOMED', t.code), strptime(date_drawn, '%d-%b-%Y')::DATE, concept_for('SNOMED', o.code), vial_id
  FROM vials
  LEFT JOIN (VALUES ('Whole Blood', '258580003'), ('Plasma', '119361006'), ('FFPE Block', '441652008')) t(material_type, code) USING (material_type)
  LEFT JOIN (VALUES ('breast', '76752008'), ('lung', '39607008'), ('colon', '71854001'), ('prostate', '41216001')) o(anatomic_site, code) USING (anatomic_site);

INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, volume_ml, freeze_thaw_cycles, hours_to_processing)
  SELECT v.specimen_id, parent.specimen_id, v.vial_status = 'In', v.volume::DOUBLE, v.thaws::INTEGER, v."UDF_102"::DOUBLE
  FROM vials v LEFT JOIN vials parent ON parent.vial_id = v.parent_id;

INSERT INTO specimen_analysis SELECT specimen_id, 'whole-exome-sequencing' FROM vials WHERE genomics = 'WES';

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
