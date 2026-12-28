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
  FROM (FROM condition UNION ALL SELECT i, '77386006', 'Z34.90', (dx_date - days(rnd(i, 'pregnant') * 60))::DATE FROM p WHERE diagnosis IN ('pregnancy', 'preeclampsia', 'preterm-labor', 'gestational-diabetes', 'miscarriage', 'gestational-hypertension', 'fetal-growth-restriction', 'ectopic-pregnancy', 'twin-pregnancy', 'stillbirth', 'placenta-previa', 'placental-abruption', 'postpartum-hemorrhage', 'ruptured-membranes', 'chorioamnionitis', 'hyperemesis', 'hellp', 'eclampsia', 'polyhydramnios')
        UNION ALL SELECT i, '94392001', 'C77.3', (dx_date + days(10))::DATE FROM p WHERE spreads AND rnd(i, 'node') < 0.3)
  UNION ALL
  SELECT 'Condition', patient(i), snomed(CASE site WHEN 'bone' THEN '94222008' WHEN 'liver' THEN '94381002' WHEN 'lung' THEN '94391008' ELSE '94225005' END),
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
         {'value': CASE WHEN loinc = '1988-5' THEN value / 10 ELSE value END, 'code': CASE WHEN loinc = '1988-5' THEN 'mg/dL' ELSE u.unit END} AS "valueQuantity", NULL::STRUCT(coding STRUCT("system" VARCHAR, code VARCHAR)[]) AS "valueCodeableConcept",
         CASE WHEN r.loinc IS NOT NULL THEN [{'low': {'value': CASE WHEN loinc = '1988-5' THEN r.low / 10 ELSE r.low END}, 'high': {'value': CASE WHEN loinc = '1988-5' THEN r.high / 10 ELSE r.high END}}] END AS "referenceRange"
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
               ('9811-1', 'ng/mL'), ('101281-4', 'pg/mL'), ('30160-6', 'pg/mL'), ('33203-1', 'pg/mL'), ('19868-9', 'L'), ('39156-5', 'kg/m2'), ('8480-6', 'mm[Hg]'), ('8462-4', 'mm[Hg]'),
               ('2823-3', 'mmol/L'), ('2951-2', 'mmol/L'), ('2075-0', 'mmol/L'), ('1963-8', 'mmol/L'), ('3094-0', 'mg/dL'), ('19123-9', 'mg/dL'), ('2777-1', 'mg/dL'), ('2345-7', 'mg/dL'), ('20448-7', 'u[IU]/mL'), ('787-2', 'fL'), ('4679-7', '%'),
               ('742-7', '10*3/uL'), ('2885-2', 'g/dL'), ('14804-9', 'U/L'), ('5902-2', 's'), ('14979-9', 's'), ('3255-7', 'mg/dL'), ('2498-4', 'ug/dL'), ('2502-3', '%'), ('2284-8', 'ng/mL'), ('4542-7', 'mg/dL'), ('1798-8', 'U/L'),
               ('30522-7', 'mg/L'), ('13965-9', 'umol/L'), ('1869-7', 'mg/dL'), ('1884-6', 'mg/dL'), ('2484-4', 'ng/mL'), ('38476-8', 'ng/mL'), ('2842-3', 'ng/mL'), ('2191-5', 'ug/dL'), ('2839-9', 'ng/mL'), ('1992-7', 'pg/mL'), ('2141-0', 'pg/mL'),
               ('1763-2', 'ng/dL'), ('4576-5', '%'), ('14875-9', 'umol/L'), ('33358-3', 'g/dL'), ('48378-4', '{ratio}'), ('1952-1', 'mg/L'), ('72172-0', '{score}'), ('72106-8', '{score}'), ('44261-6', '{score}'), ('70274-6', '{score}'),
               ('89247-1', '{score}'), ('42595-9', '[IU]/mL'), ('2458-8', 'mg/dL'), ('2472-9', 'mg/dL'), ('1825-9', 'mg/dL'), ('21582-2', 'ng/mL'), ('30934-4', 'pg/mL'), ('67151-1', 'ng/L'), ('20150-9', 'L'), ('19926-5', '%'),
               ('19911-7', 'mL/min/mm[Hg]'), ('8867-4', '/min'), ('59408-5', '%'), ('8310-5', 'Cel'), ('29463-7', 'kg'), ('8302-2', 'cm'), ('33863-2', 'mg/L'), ('15060-7', 'ng/mL'), ('55180-4', 'pmol/L'), ('10886-0', 'ng/mL'), ('3013-0', 'ng/mL'),
               ('3074-2', 'pg/mL'), ('33211-4', 'pg/mL'), ('26848-2', 'pg/mL'), ('27415-9', 'pg/mL'), ('34694-0', 'pg/mL'), ('8099-4', '[IU]/mL'), ('13926-1', '[IU]/mL'), ('6206-7', 'k[IU]/L'), ('21365-2', 'ng/mL'), ('47828-9', 'ug/mL'),
               ('24966-4', 'g/cm2'), ('97604-3', 'pg/mL'), ('74757-6', '{ratio}'), ('3187-2', '%'), ('107378-2', '%'), ('69380-4', '%'), ('2077-6', 'mmol/L'), ('88055-9', '{score}'), ('77615-3', 'kPa'), ('22763-7', 'ug/dL'), ('56844-4', 'mm[Hg]'),
               ('96269-6', '[ppb]'), ('9274-2', '{score}'), ('49051-6', 'wk'), ('8339-4', 'g'), ('2880-3', 'mg/dL'), ('14334-7', 'mmol/L'), ('11253-2', 'ng/mL'), ('20578-1', 'ug/mL'), ('3520-4', 'ng/mL'), ('10535-3', 'ng/mL'), ('4086-5', 'ug/mL'),
               ('39803-2', 'ug/mL'), ('1813-5', 'nmol/h/mL'), ('2915-7', 'ng/mL/h'), ('8116-6', '/uL'), ('15061-5', 'm[IU]/mL'), ('2991-8', 'pg/mL'), ('14135-8', '/uL'), ('20402-4', '/uL'), ('82334-4', 'pg/mL'), ('2466-1', 'mg/dL'), ('2467-9', 'mg/dL'), ('2469-5', 'mg/dL'), ('5640-8', 'mg/dL'),
               ('1518-0', 'mg/dL'), ('13969-1', 'ng/mL'), ('5763-8', 'ug/dL'), ('2923-1', 'ug/dL'), ('41171-0', 'pg/mL'), ('6874-2', 'mg/(24.h)'), ('2701-1', 'mg/(24.h)'), ('30471-7', 'ug/mL'), ('9780-8', '10*6/mL'), ('6106-9', 'k[IU]/L'),
               ('7258-7', 'k[IU]/L'), ('6718-1', 'k[IU]/L'), ('69990-0', '{events}/h'),
               ('706-2', '%'), ('770-8', '%'), ('788-0', '%'), ('785-6', 'pg'), ('27819-2', '%'), ('27822-6', '%'), ('3034-6', 'mg/dL'), ('2500-7', 'ug/dL'), ('8122-4', '/uL'), ('80700-8', '%'), ('13629-1', 'pg/mL'), ('33939-0', 'pg/mL'),
               ('27161-9', 'pg/mL'), ('33938-2', 'pg/mL'), ('33822-8', 'pg/mL'), ('33823-6', 'pg/mL'), ('1903-4', 'mg/dL'), ('1823-4', 'mg/L'), ('9622-2', 'ng/mL'), ('5631-7', 'ug/dL'), ('5724-0', 'ug/L'), ('77307-7', 'ug/dL'),
               ('97605-0', 'pg/mL'), ('77194-9', '{ratio}'), ('8664-5', '{PackYears}'), ('20563-3', '%'), ('3051-0', 'pg/mL'), ('13967-5', 'nmol/L'), ('1968-7', 'mg/dL'), ('14338-8', 'mg/dL'), ('2692-2', 'mosm/kg'), ('33037-3', 'mmol/L'),
               ('6873-4', 'mmol/L'), ('2744-1', '[pH]'), ('2963-7', 'ng/mL'), ('10365-5', 'ng/mL'), ('26465-5', '/uL'), ('2342-4', 'mg/dL'), ('3298-7', 'ug/mL'), ('3968-5', 'ug/mL'), ('3432-2', 'ug/mL'), ('6948-4', 'ug/mL'), ('6833-8', 'k[IU]/L'),
               ('6098-8', 'k[IU]/L'), ('6096-2', 'k[IU]/L'), ('6265-3', 'k[IU]/L'), ('6085-5', 'k[IU]/L'), ('15283-5', 'k[IU]/L'),
               ('789-8', '10*6/uL'), ('13945-1', '/[HPF]'), ('5821-4', '/[HPF]'), ('2161-8', 'mg/dL'), ('2336-6', 'g/dL'), ('27811-9', '%'), ('2639-3', 'ng/mL'), ('74103-3', 'ng/mL'), ('15069-8', 'umol/L'), ('25907-7', 'ug/g'),
               ('2668-2', 'ug/(24.h)'), ('38494-1', 'pg/mL'), ('2756-5', '[pH]'), ('2889-4', 'mg/(24.h)'), ('9279-1', '/min'), ('72514-3', '{score}'), ('8280-0', 'cm'), ('2703-7', 'mm[Hg]'), ('2019-8', 'mm[Hg]'), ('28542-9', 'fL'),
               ('74117-3', 'ug/mL'), ('14836-1', 'umol/L'),
               ('48498-0', 'mg/L'), ('14628-2', 'umol/L'), ('2338-2', 'pg/mL'), ('27882-0', 'pmol/L'), ('32554-8', 'nmol/L'), ('30552-4', 'ng/mL'), ('62419-7', 'ng/mL'),
               ('53622-7', '%'), ('91670-0', 'ng/L'), ('1668-3', 'ng/dL'), ('92665-9', 'pg/mL'),
               ('72089-6', '{score}'), ('75859-9', '{score}'), ('44760-7', '{score}'), ('98152-2', '{score}'), ('98488-0', '{score}'), ('75842-5', '{score}')) u(loinc, unit) USING (loinc) LEFT JOIN lab_range r USING (i, loinc)
  UNION ALL -- smoking status, asked of four in five
  SELECT 'Observation', patient(i), coding('http://loinc.org', '72166-2'), dx_date::VARCHAR, NULL, snomed(CASE WHEN is_smoker THEN '77176002' WHEN rnd(i, 'smoked') < 0.2 THEN '8517006' ELSE '266919005' END), NULL
  FROM p WHERE rnd(i, 'social') < 0.8 AND dx_date - birth_date > 15 * 365
  UNION ALL -- and how active they are
  SELECT 'Observation', patient(i), coding('http://loinc.org', '73985-4'), dx_date::VARCHAR, NULL, snomed(CASE WHEN rnd(i, 'active') < 0.45 THEN '228448000' ELSE '415510005' END), NULL
  FROM p WHERE rnd(i, 'activity asked') < 0.4 AND dx_date - birth_date > 15 * 365;

