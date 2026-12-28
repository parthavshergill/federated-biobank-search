-- Large academic system: clinical warehouse plus a separate specimen system.
-- Input files are in getvariable('native_dir').

CREATE TEMP MACRO native(name) AS TABLE FROM read_parquet(getvariable('native_dir') || '/' || name || '.parquet');

INSERT INTO cdm_source (source_release_date) VALUES (DATE '2026-12-01');

INSERT INTO person (person_id, gender_concept_id, person_source_value, birth_date)
  SELECT person_id, coalesce(concept_for('Gender', sex), 0), mrn::VARCHAR, birth_date FROM native('warehouse_person');

CREATE TEMP TABLE coded AS
  SELECT row_number() OVER (ORDER BY c.person_id, c.start_date, c.icd10cm) AS id, c.person_id, m.concept_id, m.domain_id, c.start_date
  FROM (SELECT *, icd10cm_prefix(icd10cm) AS prefix FROM native('warehouse_condition')) c JOIN (FROM icd10cm_map JOIN concept USING (concept_id)) m USING (prefix);

INSERT INTO condition_occurrence
  SELECT id, person_id, concept_id, start_date FROM coded WHERE domain_id = 'Condition'
  UNION ALL -- one code can name both the diabetes and what it has damaged, or a cancer's spread and where to
  SELECT -row_number() OVER (ORDER BY person_id, start_date, icd10cm), person_id, concept_for('SNOMED', snomed), start_date
  FROM native('warehouse_condition') JOIN (VALUES ('E1[01]\.2', '127013003'), ('E1[01]\.3[1-5]', '4855003'), ('E1[01]\.4', '230572002'), ('E1[01]\.3[1-5]1', '312912001'), ('E1[01]\.621', '371087003'), ('E1[01]\.1', '420422005'),
               ('C79\.31', '94225005'), ('C78\.7', '94381002'), ('C79\.51', '94222008'), ('C78\.0', '94391008'), ('C77', '94392001')) t(pattern, snomed) ON regexp_matches(icd10cm, '^' || pattern);

INSERT INTO drug_exposure
  SELECT row_number() OVER (), person_id, c.concept_id, start_date
  FROM native('warehouse_medication') JOIN concept c ON c.domain_id = 'Drug' AND drug_name = upper(c.concept_name) || ' INJ/TAB';

INSERT INTO procedure_occurrence
  SELECT row_number() OVER (), person_id, concept_for('SNOMED', snomed), performed_on
  FROM native('warehouse_procedure')
  JOIN (VALUES ('90651', '761841000'), ('90746', '16584000'), ('71250', '169069000'), ('77067', '71651007'), ('94660', '47545007'), ('E1390', '57485005'),
               ('72148', '113091000'), ('70553', '816077007'), ('74177', '169070004'), ('70450', '303653007'), ('78815', '82918005'), ('93306', '40701008'), ('93015', '76746007'), ('95810', '60554003'), ('52000', '142505009'), ('52235', '386791007'), ('29881', '13714004'), ('49505', '50465008'), ('55250', '22523008'), ('00790', '50697003'), ('90715', '399014008'), ('90707', '38598009'), ('90716', '737081007'), ('91300', '1156257007'), ('93000', '29303009'), ('76700', '16310003'), ('71046', '168537006'), ('57454', '392003006'), ('97110', '91251008'), ('94010', '127783003'), ('95819', '54550000'), ('77080', '241686001'), ('52601', '90199006'), ('59812', '11401008'), ('58670', '77543007'), ('58300', '65200003'), ('90837', '75516001'),
               ('E0784', '443263006'), ('95250', '439926003'), ('95910', '51110005'), ('95886', '42803009'), ('D7140', '55162003'), ('99195', '396540005'), ('PALLCARE', '103735009'), ('99377', '385763009'), ('69436', '429440003'), ('38221', '56241004'), ('92507', '5154007'), ('97165', '84478008'), ('43259', '450556004'), ('31600', '1303805000'), ('43246', '736158002'), ('32555', '91602002'), ('95004', '252515007'), ('11042', '225148005'), ('99183', '18678000'),
               ('46260', '24496007'), ('29827', '56060000'), ('44320', '398740003'), ('B4197', '225372007'), ('51702', '410024004'), ('01967', '18946005'), ('90734', '41088001'), ('90691', '15483003'), ('90717', '67308009'), ('19318', '59214008'),
               ('G0121', '444783004'),
               ('90686', '86198006'), ('90677', '12866006'), ('90750', '722215002'), ('90678', '1303503001'), ('61645', '21710002'), ('37187', '397028007'), ('43260', '712470002'), ('43274', '709197008'), ('52332', '428817001'), ('92920', '415070008'),
               ('50360', '70536003'), ('33533', '232717009'), ('19303', '172043006'), ('44140', '23968004'), ('32480', '173171007'), ('38240', '58390007'), ('38241', '234336002'), ('47000', '86259008'), ('50200', '7246002'), ('38228', '1156961008'), ('35301', '233296007'), ('49320', '73632009'),
               ('19301', '392021009'), ('44150', '26390003'), ('55866', '90470006'), ('58661', '83152002'), ('58150', '236886002'), ('50230', '108022006'), ('48150', '33149006'),
               ('43620', '53442002'), ('60240', '13619001'), ('77427', '1287742003'), ('47135', '18027006'), ('33945', '32413006'), ('32853', '88039007'), ('92928', '36969009'),
               ('93656', '18286008'), ('33208', '307280005'), ('27130', '52734007'), ('27447', '609588000'), ('90935', '302497006'), ('47562', '38102005'), ('59510', '11466000'),
               ('45378', '73761001'), ('94002', '40617009'), ('96413', '367336001'),
               ('43775', '427074001'), ('43644', '442338001'), ('51595', '108034003'), ('55700', '65575008'), ('58970', '52637005'), ('66170', '30880003'), ('66984', '54885007'), ('44950', '80146002'), ('93454', '33367005'),
               ('67028', '1397319005'), ('67036', '75732000'), ('33361', '773996000'), ('33405', '26212005'), ('58555', '233545006'), ('58100', '386802000'), ('19081', '122548005'), ('38500', '58347006'), ('38900', '396487001'),
               ('11104', '240977001'), ('96900', '31394004'), ('62270', '277762005'), ('61304', '25353009'), ('31622', '10847001'), ('43235', '76009000'), ('43107', '45900003'), ('38100', '234319005'), ('54530', '120001005'), ('61537', '53423001'),
               ('61863', '230861003'), ('27880', '397117006'), ('90945', '71192002'), ('36514', '20720000'), ('33249', '425934009'), ('33979', '232967006'), ('33946', '233573008'), ('22612', '55705006'), ('59409', '700000006'),
               ('59000', '34536000'), ('48554', '62438007'), ('65710', '60656008'), ('44705', '721036005'), ('36430', '116859006'), ('90870', '23835007'), ('90867', '264603002'), ('47120', '107963000'), ('50240', '81516001'),
               ('31254', '1220582003'), ('42826', '173422009'), ('57522', '54535009'), ('77373', '115959002'), ('55875', '152198000')) t(cpt, snomed) USING (cpt);

