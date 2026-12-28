-- The de-identified store the site worker queries: the same tables at every
-- hospital. Ids are random, dates are shifted, and only specimens with research
-- consent are in it. deidentify.sql fills it from the hospital's own data.
--
-- A subset of OMOP CDM v5.4 with its table and column names, holding only what
-- the query runner reads, plus extension tables for what OMOP has no place for.

CREATE TABLE concept (
  concept_id     BIGINT PRIMARY KEY,
  concept_name   VARCHAR NOT NULL,
  domain_id      VARCHAR NOT NULL,
  vocabulary_id  VARCHAR NOT NULL,
  concept_code   VARCHAR NOT NULL,
  UNIQUE (vocabulary_id, concept_code)
);

-- Every concept is also its own ancestor, as in OMOP.
CREATE TABLE concept_ancestor (
  ancestor_concept_id    BIGINT NOT NULL,
  descendant_concept_id  BIGINT NOT NULL
);

-- Extension: the one unit each numeric measurement is stored in. Mappings convert
-- to it, so a question can't compare numbers in different units.
CREATE TABLE measurement_unit (
  measurement_concept_id  BIGINT NOT NULL,
  unit                    VARCHAR NOT NULL, -- UCUM
  -- For a score or a percentage: the lowest and highest it can be, and whether it only comes in whole numbers.
  lowest                  DOUBLE,
  highest                 DOUBLE,
  whole                   BOOLEAN NOT NULL
);

CREATE TABLE cdm_source (
  source_release_date  DATE NOT NULL,
  -- New for every build, so noise is never reused on different data.
  build_id             UUID NOT NULL DEFAULT gen_random_uuid()
);

-- No birth date: each specimen carries its donor's age instead.
CREATE TABLE person (
  person_id          BIGINT NOT NULL,
  gender_concept_id  BIGINT NOT NULL  -- OMOP's column for sex. 0 if unknown
);

CREATE TABLE condition_occurrence (
  condition_occurrence_id  BIGINT NOT NULL,
  person_id                BIGINT NOT NULL,
  condition_concept_id     BIGINT NOT NULL,
  condition_start_date     DATE NOT NULL
);

CREATE TABLE drug_exposure (
  drug_exposure_id          BIGINT NOT NULL,
  person_id                 BIGINT NOT NULL,
  drug_concept_id           BIGINT NOT NULL,
  drug_exposure_start_date  DATE NOT NULL
);

CREATE TABLE procedure_occurrence (
  procedure_occurrence_id  BIGINT NOT NULL,
  person_id                BIGINT NOT NULL,
  procedure_concept_id     BIGINT NOT NULL,
  procedure_date           DATE NOT NULL
);

-- Lab results, and disease modifiers such as distant metastasis.
CREATE TABLE measurement (
  measurement_id          BIGINT NOT NULL,
  person_id               BIGINT NOT NULL,
  measurement_concept_id  BIGINT NOT NULL,
  measurement_date        DATE NOT NULL,
  value_as_number         DOUBLE,
  value_as_concept_id     BIGINT,  -- positive or negative
  range_low               DOUBLE,  -- the normal range that the laboratory reported with this result
  range_high              DOUBLE
);

-- Other recorded facts, such as being enrolled as a healthy donor.
CREATE TABLE observation (
  observation_id          BIGINT NOT NULL,
  person_id               BIGINT NOT NULL,
  observation_concept_id  BIGINT NOT NULL,
  observation_date        DATE NOT NULL,
  -- Extension: the treatment it is about, such as the drug that a cancer progressed on. One row for each drug.
  drug_concept_id         BIGINT
);

CREATE TABLE specimen (
  specimen_id                BIGINT NOT NULL,
  person_id                  BIGINT NOT NULL,
  specimen_concept_id        BIGINT NOT NULL,
  specimen_date              DATE NOT NULL,
  anatomic_site_concept_id   BIGINT
);

-- Extension: OMOP's specimen table has no lineage, availability or handling.
-- NULL means the hospital didn't record it.
CREATE TABLE specimen_inventory (
  specimen_id          BIGINT NOT NULL,
  parent_specimen_id   BIGINT,
  is_available         BOOLEAN NOT NULL,  -- in stock
  donor_age            INTEGER,           -- full years at collection. 90 means 90 or over
  volume_ml            DOUBLE,
  freeze_thaw_cycles   INTEGER,
  hours_to_processing  DOUBLE,
  -- By their names in a question.
  tube_type            VARCHAR,
  preservation         VARCHAR,
  tissue_status        VARCHAR,
  tumor_origin         VARCHAR,           -- this and the next only for tissue with the status tumor
  tumor_percent        DOUBLE,
  rna_integrity        DOUBLE,            -- RIN, 1 to 10
  viability_percent    DOUBLE,
  cells_millions       DOUBLE
);

-- Extension: analyses already done on a specimen, by their name in a question.
CREATE TABLE specimen_analysis (
  specimen_id  BIGINT NOT NULL,
  analysis     VARCHAR NOT NULL
);

-- Why each specimen may be used, such as the consent form and its version, and when
-- that was last checked.
CREATE TABLE specimen_consent (
  specimen_id  BIGINT NOT NULL,
  basis        VARCHAR NOT NULL,
  checked_on   DATE NOT NULL
);

-- What each specimen may be used for, by the name in a question. A use that isn't
-- here isn't permitted.
CREATE TABLE specimen_permitted_use (
  specimen_id    BIGINT NOT NULL,
  permitted_use  VARCHAR NOT NULL
);
