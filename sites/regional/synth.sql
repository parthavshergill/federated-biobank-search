-- Fake native data for a medium regional network: a FHIR R4 bulk export from
-- the EHR and one flat inventory file kept by the biobank.
-- Starts from the people in tools/dev/patients.sql. The exports table says which files to write.

CREATE MACRO patient(i) AS {'reference': 'Patient/rn-' || md5(i::VARCHAR)[:12]};
CREATE MACRO coding(s, c) AS {'coding': [{'system': s, 'code': c}]};
CREATE MACRO snomed(c) AS coding('http://snomed.info/sct', c);

CREATE TABLE fhir_patient AS
  SELECT 'Patient' AS "resourceType", replace(patient(i).reference, 'Patient/', '') AS id,
         -- FHIR says "unknown" when nobody asked.
         CASE WHEN rnd(i, 'nosex') < 0.01 THEN 'unknown' WHEN is_female THEN 'female' ELSE 'male' END AS gender, CASE WHEN rnd(i, 'birth year only') < 0.02 THEN year(birth_date)::VARCHAR ELSE birth_date::VARCHAR END AS "birthDate", died_on::VARCHAR AS "deceasedDateTime"
  FROM p LEFT JOIN death USING (i);
CREATE TABLE fhir_condition AS
  SELECT 'Condition' AS "resourceType", patient(i) AS subject,
         -- Some clinics pick only the general term.
         snomed(CASE WHEN rnd(i, 'general term') >= 0.15 THEN snomed WHEN snomed IN ('44054006', '46635009') THEN '73211009' WHEN snomed IN ('254637007', '254632001') THEN '363358000' ELSE snomed END) AS code,
         -- 1% of records were entered in error and never removed.
         {'coding': [{'code': CASE WHEN rnd(i, 'err') < 0.01 THEN 'entered-in-error' ELSE 'confirmed' END}]} AS "verificationStatus",
         on_date::VARCHAR AS "onsetDateTime"
  FROM (FROM condition UNION ALL SELECT i, '77386006', 'Z34.90', (dx_date - days(rnd(i, 'pregnant') * 60))::DATE FROM p WHERE diagnosis IN ('pregnancy', 'preeclampsia', 'preterm-labor', 'gestational-diabetes', 'miscarriage'))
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
         {'value': CASE WHEN loinc = '1988-5' THEN value / 10 ELSE value END, 'code': CASE WHEN loinc = '1988-5' THEN 'mg/dL' ELSE u.unit END} AS "valueQuantity", NULL::STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[]) AS "valueCodeableConcept"
  FROM lab JOIN (VALUES ('4548-4', '%'), ('13457-7', 'mg/dL'), ('98979-8', 'mL/min/{1.73_m2}'), ('1988-5', ''), ('33762-6', 'pg/mL'), ('3016-3', 'm[IU]/L'), ('1742-6', 'U/L'), ('2857-1', 'ng/mL'), ('5385-0', '[IU]/L'), ('31017-7', '[arb''U]/mL'), ('72260-3', 'pg/mL'), ('103675-5', 'pg/mL'), ('104663-0', 'pg/mL'), ('2742-5', 'U/L'), ('2890-2', 'mg/g{creat}'),
               ('3209-4', '%'),
               ('2571-8', 'mg/dL'), ('2085-9', 'mg/dL'), ('2093-3', 'mg/dL'), ('10835-7', 'mg/dL'), ('1558-6', 'mg/dL'), ('1986-9', 'ng/mL'), ('10230-1', '%'), ('89579-7', 'ng/L'),
               ('48065-7', 'ng{FEU}/mL'), ('3084-1', 'mg/dL'), ('2986-8', 'ng/dL'), ('2243-4', 'pg/mL'), ('10501-5', 'm[IU]/mL'), ('15067-2', 'm[IU]/mL'), ('19080-1', 'm[IU]/mL'),
               ('3024-7', 'ng/dL'), ('2143-6', 'ug/dL'), ('2731-8', 'pg/mL'), ('17861-6', 'mg/dL'), ('1989-3', 'ng/mL'), ('2132-9', 'pg/mL'), ('2160-0', 'mg/dL'),
               ('9318-7', 'ug/mg{creat}'), ('1751-7', 'g/dL'), ('1920-8', 'U/L'), ('6768-6', 'U/L'), ('2324-2', 'U/L'), ('1975-2', 'mg/dL'), ('3040-3', 'U/L'), ('6301-6', '{INR}'),
               ('38445-3', 'ug/g'), ('4537-7', 'mm/h'), ('11572-5', '[IU]/mL'), ('33935-8', '[arb''U]/mL'), ('5130-0', '[IU]/mL'), ('4485-9', 'mg/dL'), ('4498-2', 'mg/dL'),
               ('2465-3', 'mg/dL'), ('19113-0', '[IU]/L'), ('711-2', '10*3/uL'), ('6690-2', '10*3/uL'), ('751-8', '10*3/uL'), ('731-0', '10*3/uL'), ('718-7', 'g/dL'), ('4544-3', '%'),
               ('777-3', '10*3/uL'), ('2276-4', 'ng/mL'), ('2157-6', 'U/L'), ('2064-4', 'mg/dL'), ('2524-7', 'mmol/L'), ('33959-8', 'ng/mL'), ('26881-3', 'pg/mL'), ('24467-3', '/uL'),
               ('20447-9', '{copies}/mL'), ('1834-1', 'ng/mL'), ('2039-6', 'ng/mL'), ('24108-3', '[arb''U]/mL'), ('10334-1', '[arb''U]/mL'), ('6875-9', '[arb''U]/mL'),
               ('9811-1', 'ng/mL'), ('101281-4', 'pg/mL'), ('30160-6', 'pg/mL'), ('33203-1', 'pg/mL'), ('19868-9', 'L'), ('39156-5', 'kg/m2'), ('8480-6', 'mm[Hg]'), ('8462-4', 'mm[Hg]')) u(loinc, unit) USING (loinc)
  UNION ALL -- smoking status, asked of four in five
  SELECT 'Observation', patient(i), coding('http://loinc.org', '72166-2'), dx_date::VARCHAR, NULL, snomed(CASE WHEN is_smoker THEN '77176002' WHEN rnd(i, 'smoked') < 0.2 THEN '8517006' ELSE '266919005' END)
  FROM p WHERE rnd(i, 'social') < 0.8 AND dx_date - birth_date > 15 * 365;

CREATE TABLE draw AS
  SELECT i, d, (dx_date - days(300) + days(rnd(i, 'draw' || d) * 2400))::DATE AS drawn
  FROM p LEFT JOIN death USING (i), range(1, 4) t(d) WHERE (d = 1 OR (d = 2 AND rnd(i, 'draws') < 0.2) OR (d = 3 AND rnd(i, 'draws') < 0.06)) AND drawn >= birth_date AND drawn < coalesce(death.died_on, today());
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