-- Lab results are already in the store's units.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id, range_low, range_high)
  SELECT row_number() OVER (), person_id, concept_for('LOINC', loinc), resulted_on, TRY_CAST(result AS DOUBLE),
         CASE result WHEN 'Positive' THEN concept_for('LOINC', 'LA6576-8') WHEN 'Negative' THEN concept_for('LOINC', 'LA6577-6') END,
         -- Ranges look like 3.5-5, <200 or >40.
         nullif(regexp_extract(reference_range, '^>?([0-9.]+)', 1), '')::DOUBLE, nullif(regexp_extract(reference_range, '[<-]([0-9.]+)$', 1), '')::DOUBLE
  FROM native('warehouse_lab')
  JOIN (VALUES ('HGB A1C', '4548-4'), ('LDL CALC', '13457-7'), ('EGFR CKD-EPI', '98979-8'), ('PSA TOTAL', '2857-1'), ('CRP', '1988-5'), ('NT-PROBNP', '33762-6'), ('TSH', '3016-3'), ('ALT', '1742-6'), ('TRAB', '5385-0'), ('TTG IGA', '31017-7'), ('CSF PTAU181', '72260-3'), ('PTAU181 PLASMA', '103675-5'), ('PTAU217', '104663-0'), ('ACE', '2742-5'), ('UPCR', '2890-2'),
               ('FACTOR VIII', '3209-4'), ('FLT3 D835', '92843-2'), ('IDH1 MUT', '100022-3'), ('IDH2 MUT', '100023-1'), ('P16 IHC', '49556-4'), ('SSA AB', '8093-7'), ('ACHR AB', '43625-3'),
               ('APOE MUT', '21619-2'), ('MTB NAA', '48174-7'), ('HCV RNA', '104715-8'), ('FVIII INHIBITOR', '3206-0'), ('HLA-B27', '4821-5'), ('ABL1 KD MUT', '55135-8'), ('CFTR MUT', '21654-9'),
               
               ('ER IHC', '16112-5'), ('PR IHC', '16113-3'), ('HER2 IHC', '85319-2'),
               ('TRIG', '2571-8'), ('HDL', '2085-9'), ('CHOL', '2093-3'), ('LP(A)', '10835-7'), ('GLUC FAST', '1558-6'), ('C-PEPTIDE', '1986-9'), ('LVEF', '10230-1'),
               ('HS-TNI', '89579-7'), ('D-DIMER', '48065-7'), ('URIC ACID', '3084-1'), ('TESTO', '2986-8'), ('E2', '2243-4'), ('LH', '10501-5'), ('FSH', '15067-2'), ('HCG', '19080-1'),
               ('FT4', '3024-7'), ('CORTISOL', '2143-6'), ('PTH', '2731-8'), ('CALCIUM', '17861-6'), ('VIT D', '1989-3'), ('B12', '2132-9'), ('CREAT', '2160-0'), ('UACR', '9318-7'),
               ('ALB', '1751-7'), ('AST', '1920-8'), ('ALP', '6768-6'), ('GGT', '2324-2'), ('TBILI', '1975-2'), ('LIPASE', '3040-3'), ('INR', '6301-6'), ('CALPRO', '38445-3'),
               ('ESR', '4537-7'), ('RF', '11572-5'), ('ANTI-CCP', '33935-8'), ('DSDNA', '5130-0'), ('C3', '4485-9'), ('C4', '4498-2'), ('IGG', '2465-3'), ('IGE', '19113-0'),
               ('EOS ABS', '711-2'), ('WBC', '6690-2'), ('NEUT ABS', '751-8'), ('LYMPH ABS', '731-0'), ('HGB', '718-7'), ('HCT', '4544-3'), ('PLT', '777-3'), ('FERRITIN', '2276-4'),
               ('CK', '2157-6'), ('CERULO', '2064-4'), ('LACTATE', '2524-7'), ('PCT', '33959-8'), ('IL-6', '26881-3'), ('CD4 ABS', '24467-3'), ('HIV VL', '20447-9'), ('AFP', '1834-1'),
               ('CEA', '2039-6'), ('CA 19-9', '24108-3'), ('CA 125', '10334-1'), ('CA 15-3', '6875-9'), ('CGA', '9811-1'), ('NFL', '101281-4'), ('CSF TAU', '30160-6'),
               ('CSF AB42', '33203-1'), ('FVC', '19868-9'), ('BMI', '39156-5'), ('SBP', '8480-6'), ('DBP', '8462-4'), ('EGFR MUT', '21665-5'), ('KRAS MUT', '21702-6'),
               ('ALK FISH', '78205-2'), ('ROS1 MUT', '102038-7'), ('BRAF V600E', '58415-1'), ('BRCA1 MUT', '21636-6'), ('BRCA2 MUT', '38530-2'), ('PIK3CA MUT', '60033-8'),
               ('TP53 MUT', '21739-8'), ('PD-L1 IHC', '83052-1'), ('MSI IHC', '62862-8'), ('HER2 TISSUE IHC', '18474-7'), ('ANA', '8061-4'), ('HBSAG', '5196-1'),
               ('SARS-COV-2 PCR', '94500-6'), ('HFE MUT', '21694-5'), ('C9ORF72 RPT', '81846-8'), ('CYP2C9 MUT', '80686-9'), ('VKORC1 MUT', '72512-7'), ('CYP2D6 MUT', '47403-1'), ('CYP2C19 MUT', '66489-6'), ('SLCO1B1 MUT', '93412-5'), ('CMV PCR', '30246-3'), ('THYROGLOBULIN AB', '15210-8'), ('B2GP1 IGG', '43914-1'), ('JO1 AB', '8076-2'), ('ROTAVIRUS AG', '17547-1'), ('HEV IGG', '14211-7'), ('UR GLUCOSE', '2349-9'), ('HSV1 IGG', '17850-9'), ('HSV2 IGG', '17851-7'), ('RHINOVIRUS PCR', '92130-4'), ('HMPV PCR', '92134-6'), ('ADENOVIRUS PCR', '96503-8'), ('FLT3 ITD', '79210-1'), ('TERT PROMOTER', '95778-7'), ('MEASLES IGG', '20479-2'), ('MUMPS IGG', '22415-4'), ('RUBELLA IGG', '25514-1'), ('VZV IGG', '19162-7'), ('URINE CULTURE', '630-4'), ('SPUTUM CULTURE', '624-7'), ('URATE CRYSTALS', '5816-4'), ('HLA-DQ2/DQ8', '43689-9'), ('CD20 IHC', '10438-0'), ('CD30 IHC', '10432-3'), ('KARYOTYPE', '29770-5'), ('DAT POLY', '1007-4'), ('FIT', '29771-3'), ('CSF OCB', '32358-4'), ('EBV DNA', '107925-0'),
               ('K', '2823-3'), ('NA', '2951-2'), ('CL', '2075-0'), ('HCO3', '1963-8'), ('BUN', '3094-0'), ('MG', '19123-9'), ('PHOS', '2777-1'), ('GLUC', '2345-7'), ('INSULIN', '20448-7'), ('MCV', '787-2'), ('RETIC', '4679-7'),
               ('MONO ABS', '742-7'), ('TP', '2885-2'), ('ADAMTS13', '53622-7'), ('CSF OREXIN A', '91670-0'), ('17-OH PROGESTERONE', '1668-3'), ('GDF15', '92665-9'), ('SAA', '48498-0'), ('BILE ACIDS', '14628-2'), ('GLUCAGON', '2338-2'), ('PROINSULIN', '27882-0'), ('THIAMINE', '32554-8'), ('VITAMIN B6', '30552-4'), ('GALECTIN 3', '62419-7'), ('RBC', '789-8'), ('UR RBC', '13945-1'), ('UR WBC', '5821-4'), ('UR CREAT', '2161-8'), ('GLOBULIN', '2336-6'), ('ANTITHROMBIN', '27811-9'), ('MYOGLOBIN', '2639-3'), ('NGAL', '74103-3'), ('FRUCTOSAMINE', '15069-8'), ('STOOL ELASTASE', '25907-7'), ('UR NOREPI 24H', '2668-2'), ('METANEPHRINE', '38494-1'), ('UR PH', '2756-5'), ('UR PROT 24H', '2889-4'), ('RESP RATE', '9279-1'), ('PAIN SCORE', '72514-3'), ('WAIST', '8280-0'), ('PO2 ART', '2703-7'), ('PCO2 ART', '2019-8'), ('MPV', '28542-9'), ('ADALIMUMAB', '74117-3'), ('METHOTREXATE', '14836-1'), ('BASO PCT', '706-2'), ('NEUT PCT', '770-8'), ('RDW', '788-0'), ('MCH', '785-6'), ('PROTEIN C ACT', '27819-2'), ('PROTEIN S ACT', '27822-6'), ('TRANSFERRIN', '3034-6'), ('TIBC', '2500-7'), ('CD3 ABS', '8122-4'), ('TREG PCT', '80700-8'), ('IL-1B', '13629-1'), ('IL-2', '33939-0'), ('IL-4', '27161-9'), ('IL-5', '33938-2'), ('IL-13', '33822-8'), ('IL-18', '33823-6'), ('VIT C', '1903-4'), ('VIT E', '1823-4'), ('VIT K', '9622-2'), ('COPPER', '5631-7'), ('SELENIUM', '5724-0'), ('LEAD', '77307-7'), ('UCH-L1', '97605-0'), ('ABI', '77194-9'), ('PACK YEARS', '8664-5'), ('COHB', '20563-3'), ('FT3', '3051-0'), ('SHBG', '13967-5'), ('DBILI', '1968-7'), ('PREALBUMIN', '14338-8'), ('OSMO', '2692-2'), ('ANION GAP', '33037-3'), ('BHB', '6873-4'), ('ART PH', '2744-1'), ('GH', '2963-7'), ('COTININE', '10365-5'), ('CSF WBC', '26465-5'), ('CSF GLUC', '2342-4'), ('ACETAMINOPHEN', '3298-7'), ('PHENYTOIN', '3968-5'), ('CARBAMAZEPINE', '3432-2'), ('LAMOTRIGINE', '6948-4'), ('CAT IGE', '6833-8'), ('DOG IGE', '6098-8'), ('DUST MITE IGE', '6096-2'), ('GRASS IGE', '6265-3'), ('RAGWEED IGE', '6085-5'), ('BIRCH IGE', '15283-5'), ('GLUC 2H OGTT', '1518-0'), ('CK-MB', '13969-1'), ('ZINC', '5763-8'), ('VIT A', '2923-1'), ('CTX', '41171-0'), ('UR CA 24H', '6874-2'), ('UR OXALATE 24H', '2701-1'), ('LEVETIRACETAM', '30471-7'), ('SPERM CONC', '9780-8'), ('EGG IGE', '6106-9'), ('MILK IGE', '7258-7'), ('CASHEW IGE', '6718-1'), ('AHI', '69990-0'), ('CD8 ABS', '14135-8'), ('NK ABS', '20402-4'), ('IL-17A', '82334-4'), ('IGG1', '2466-1'), ('IGG2', '2467-9'), ('IGG4', '2469-5'), ('ETHANOL', '5640-8'), ('LDH', '14804-9'), ('PT', '5902-2'), ('PTT', '14979-9'), ('FIBRINOGEN', '3255-7'), ('IRON', '2498-4'), ('TSAT', '2502-3'), ('FOLATE', '2284-8'), ('HAPTO', '4542-7'), ('AMYLASE', '1798-8'),
               ('HS-CRP', '30522-7'), ('HCY', '13965-9'), ('APO A1', '1869-7'), ('APO B', '1884-6'), ('IGF-1', '2484-4'), ('AMH', '38476-8'), ('PROLACTIN', '2842-3'), ('DHEA-S', '2191-5'), ('PROG', '2839-9'), ('CALCITONIN', '1992-7'),
               ('ACTH', '2141-0'), ('ALDO', '1763-2'), ('HGB F', '4576-5'), ('PHE', '14875-9'), ('M-SPIKE', '33358-3'), ('FLC RATIO', '48378-4'), ('B2M', '1952-1'), ('MOCA', '72172-0'), ('MMSE', '72106-8'), ('PHQ-9', '44261-6'),
               ('GAD-7', '70274-6'), ('ECOG', '89247-1'), ('HBV DNA', '42595-9'), ('IGA', '2458-8'), ('IGM', '2472-9'), ('A1AT', '1825-9'), ('TRYPTASE', '21582-2'), ('BNP', '30934-4'), ('HS-TNT', '67151-1'), ('FEV1', '20150-9'),
               ('FEV1/FVC', '19926-5'), ('DLCO', '19911-7'), ('HR', '8867-4'), ('SPO2', '59408-5'), ('TEMP', '8310-5'), ('WEIGHT', '29463-7'), ('HEIGHT', '8302-2'), ('CYSTATIN C', '33863-2'), ('NSE', '15060-7'), ('HE4', '55180-4'),
               ('PSA FREE', '10886-0'), ('TG', '3013-0'), ('TNF-A', '3074-2'), ('IL-8', '33211-4'), ('IL-10', '26848-2'), ('IFN-G', '27415-9'), ('VEGF', '34694-0'), ('TPO AB', '8099-4'), ('GAD65', '13926-1'), ('PEANUT IGE', '6206-7'),
               ('LEPTIN', '21365-2'), ('ADIPONECTIN', '47828-9'), ('DXA SPINE', '24966-4'), ('GFAP', '97604-3'), ('SFLT/PLGF', '74757-6'), ('FACTOR IX', '3187-2'), ('VWF RCO', '107378-2'), ('BCR-ABL IS', '69380-4'), ('SWEAT CL', '2077-6'),
               ('ELF', '88055-9'), ('LIVER STIFF', '77615-3'), ('AMMONIA', '22763-7'), ('IOP', '56844-4'), ('FENO', '96269-6'), ('APGAR5', '9274-2'), ('GA WEEKS', '49051-6'), ('BIRTH WT', '8339-4'), ('CSF PROT', '2880-3'), ('LITHIUM', '14334-7'),
               ('TACRO', '11253-2'), ('VANCO', '20578-1'), ('CYCLOSPORINE', '3520-4'), ('DIGOXIN', '10535-3'), ('VALPROATE', '4086-5'), ('INFLIXIMAB', '39803-2'), ('A-GAL', '1813-5'), ('RENIN', '2915-7'), ('CD19 ABS', '8116-6'), ('EPO', '15061-5'),
               ('FREE T', '2991-8'), ('BLOOD CULTURE', '600-7'), ('HPV HR DNA', '82675-0'), ('FLU A PCR', '92142-9'), ('FLU B PCR', '92141-1'), ('RSV PCR', '92131-2'), ('SARS2 AB', '94762-2'), ('TREP AB', '22587-0'), ('HCV AB', '16128-1'),
               ('HBSAB', '22322-2'), ('HBCAB', '16933-4'), ('HBEAG', '31844-4'), ('HIV AG/AB', '56888-1'), ('HP STOOL AG', '17780-8'), ('CDIFF PCR', '54067-4'), ('STREP A', '18481-2'), ('MALARIA AG', '50687-3'), ('DENGUE NS1', '91064-6'),
               ('ZIKA RNA', '91078-6'), ('CMV IGG', '22244-8'), ('EBNA', '22296-8'), ('TB IGRA', '71773-6'), ('LYME AB', '11006-4'), ('CT NAA', '21613-5'), ('MRSA CULTURE', '13317-3'), ('ANCA', '17351-8'), ('MPO AB', '17316-1'),
               ('PR3 AB', '63310-7'), ('AQP4 IGG', '43638-6'), ('MOG IGG', '91545-4'), ('MUSK AB', '38362-0'), ('PLA2R AB', '82991-1'), ('SMITH AB', '31627-3'), ('RNP AB', '8091-1'), ('SCL-70', '8092-9'), ('CENTROMERE', '16137-2'),
               ('CARDIOLIPIN', '27183-3'), ('LUPUS AC', '40647-0'), ('AMA', '14236-4'), ('ASMA', '14252-1'), ('ISLET AB', '31547-3'), ('DSG3', '63219-0'), ('RET FUSION', '90927-5'), ('MET AMP', '90926-7'), ('MET MUT', '100026-4'),
               ('NTRK FUSION', '93813-4'), ('JAK2 V617F', '43399-5'), ('CALR MUT', '77174-1'), ('ESR1 MUT', '104295-1'), ('ATM MUT', '21624-2'), ('NRAS MUT', '21719-0'), ('BRAF MUT', '58483-9'), ('FGFR2 FUSION', '95784-5'),
               ('FGFR3 MUT', '21676-2'), ('NPM1 MUT', '54448-6'), ('KIT EX11', '77171-7'), ('PDGFRA MUT', '104293-6'), ('FRA IHC', '105010-3'), ('MGMT METH', '60252-4'), ('MYCN AMP', '93796-1'), ('KI-67 IHC', '33055-5'), ('AR IHC', '49457-5'),
               ('MYD88 MUT', '96969-1'), ('PML-RARA', '21551-7'), ('APC MUT', '20990-8'), ('MLH1 MUT', '41086-0'), ('MSH2 MUT', '41084-5'), ('RB1 MUT', '21731-5'), ('LRRK2 MUT', '53876-9'), ('GBA MUT', '41104-1'), ('SMN1 MUT', '41053-0'),
               ('HTT CAG', '21763-8'), ('SOD1 MUT', '40833-6'), ('NF1 MUT', '21717-4'), ('TSC2 MUT', '48980-7'), ('PKD MUT', '46207-7'), ('HBB MUT', '21689-5'), ('TTR MUT', '48033-5'), ('LDLR MUT', '56159-7'), ('SERPINA1 MUT', '21723-2'),
               ('DMD MUT', '21247-2'), ('MECP2 MUT', '35137-9'), ('FMR1 CGG', '21759-6'), ('F5 MUT', '21667-1'), ('F2 MUT', '24475-6'), ('HLA-B5701', '50956-2'), ('DPYD MUT', '45284-7'), ('RET MUT', '21733-1'),
               ('PD-L1 TPS', '105304-0'), ('PD-L1 CPS', '105303-2'), ('ER PCT', '85329-1'), ('PR PCT', '85325-9'), ('KI-67 PCT', '29593-1'), ('TMB', '94076-7'), ('GLEASON', '35266-6'), ('NOTTINGHAM', '44648-4'), ('BRESLOW', '92839-0'), ('NIHSS', '72089-6'), ('MRS', '75859-9'), ('MELD', '44760-7'), ('CHILD-PUGH', '98152-2'), ('FIB-4', '98488-0'), ('CDAI', '75842-5')) t(test_name, loinc)
    USING (test_name);
