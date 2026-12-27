-- What a mapping fills in beyond the store's own tables. This exists only in
-- memory while a build runs; deidentify.sql drops it. A mapping leaves
-- specimen_inventory.donor_age empty: it is worked out from birth_date.
ALTER TABLE person ADD COLUMN person_source_value VARCHAR;     -- MRN or similar
ALTER TABLE person ADD COLUMN birth_date DATE;
ALTER TABLE specimen ADD COLUMN specimen_source_id VARCHAR;    -- the label in the freezer
-- Every specimen needs a specimen_consent row. One with no specimen_permitted_use row is withheld.
