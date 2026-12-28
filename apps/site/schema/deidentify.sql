-- Identified tables in, de-identified store out. Runs inside the hospital.
-- "store" is the new store. "link" is the only thing that can undo this, and
-- stays with the hospital: the site worker never opens it.

CREATE MACRO random_id() AS
  ('0x' || left(replace(gen_random_uuid()::VARCHAR, '-', ''), 12) || right(gen_random_uuid()::VARCHAR, 3))::BIGINT;

CREATE TEMP TABLE permitted AS
  SELECT s.specimen_id, s.specimen_source_id, p.person_id, p.person_source_value
  FROM specimen s JOIN person p USING (person_id)
  SEMI JOIN specimen_permitted_use USING (specimen_id);

-- Ids and offsets carry over between builds. People and specimens that lost
-- consent are forgotten.
CREATE TABLE IF NOT EXISTS link.person (person_source_value VARCHAR, person_id BIGINT, days_back INTEGER);
CREATE TABLE IF NOT EXISTS link.specimen (specimen_source_id VARCHAR, specimen_id BIGINT);
DELETE FROM link.person WHERE person_source_value NOT IN (SELECT person_source_value FROM permitted);
DELETE FROM link.specimen WHERE specimen_source_id NOT IN (SELECT specimen_source_id FROM permitted);
INSERT INTO link.person
  SELECT person_source_value, random_id(), 1 + floor(random() * 365)::INTEGER
  FROM (SELECT DISTINCT person_source_value FROM permitted) ANTI JOIN link.person USING (person_source_value);
INSERT INTO link.specimen
  SELECT specimen_source_id, random_id() FROM permitted ANTI JOIN link.specimen USING (specimen_source_id);

CREATE TEMP TABLE new_person AS
  SELECT DISTINCT p.person_id AS old_id, l.person_id, l.days_back FROM permitted p JOIN link.person l USING (person_source_value);
CREATE TEMP TABLE new_specimen AS
  SELECT p.specimen_id AS old_id, l.specimen_id FROM permitted p JOIN link.specimen l USING (specimen_source_id);

INSERT INTO store.concept FROM concept;
INSERT INTO store.concept_ancestor FROM concept_ancestor;
INSERT INTO store.measurement_unit FROM measurement_unit;
INSERT INTO store.cdm_source FROM cdm_source;

-- Sorted by the random ids, so row order says nothing either. One offset per
-- person keeps before, after and the days between.
INSERT INTO store.person
  SELECT n.person_id, p.gender_concept_id FROM person p JOIN new_person n ON n.old_id = p.person_id ORDER BY 1;
INSERT INTO store.condition_occurrence
  SELECT row_number() OVER (), * FROM (
    SELECT n.person_id, c.condition_concept_id, c.condition_start_date - n.days_back
    FROM condition_occurrence c JOIN new_person n ON n.old_id = c.person_id ORDER BY ALL);
INSERT INTO store.drug_exposure
  SELECT row_number() OVER (), * FROM (
    SELECT n.person_id, d.drug_concept_id, d.drug_exposure_start_date - n.days_back
    FROM drug_exposure d JOIN new_person n ON n.old_id = d.person_id ORDER BY ALL);
INSERT INTO store.procedure_occurrence
  SELECT row_number() OVER (), * FROM (
    SELECT n.person_id, p.procedure_concept_id, p.procedure_date - n.days_back
    FROM procedure_occurrence p JOIN new_person n ON n.old_id = p.person_id ORDER BY ALL);
INSERT INTO store.measurement
  SELECT row_number() OVER (), * FROM (
    SELECT n.person_id, m.measurement_concept_id, m.measurement_date - n.days_back, m.value_as_number, m.value_as_concept_id, m.range_low, m.range_high
    FROM measurement m JOIN new_person n ON n.old_id = m.person_id ORDER BY ALL);
INSERT INTO store.observation
  SELECT row_number() OVER (), * FROM (
    SELECT n.person_id, o.observation_concept_id, o.observation_date - n.days_back, o.drug_concept_id
    FROM observation o JOIN new_person n ON n.old_id = o.person_id ORDER BY ALL);
INSERT INTO store.specimen
  SELECT ns.specimen_id, np.person_id, s.specimen_concept_id, s.specimen_date - np.days_back, s.anatomic_site_concept_id
  FROM specimen s JOIN new_specimen ns ON ns.old_id = s.specimen_id JOIN new_person np ON np.old_id = s.person_id
  ORDER BY 1;
-- Birth dates stop here. Ages of 90 and over are grouped, because they are rare enough to identify someone. least() skips NULL, so an unknown age has to be kept unknown.
INSERT INTO store.specimen_inventory
  SELECT ns.specimen_id, parent.specimen_id, i.is_available, CASE WHEN p.birth_date IS NOT NULL THEN least(date_sub('year', p.birth_date, s.specimen_date), 90) END,
         i.volume_ml, i.freeze_thaw_cycles, i.hours_to_processing, i.tube_type, i.preservation, i.tissue_status,
         i.tumor_origin, i.tumor_percent, i.rna_integrity, i.viability_percent, i.cells_millions
  FROM specimen_inventory i JOIN new_specimen ns ON ns.old_id = i.specimen_id
  JOIN specimen s ON s.specimen_id = i.specimen_id JOIN person p USING (person_id)
  LEFT JOIN new_specimen parent ON parent.old_id = i.parent_specimen_id
  ORDER BY 1;
INSERT INTO store.specimen_analysis
  SELECT ns.specimen_id, a.analysis
  FROM specimen_analysis a JOIN new_specimen ns ON ns.old_id = a.specimen_id
  ORDER BY ALL;
INSERT INTO store.specimen_consent
  SELECT ns.specimen_id, c.basis, c.checked_on
  FROM specimen_consent c JOIN new_specimen ns ON ns.old_id = c.specimen_id
  ORDER BY 1;
INSERT INTO store.specimen_permitted_use
  SELECT ns.specimen_id, u.permitted_use
  FROM specimen_permitted_use u JOIN new_specimen ns ON ns.old_id = u.specimen_id
  ORDER BY ALL;