-- Only mutations that were found are reported.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_concept_id)
  SELECT -2000000000 - row_number() OVER (), person_id, concept_for('ClinVar', variant), reported_on, concept_for('LOINC', 'LA6576-8')
  FROM native('warehouse_variant') JOIN (VALUES
    ('KRAS G12C', '12578'), ('KRAS G12D', '12582'), ('KRAS G12V', '12583'), ('KRAS G12R', '12579'), ('KRAS G13D', '12580'), ('KRAS Q61H', '177881'), ('EGFR L858R', '16609'), ('EGFR T790M', '16613'), ('EGFR EX19DEL', '163343'),
    ('BRAF V600K', '375941'), ('NRAS Q61R', '13900'), ('NRAS Q61K', '73058'), ('PIK3CA H1047R', '13652'), ('PIK3CA E545K', '13655'), ('PIK3CA E542K', '31944'), ('TP53 R175H', '12374'), ('TP53 R273H', '12366'), ('TP53 R248Q', '12356'),
    ('IDH1 R132H', '156444'), ('IDH2 R140Q', '14716'), ('IDH2 R172K', '375987'), ('ESR1 D538G', '3764845'), ('ESR1 Y537S', '3257895'), ('FGFR3 S249C', '16339'), ('MYD88 L265P', '37055'), ('CFTR F508del', '7105'), ('CFTR G551D', '7120'),
    ('HBB E6V', '15333'), ('APOE E4', '17864'), ('APOE E2', '17848'), ('LRRK2 G2019S', '1940'), ('GBA N370S', '4290'), ('GBA L444P', '4288'), ('BRCA1 185delAG', '17662'), ('BRCA1 5382insC', '17677'), ('BRCA2 6174delT', '9325'),
    ('TTR V122I', '13426'), ('TTR V30M', '13417'), ('SERPINA1 E342K', '17967'), ('SERPINA1 E264V', '17969'), ('SOD1 A4V', '14763'), ('HFE C282Y', '9'), ('HFE H63D', '10'), ('F5 R506Q', '642'), ('KIT D816V', '13852'),
    ('APC I1307K', '822'), ('RET M918T', '13919'), ('CFTR G542X', '7115')) t(name, variant) USING (name);
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date)
  SELECT -3000000000 - row_number() OVER (), person_id, concept_for('SNOMED', code), graded_on
  FROM native('warehouse_grading') JOIN (VALUES
    ('Tumor grade', 'G1', '1228848004'), ('Tumor grade', 'G2', '1228850007'), ('Tumor grade', 'G3', '1228851006'), ('Tumor grade', 'G4', '1228852004'), ('Gleason grade group', '1', '860742008'), ('Gleason grade group', '2', '860743003'),
    ('Gleason grade group', '3', '860744009'), ('Gleason grade group', '4', '860745005'), ('Gleason grade group', '5', '860746006'), ('HER2', 'Low', '1381317004'), ('NYHA', 'I', '420300004'), ('NYHA', 'II', '421704003'),
    ('NYHA', 'III', '420913000'), ('NYHA', 'IV', '422293003')) t(scale, answer, code) USING (scale, answer);
