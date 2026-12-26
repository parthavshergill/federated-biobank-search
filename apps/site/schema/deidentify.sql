-- Identified tables in, de-identified store out. Runs inside the hospital.
-- "store" is the new store. "link" is the only thing that can undo this, and
-- stays with the hospital: the site worker never opens it.

CREATE MACRO random_id() AS
  ('0x' || left(replace(gen_random_uuid()::VARCHAR, '-', ''), 12) || right(gen_random_uuid()::VARCHAR, 3))::BIGINT;

CREATE TEMP TABLE permitted AS
  SELECT s.specimen_id, s.specimen_source_id, p.person_id, p.person_source_value
  FROM specimen s JOIN person p USING (person_id)
  SEMI JOIN (SELECT specimen_id FROM specimen_consent WHERE is_permitted) USING (specimen_id);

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
INSERT INTO store.cdm_source FROM cdm_source;

-- Sorted by the random ids, so row order says nothing either. One offset per
-- person keeps before, after and the days between.
INSERT INTO store.person SELECT person_id FROM new_person ORDER BY 1;
CREATE TEMP TABLE new_condition AS
  SELECT c.condition_occurrence_id AS old_id, row_number() OVER (ORDER BY n.person_id, c.condition_start_date, c.condition_concept_id) AS id,
         n.person_id, c.condition_concept_id, c.condition_start_date - n.days_back AS condition_start_date
  FROM condition_occurrence c JOIN new_person n ON n.old_id = c.person_id;
INSERT INTO store.condition_occurrence SELECT * EXCLUDE (old_id) FROM new_condition ORDER BY id;
INSERT INTO store.measurement
  SELECT row_number() OVER (ORDER BY n.person_id, m.measurement_date, m.measurement_concept_id), n.person_id, m.measurement_concept_id,
         m.measurement_date - n.days_back, c.id
  FROM measurement m JOIN new_person n ON n.old_id = m.person_id
  LEFT JOIN new_condition c ON c.old_id = m.modifier_of_event_id;
INSERT INTO store.specimen
  SELECT ns.specimen_id, np.person_id, s.specimen_concept_id, s.specimen_date - np.days_back
  FROM specimen s JOIN new_specimen ns ON ns.old_id = s.specimen_id JOIN new_person np ON np.old_id = s.person_id
  ORDER BY 1;
INSERT INTO store.specimen_inventory
  SELECT ns.specimen_id, parent.specimen_id, i.is_available
  FROM specimen_inventory i JOIN new_specimen ns ON ns.old_id = i.specimen_id
  LEFT JOIN new_specimen parent ON parent.old_id = i.parent_specimen_id
  ORDER BY 1;
INSERT INTO store.specimen_consent
  SELECT ns.specimen_id, c.basis, c.checked_on
  FROM specimen_consent c JOIN new_specimen ns ON ns.old_id = c.specimen_id
  ORDER BY 1;
