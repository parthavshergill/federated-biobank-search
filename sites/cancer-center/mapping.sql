-- Medium cancer center: tumor registry extract plus a BSI-style inventory.
-- Input files are in getvariable('native_dir').

CREATE TEMP TABLE src_registry AS
  FROM read_csv(getvariable('native_dir') || '/registry.csv', header = true, all_varchar = true);
CREATE TEMP TABLE src_study AS
  FROM read_csv(getvariable('native_dir') || '/bsi_study.csv', header = true, all_varchar = true);
CREATE TEMP TABLE src_vial AS
  FROM read_csv(getvariable('native_dir') || '/bsi_vial.csv', header = true, all_varchar = true);

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

CREATE TEMP TABLE people AS SELECT mrn, row_number() OVER (ORDER BY mrn) AS person_id FROM (SELECT DISTINCT mrn FROM src_registry);
INSERT INTO person SELECT person_id, mrn FROM people;

-- Registry topography covers any tumor at that site. Keep malignant ones only
-- (behavior 3, so not in situ), and leave small cell out of non-small cell lung.
CREATE TEMP TABLE tumors AS
  SELECT row_number() OVER (ORDER BY person_id, date_dx) AS id, person_id, m.concept_id,
         strptime(date_dx, '%Y%m%d')::DATE AS dx_date, mets_at_dx, date_distant_recurrence
  FROM src_registry JOIN people USING (mrn)
  JOIN icd10cm_map m ON m.prefix = left(topography, 3)
  WHERE behavior = '3' AND NOT (topography LIKE 'C34%' AND histology = '8041');
INSERT INTO condition_occurrence SELECT id, person_id, concept_id, dx_date FROM tumors;

-- Metastatic at diagnosis, or the first distant recurrence. A recurrence with an
-- unknown day (YYYYMM) can't be placed before or after a specimen, so it is left out.
INSERT INTO measurement
  SELECT id, person_id, (SELECT concept_id FROM concept WHERE vocabulary_id = 'FBS' AND concept_code = 'distant-metastasis'),
         CASE WHEN mets_at_dx = '1' THEN dx_date ELSE strptime(date_distant_recurrence, '%Y%m%d')::DATE END, id
  FROM tumors WHERE mets_at_dx = '1' OR length(date_distant_recurrence) = 8;

-- UDF_101 holds the MRN at this site.
CREATE TEMP TABLE vials AS
  SELECT v.*, p.person_id, s.consent_scope, row_number() OVER (ORDER BY vial_id) AS specimen_id
  FROM src_vial v JOIN people p ON p.mrn = v."UDF_101" JOIN src_study s USING (study_id);
INSERT INTO specimen
  SELECT specimen_id, person_id, c.concept_id, strptime(date_drawn, '%d-%b-%Y')::DATE, vial_id
  FROM vials
  LEFT JOIN (VALUES ('Whole Blood', '119297000'), ('Plasma', '119361006'), ('FFPE Block', '119376003')) t(material_type, code) USING (material_type)
  LEFT JOIN concept c ON c.vocabulary_id = 'SNOMED' AND c.concept_code = t.code;

INSERT INTO specimen_inventory
  SELECT v.specimen_id, parent.specimen_id, v.vial_status = 'In'
  FROM vials v LEFT JOIN vials parent ON parent.vial_id = v.parent_id;

-- Vials collected for a single study can't be offered to anyone else.
INSERT INTO specimen_consent
  SELECT specimen_id, 'study consent: ' || lower(consent_scope), DATE '2026-12-01', consent_scope = 'Broad research' FROM vials;