-- This system records metastasis only as a secondary-cancer diagnosis code, so
-- the first such code dates it.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
  SELECT -min(id), person_id, concept_id, min(start_date), NULL, NULL
  FROM coded WHERE domain_id = 'Measurement' GROUP BY person_id, concept_id;

-- Stage groups can have a letter, such as IIA.
INSERT INTO measurement (measurement_id, person_id, measurement_concept_id, measurement_date, value_as_number, value_as_concept_id)
  SELECT -1000000000 - row_number() OVER (ORDER BY person_id), person_id, concept_for('SNOMED', code), staged_on, NULL, NULL
  FROM native('warehouse_staging') JOIN (VALUES ('I', '13104003'), ('II', '60333009'), ('III', '50283003'), ('IV', '2640006')) t(stage, code) ON stage = rtrim(stage_group, 'ABC');

-- The specimen system pads MRNs ("MRN-00000042"). Participants whose MRN has no
-- match in the warehouse are left out: we can't say what disease they had.
CREATE TEMP TABLE participants AS
  SELECT sp.*, p.person_id
  FROM native('lims_participant') sp JOIN native('warehouse_person') p ON p.mrn = CAST(replace(sp.mrn, 'MRN-', '') AS BIGINT);
CREATE TEMP TABLE linked AS
  SELECT s.*, person_id, consent, consent_form, allows_industry, allows_genetics, allows_ai, row_number() OVER (ORDER BY s.label) AS specimen_id
  FROM native('lims_specimen') s JOIN participants USING (participant);

