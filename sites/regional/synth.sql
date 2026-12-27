-- Fake native data for a medium regional network: a FHIR R4 bulk export from
-- the EHR and one flat inventory file kept by the biobank.
-- Starts from the people in tools/dev/patients.sql. The exports table says which files to write.

CREATE MACRO patient(i) AS {'reference': 'Patient/rn-' || md5(i::VARCHAR)[:12]};
CREATE MACRO coding(s, c) AS {'coding': [{'system': s, 'code': c}]};
CREATE MACRO snomed(c) AS coding('http://snomed.info/sct', c);

CREATE TABLE fhir_patient AS
  SELECT 'Patient' AS "resourceType", replace(patient(i).reference, 'Patient/', '') AS id,
         -- FHIR says "unknown" when nobody asked.
         CASE WHEN rnd(i, 'nosex') < 0.01 THEN 'unknown' WHEN is_female THEN 'female' ELSE 'male' END AS gender, CASE WHEN rnd(i, 'birth year only') < 0.02 THEN year(birth_date)::VARCHAR ELSE birth_date::VARCHAR END AS "birthDate"
  FROM p;
CREATE TABLE fhir_condition AS
  SELECT 'Condition' AS "resourceType", patient(i) AS subject,
         -- Some clinics pick only the general term.
         snomed(CASE WHEN rnd(i, 'general term') >= 0.15 THEN snomed WHEN snomed IN ('44054006', '46635009') THEN '73211009' WHEN snomed IN ('254637007', '254632001') THEN '363358000' ELSE snomed END) AS code,
         -- 1% of records were entered in error and never removed.
         {'coding': [{'code': CASE WHEN rnd(i, 'err') < 0.01 THEN 'entered-in-error' ELSE 'confirmed' END}]} AS "verificationStatus",
         on_date::VARCHAR AS "onsetDateTime"
  FROM condition
  UNION ALL
  SELECT 'Condition', patient(i), snomed(CASE WHEN rnd(i, 'msite') < 0.5 THEN '94222008' ELSE '94381002' END),
         {'coding': [{'code': 'confirmed'}]},
         -- FHIR allows a bare year, and 15% of these have only that.
         CASE WHEN rnd(i, 'partial') < 0.15 THEN year(on_date)::VARCHAR ELSE on_date::VARCHAR END
  FROM mets;
CREATE TABLE fhir_medication AS
  SELECT 'MedicationRequest' AS "resourceType", patient(i) AS subject, coding('http://www.nlm.nih.gov/research/umls/rxnorm', rxnorm) AS "medicationCodeableConcept",
         on_date::VARCHAR AS "authoredOn"
  FROM drug;
CREATE TABLE fhir_procedure AS
  SELECT 'Procedure' AS "resourceType", patient(i) AS subject, snomed(snomed) AS code, on_date::VARCHAR AS "performedDateTime" FROM procedure;
CREATE TABLE fhir_observation AS
  SELECT 'Observation' AS "resourceType", patient(i) AS subject, coding('http://loinc.org', loinc) AS code, on_date::VARCHAR AS "effectiveDateTime",
         -- This lab reports CRP in mg/dL, not mg/L.
         {'value': CASE WHEN loinc = '1988-5' THEN value / 10 ELSE value END, 'code': CASE WHEN loinc = '1988-5' THEN 'mg/dL' ELSE u.unit END} AS "valueQuantity"
  FROM lab JOIN (VALUES ('4548-4', '%'), ('13457-7', 'mg/dL'), ('98979-8', 'mL/min/{1.73_m2}'), ('1988-5', ''), ('33762-6', 'pg/mL'), ('3016-3', 'm[IU]/L'), ('1742-6', 'U/L')) u(loinc, unit) USING (loinc);

CREATE TABLE draw AS
  SELECT i, d, (dx_date - days(300) + days(rnd(i, 'draw' || d) * 2400))::DATE AS drawn
  FROM p, range(1, 4) t(d) WHERE (d = 1 OR (d = 2 AND rnd(i, 'draws') < 0.2) OR (d = 3 AND rnd(i, 'draws') < 0.06)) AND drawn < today();
CREATE TABLE item AS
  SELECT i, d, n, material, drawn FROM draw, (VALUES (1, 'EDTA-PL', 1.0), (2, 'DNA', 0.7), (4, 'SERUM', 0.35), (5, 'EDTA-WB', 0.1)) m(n, material, share) WHERE rnd(i, 'kept' || d || n) < share
  UNION ALL
  SELECT i, 1, 3, CASE material WHEN 'swab' THEN 'NPSWAB' ELSE 'URINE' END, (dx_date + days(rnd(i, 'extra') * 30))::DATE
  FROM p JOIN disease_material USING (diagnosis) WHERE material IN ('swab', 'urine') AND rnd(i, 'collects') < 0.6;
CREATE TABLE inventory AS
  SELECT 'RN' || lpad(i::VARCHAR, 7, '0') || d || n AS barcode, replace(patient(i).reference, 'Patient/', '') AS patient_ref, material,
         strftime(drawn, '%m/%d/%Y') AS collected,
         CASE WHEN rnd(i, 'gone' || d || n) < 0.85 THEN 'IN FREEZER' ELSE 'USED' END AS disposition,
         CASE WHEN rnd(i, 'noindustry') < 0.12 THEN 'Y' ELSE 'N' END AS no_industry,
         CASE WHEN rnd(i, 'optout') < 0.03 THEN 'Y' ELSE 'N' END AS opted_out
  FROM item;

CREATE TABLE exports AS FROM (VALUES
  ('fhir_patient', 'Patient.ndjson'), ('fhir_condition', 'Condition.ndjson'), ('fhir_medication', 'MedicationRequest.ndjson'),
  ('fhir_procedure', 'Procedure.ndjson'), ('fhir_observation', 'Observation.ndjson'), ('inventory', 'inventory.csv')
) e(table_name, file_name);
