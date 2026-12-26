-- Fake native data for a medium cancer center: a tumor registry extract and a
-- BSI-style inventory whose clinical extras sit in numbered custom fields.
-- Set the variable patients first. The exports table says which files to write.

CREATE MACRO rnd(i, salt) AS (hash(i::VARCHAR || salt) % 1000000) / 1000000.0;
CREATE MACRO days(n) AS to_days(n::INT);

CREATE TABLE p AS
  SELECT i, 'CC' || (700000 + i) AS mrn,
         CASE WHEN rnd(i, 'c-dx') < 0.35 THEN 'C50' || (rnd(i, 'c-sub') * 9)::INT
              WHEN rnd(i, 'c-dx') < 0.60 THEN 'C341' ELSE 'C187' END AS site,
         (DATE '2013-01-01' + days(rnd(i, 'c-dxdate') * 4300))::DATE AS dx_date
  FROM range(1, getvariable('patients')::BIGINT + 1) r(i);

-- Registry dates are YYYYMMDD text. Topography has no dot. Behavior 2 is in
-- situ, 3 is malignant. Histology 8041 is small cell.
CREATE TABLE registry AS
  SELECT mrn, site AS topography,
         CASE WHEN site = 'C341' AND rnd(i, 'c-small') < 0.13 THEN '8041' ELSE '8140' END AS histology,
         CASE WHEN site LIKE 'C50%' AND rnd(i, 'c-insitu') < 0.16 THEN '2' ELSE '3' END AS behavior,
         strftime(dx_date, '%Y%m%d') AS date_dx,
         CASE WHEN rnd(i, 'c-denovo') < 0.08 THEN '1' ELSE '0' END AS mets_at_dx,
         CASE WHEN rnd(i, 'c-denovo') >= 0.08 AND rnd(i, 'c-mets') < 0.22 AND dx_date + days(150 + rnd(i, 'c-metsdate') * 1900) < DATE '2026-12-01'
              THEN left(strftime(dx_date + days(150 + rnd(i, 'c-metsdate') * 1900), '%Y%m%d'),
                        CASE WHEN rnd(i, 'c-noday') < 0.1 THEN 6 ELSE 8 END) -- day unknown
              END AS date_distant_recurrence
  FROM p;

CREATE TABLE bsi_study AS FROM (VALUES
  ('ST-01', 'Broad research'), ('ST-02', 'Broad research'), ('ST-03', 'This study only')) s(study_id, consent_scope);

-- UDF_101 is the MRN here. The number would differ at another BSI site.
CREATE TABLE draw AS
  SELECT i, mrn, d, (dx_date - days(60) + days(rnd(i, 'c-draw' || d) * 1500))::DATE AS drawn
  FROM p, range(1, 4) t(d) WHERE d = 1 OR rnd(i, 'c-draws' || d) < 0.25;
CREATE TABLE bsi_vial AS
  SELECT 'V' || lpad(i::VARCHAR, 6, '0') || '-' || d || '-' || m.n AS vial_id,
         CASE WHEN m.n > 1 AND m.material = 'Plasma' THEN 'V' || lpad(i::VARCHAR, 6, '0') || '-' || d || '-1' END AS parent_id,
         m.material AS material_type, strftime(drawn, '%d-%b-%Y') AS date_drawn,
         CASE WHEN rnd(i, 'c-status' || d || m.n) < 0.8 THEN 'In' ELSE 'Out' END AS vial_status,
         'ST-0' || (1 + floor(rnd(i, 'c-study') * 3))::INT AS study_id, mrn AS "UDF_101"
  FROM draw, (VALUES (1, 'Whole Blood'), (2, 'Plasma'), (3, 'FFPE Block')) m(n, material)
  WHERE drawn < DATE '2026-12-01';

CREATE TABLE exports AS FROM (VALUES
  ('registry', 'registry.csv'), ('bsi_study', 'bsi_study.csv'), ('bsi_vial', 'bsi_vial.csv')
) e(table_name, file_name);