INSERT INTO observation (observation_id, person_id, observation_concept_id, observation_date)
  SELECT row_number() OVER (), * FROM (
    SELECT person_id, concept_for('SNOMED', CASE cohort WHEN 'Healthy volunteer' THEN '102512003' ELSE '102506008' END), enrolled_on FROM participants WHERE cohort IN ('Healthy volunteer', 'Healthy child')
    UNION ALL
    SELECT person_id, concept_for('SNOMED', snomed), start_date FROM native('warehouse_condition')
    JOIN (VALUES ('F17.21', '77176002'), ('F17.29', '722499006'), ('Z79.3', '13197004'), ('Z87.891', '8517006'), ('Z34', '77386006'), ('Z78.0', '76498008'), ('Z80.3', '429740004'), ('Z80.9', '275937001'), ('Z83.3', '160303001'), ('Z82.0', '394877006'), ('Z82.49', '297242006'), ('Z39.1', '413712001'), ('Z72.3', '415510005'), ('Z82.3', '275104002'), ('Z80.0', '1421000119104'), ('Z59.0', '32911000'), ('Z52.4', '105456007')) t(code, snomed) ON starts_with(icd10cm, code)
    UNION ALL
    SELECT person_id, concept_for('SNOMED', '419099009'), death_date FROM native('warehouse_person') WHERE death_date IS NOT NULL
    UNION ALL
    SELECT person_id, concept_for('SNOMED', '266919005'), asked_on FROM native('warehouse_social') WHERE tobacco = 'Never'
    UNION ALL
    SELECT person_id, concept_for('SNOMED', CASE alcohol WHEN 'Current' THEN '219006' WHEN 'Former' THEN '82581004' ELSE '105542008' END), asked_on FROM native('warehouse_social') WHERE alcohol IS NOT NULL
    UNION ALL
    SELECT person_id, concept_for('SNOMED', CASE periods WHEN 'Regular' THEN '22636003' ELSE '76498008' END), asked_on FROM native('warehouse_social') WHERE periods IS NOT NULL
    UNION ALL
    SELECT person_id, concept_for('SNOMED', code), typed_on FROM native('warehouse_blood_group')
    JOIN (VALUES ('A', '112144000'), ('B', '112149005'), ('AB', '165743006'), ('O', '58460004'), ('+', '165747007'), ('-', '165746003')) t(part, code) ON part IN (rtrim(blood_group, '+-'), right(blood_group, 1)));
