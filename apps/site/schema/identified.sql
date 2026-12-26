-- What a mapping fills in beyond the store's own tables. This exists only in
-- memory while a build runs; deidentify.sql drops it.
ALTER TABLE person ADD COLUMN person_source_value VARCHAR;     -- MRN or similar
ALTER TABLE specimen ADD COLUMN specimen_source_id VARCHAR;    -- the label in the freezer
ALTER TABLE specimen_consent ADD COLUMN is_permitted BOOLEAN;  -- broad research use, as the site defines it