CREATE TABLE draw AS
  SELECT i, d, (dx_date - days(300) + days(rnd(i, 'draw' || d) * 2400))::DATE AS drawn
  FROM p LEFT JOIN death USING (i), range(1, 4) t(d) WHERE (d = 1 OR (d = 2 AND rnd(i, 'draws') < 0.2) OR (d = 3 AND rnd(i, 'draws') < 0.06)) AND drawn >= birth_date AND drawn < coalesce(death.died_on, today());
-- Blood from the first days in hospital with something acute.
INSERT INTO draw
  SELECT i, 3 + row_number() OVER (PARTITION BY i ORDER BY dx_date, diagnosis) AS d, (dx_date + days(rnd(i, 'admitted' || diagnosis) * 5))::DATE AS drawn
  FROM has_disease JOIN disease_acute USING (diagnosis) LEFT JOIN death USING (i) WHERE rnd(i, 'acute draw' || diagnosis) < 0.35 AND drawn BETWEEN DATE '2012-06-01' AND coalesce(died_on, today()) - 1 QUALIFY d < 10;
CREATE TABLE item AS
  SELECT i, d, n, material, drawn FROM draw, (VALUES (1, 'EDTA-PL', 1.0), (2, 'DNA', 0.7), (4, 'SERUM', 0.35), (5, 'EDTA-WB', 0.1)) m(n, material, share) WHERE rnd(i, 'kept' || d || n) < share
  UNION ALL
  SELECT i, row_number() OVER (PARTITION BY i ORDER BY h.dx_date, h.diagnosis, material) AS d, 3, CASE material WHEN 'swab' THEN 'NPSWAB' ELSE 'URINE' END, (h.dx_date + days(rnd(i, 'extra' || h.diagnosis) * CASE WHEN a.diagnosis IS NULL THEN 30 ELSE 5 END))::DATE AS taken_on
  FROM has_disease h JOIN disease_material USING (diagnosis) LEFT JOIN disease_acute a USING (diagnosis) LEFT JOIN death USING (i)
  WHERE material IN ('swab', 'urine') AND (a.diagnosis IS NOT NULL OR (i, h.diagnosis) IN (SELECT (i, diagnosis) FROM p)) AND rnd(i, 'collects' || h.diagnosis) < 0.6 AND taken_on BETWEEN DATE '2012-06-01' AND coalesce(died_on, today()) - 1 QUALIFY d < 10;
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