-- The oncology log: when each line of therapy started and how the tumor responded, once for each of its drugs.
INSERT INTO observation (observation_id, person_id, observation_concept_id, observation_date, drug_concept_id)
  SELECT -row_number() OVER (), * FROM (
    WITH log AS (SELECT o.*, c.concept_id AS drug FROM (SELECT *, unnest(string_split(regimen, ' + ')) AS name FROM native('warehouse_oncology')) o JOIN concept c ON c.vocabulary_id = 'RxNorm' AND upper(c.concept_name) = o.name)
    SELECT person_id, concept_for('SNOMED', ['708255002', '708256001', '708257005'][line_no]), started_on, drug FROM log
    UNION ALL
    SELECT person_id, concept_for('SNOMED', CASE best_response WHEN 'complete' THEN '399056007' WHEN 'partial' THEN '399204005' END), responded_on, drug FROM log WHERE best_response IS NOT NULL
    UNION ALL
    SELECT person_id, concept_for('SNOMED', '1371415000'), progressed_on, drug FROM log WHERE progressed_on IS NOT NULL);

INSERT INTO specimen (specimen_id, person_id, specimen_concept_id, specimen_date, anatomic_site_concept_id, specimen_source_id)
  SELECT specimen_id, person_id, concept_for('SNOMED', t.code), collected_on, concept_for('SNOMED', o.code), label
  FROM linked
  LEFT JOIN (VALUES ('Whole Blood', '258580003'), ('Plasma (EDTA)', '119361006'), ('Plasma (Streck)', '119361006'), ('Plasma (Heparin)', '119361006'), ('Serum', '119364003'), ('DNA', '258566005'), ('FFPE Block', '441652008'), ('Frozen Tissue', '119376003'),
                    ('Stool', '119339001'), ('Urine', '122575003'), ('CSF', '258450006'), ('Synovial Fluid', '119332005'), ('NP Swab', '258500001'),
                    ('Buffy Coat', '258587000'), ('RNA', '441673008'), ('Bone Marrow', '119359002'), ('Saliva', '119342007'),
                    ('PBMC', '404798000'), ('Cord Blood', '122556008'), ('Sputum', '119334006'), ('BAL', '258607008'), ('Breast Milk', '446676001'), ('Amniotic Fluid', '119373006'),
               ('Placenta', '122736005'), ('Pleural Fluid', '418564007'), ('Ascites', '309201001'), ('Semen', '119347001'), ('Aqueous Humor', '258444001'), ('Nasal Swab', '697989009'), ('Vitreous', '258438000'), ('Tears', '122594008'), ('Dried Blood Spot', '440500007'), ('Hair', '119326000'), ('Cervical Swab', '258524009'), ('Pericardial Fluid', '122571007'), ('Fibroblasts', '119333000'), ('Lymphoblastoid Line', '441518000'), ('Throat Swab', '258529004'), ('Buccal Swab', '733104004'), ('Rectal Swab', '258528007'),
               ('Skin Swab', '258503004'), ('Nail', '119327009'), ('Bile', '119341000'), ('Meconium', '119340004'), ('Stone', '119350003'), ('Menstrual Blood', '119345009'), ('Umbilical Cord', '258436001'), ('Tracheal Aspirate', '445447003'),
               ('Wound Swab', '258531008'), ('Sweat', '122569007'), ('Red Cells', '119351004'), ('Platelet Rich Plasma', '119363009'),
               ('Vaginal Swab', '258520000')) t(specimen_class, code)
    USING (specimen_class)
  LEFT JOIN (VALUES ('breast', '76752008'), ('lung', '39607008'), ('colon', '71854001'), ('prostate', '41216001'), ('kidney', '64033007'), ('heart', '80891009'),
                    ('pancreas', '15776009'), ('ovary', '15497006'), ('skin', '39937001'), ('brain', '12738006'), ('liver', '10200004'), ('aorta', '15825003'), ('carotid artery', '69105007'),
                    ('bladder', '89837001'), ('stomach', '69695003'), ('esophagus', '32849002'), ('oropharynx', '31389004'), ('thyroid', '69748006'), ('cervix', '71252005'),
               ('uterus', '35039007'), ('rectum', '34402009'), ('testis', '40689003'), ('lymph node', '59441001'), ('muscle', '71616004'), ('bone', '272673000'),
               ('small intestine', '30315005'), ('placenta', '78067005'), ('nose', '45206002'), ('adrenal', '23451007'), ('duodenum', '38848004'), ('larynx', '4596009'),
               ('adipose', '55603005'), ('vein', '29092000'), ('artery', '51114001'), ('gallbladder', '28231008'), ('bile duct', '28273000'), ('spleen', '78961009'), ('thymus', '9875009'), ('tonsil', '75573002'), ('eye', '81745001'),
               ('retina', '5665001'), ('cornea', '28726007'), ('spinal cord', '2748008'), ('peripheral nerve', '84782009'), ('cartilage', '309312004'), ('synovium', '64331004'), ('tendon', '13024002'), ('pituitary', '56329008'),
               ('parathyroid', '111002'), ('hippocampus', '5366008'), ('ileum', '34516001'), ('appendix', '66754008'), ('endometrium', '2739003'), ('fallopian tube', '31435000'), ('salivary gland', '385294005'), ('gingiva', '113279002'),
               ('heart valve', '17401000'), ('mouth', '74262004')) o(organ, code)
    USING (organ);

