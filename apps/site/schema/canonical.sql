-- The de-identified store the site worker queries: the same tables at every
-- hospital. Ids are random, dates are shifted, and only specimens with research
-- consent are in it. deidentify.sql fills it from the hospital's own data.
--
-- A subset of OMOP CDM v5.4 with its table and column names, holding only what
-- the query runner reads, plus one extension table for what OMOP has no place for.

CREATE TABLE concept (
  concept_id     BIGINT PRIMARY KEY,
  concept_name   VARCHAR NOT NULL,
  vocabulary_id  VARCHAR NOT NULL,
  concept_code   VARCHAR NOT NULL,
  UNIQUE (vocabulary_id, concept_code)
);

-- Every concept is also its own ancestor, as in OMOP.
CREATE TABLE concept_ancestor (
  ancestor_concept_id    BIGINT NOT NULL,
  descendant_concept_id  BIGINT NOT NULL
);

CREATE TABLE cdm_source (
  source_release_date  DATE NOT NULL,
  -- New for every build, so noise is never reused on different data.
  build_id             UUID NOT NULL DEFAULT gen_random_uuid()
);

CREATE TABLE person (
  person_id  BIGINT NOT NULL
);

CREATE TABLE condition_occurrence (
  condition_occurrence_id  BIGINT NOT NULL,
  person_id                BIGINT NOT NULL,
  condition_concept_id     BIGINT NOT NULL,
  condition_start_date     DATE NOT NULL
);

-- Holds disease modifiers such as distant metastasis. modifier_of_event_id is
-- the condition_occurrence_id of the primary cancer, where the site knows it.
CREATE TABLE measurement (
  measurement_id          BIGINT NOT NULL,
  person_id               BIGINT NOT NULL,
  measurement_concept_id  BIGINT NOT NULL,
  measurement_date        DATE NOT NULL,
  modifier_of_event_id    BIGINT
);

CREATE TABLE specimen (
  specimen_id          BIGINT NOT NULL,
  person_id            BIGINT NOT NULL,
  specimen_concept_id  BIGINT NOT NULL,
  specimen_date        DATE NOT NULL
);

-- Extension: OMOP's specimen table has no lineage and no availability.
CREATE TABLE specimen_inventory (
  specimen_id         BIGINT NOT NULL,
  parent_specimen_id  BIGINT,
  is_available        BOOLEAN NOT NULL  -- in stock
);

-- Why each specimen may be used, and when that was last checked.
CREATE TABLE specimen_consent (
  specimen_id  BIGINT NOT NULL,
  basis        VARCHAR NOT NULL,
  checked_on   DATE NOT NULL
);