-- Time to processing is not recorded here. The tube is part of the name for plasma only.
INSERT INTO specimen_inventory (specimen_id, parent_specimen_id, is_available, volume_ml, freeze_thaw_cycles, tube_type, preservation, tissue_status, tumor_origin, tumor_percent, viability_percent, cells_millions)
  SELECT l.specimen_id, parent.specimen_id, l.storage_status = 'Stored', l.volume_ul / 1000, l.thaw_count,
         CASE l.specimen_class WHEN 'Plasma (EDTA)' THEN 'edta' WHEN 'Plasma (Streck)' THEN 'cfdna-stabilizer' WHEN 'Plasma (Heparin)' THEN 'heparin' END,
         CASE WHEN l.specimen_class = 'FFPE Block' THEN 'formalin-fixed' ELSE 'frozen' END,
         CASE WHEN l.pathology IS NULL THEN NULL WHEN l.pathology = 'Tumor' THEN 'tumor' WHEN l.pathology = 'Adjacent normal' THEN 'normal-adjacent' WHEN l.pathology = 'Lesional' THEN 'affected' WHEN l.pathology = 'Normal' THEN 'normal'
              ELSE error('unknown pathology label: ' || l.pathology) END,
         CASE l.tumor_origin WHEN 'Primary' THEN 'primary' WHEN 'Metastatic' THEN 'metastasis' END, l.tumor_pct, l.viability_pct, l.cells_million
  FROM linked l LEFT JOIN linked parent ON parent.label = l.parent_label;

INSERT INTO specimen_analysis
  SELECT specimen_id, analysis FROM native('lims_assay')
  JOIN (VALUES ('WGS 30x', 'whole-genome-sequencing'), ('SNP Array', 'genotyping-array'), ('RNA-Seq', 'rna-sequencing'), ('Olink', 'proteomics'),
               ('EPIC Array', 'dna-methylation'), ('Tumor Panel', 'targeted-sequencing'), ('Single-Cell RNA', 'single-cell-rna-sequencing'), ('Metabolomics', 'metabolomics')) t(assay, analysis) USING (assay)
  JOIN linked USING (label);

-- Consent is per participant. What a form didn't ask isn't permitted. A status we don't know
-- gives no basis, which stops the build.
INSERT INTO specimen_consent
  SELECT specimen_id, CASE WHEN consent IN ('Active', 'Withdrawn') THEN 'biobank consent form ' || consent_form END, DATE '2026-12-01' FROM linked;
INSERT INTO specimen_permitted_use
  SELECT specimen_id, 'academic-research' FROM linked WHERE consent = 'Active'
  UNION ALL SELECT specimen_id, 'commercial-research' FROM linked WHERE consent = 'Active' AND allows_industry = 'Yes'
  UNION ALL SELECT specimen_id, 'genetic-research' FROM linked WHERE consent = 'Active' AND allows_genetics = 'Yes'
  UNION ALL SELECT specimen_id, 'ai-training' FROM linked WHERE consent = 'Active' AND allows_ai = 'Yes';
