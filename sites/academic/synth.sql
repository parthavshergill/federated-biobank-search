-- Fake native data for a large academic system: a clinical warehouse and a
-- separate specimen system that write the same MRN differently.
-- Starts from the people in tools/dev/patients.sql. The exports table says which files to write.

-- Clinical warehouse: MRNs are plain numbers. Diagnoses are ICD-10-CM, procedures CPT,
-- drugs and lab tests are names.
CREATE TABLE warehouse_person AS
  SELECT 500000 + i AS person_id, i AS mrn, CASE WHEN is_female THEN 'F' ELSE 'M' END AS sex, birth_date, death.died_on AS death_date FROM p LEFT JOIN death USING (i);
CREATE TABLE warehouse_condition AS
  SELECT 500000 + i AS person_id, icd10cm, on_date AS start_date FROM condition
  UNION ALL
  SELECT 500000 + i, CASE site WHEN 'liver' THEN 'C78.7' WHEN 'bone' THEN 'C79.51' WHEN 'lung' THEN 'C78.00' ELSE 'C79.31' END, on_date FROM mets
  UNION ALL -- lymph node spread, which is not distant metastasis
  SELECT 500000 + i, 'C77.3', (dx_date + days(10))::DATE FROM p WHERE spreads AND rnd(i, 'node') < 0.3
  UNION ALL -- smoking, vaping, contraception, pregnancy, breastfeeding, menopause, exercise and family history are recorded as diagnosis codes here
  SELECT 500000 + i, 'F17.210', dx_date FROM p WHERE is_smoker
  UNION ALL
  SELECT 500000 + i, 'F17.290', dx_date FROM p WHERE dx_date > DATE '2015-01-01' AND dx_date - birth_date BETWEEN 15 * 365 AND 45 * 365 AND rnd(i, 'vapes') < 0.1
  UNION ALL
  SELECT 500000 + i, 'Z79.3', dx_date FROM p WHERE is_female AND dx_date - birth_date BETWEEN 16 * 365 AND 44 * 365 AND rnd(i, 'contraception') < 0.25 AND diagnosis NOT IN ('pregnancy', 'twin-pregnancy', 'female-infertility')
  UNION ALL
  SELECT 500000 + i, 'Z87.891', dx_date FROM p WHERE NOT is_smoker AND rnd(i, 'smoked') < 0.2 AND dx_date - birth_date > 30 * 365
  UNION ALL
  SELECT 500000 + i, 'Z34.90', dx_date FROM p WHERE diagnosis IN ('pregnancy', 'preeclampsia', 'preterm-labor', 'gestational-diabetes', 'miscarriage', 'gestational-hypertension', 'fetal-growth-restriction', 'ectopic-pregnancy', 'twin-pregnancy', 'stillbirth', 'placenta-previa', 'placental-abruption', 'postpartum-hemorrhage', 'ruptured-membranes', 'chorioamnionitis', 'hyperemesis', 'hellp', 'eclampsia', 'polyhydramnios')
  UNION ALL
  SELECT 500000 + i, 'Z39.1', (dx_date + days(280))::DATE AS nursing_on FROM p WHERE diagnosis IN ('pregnancy', 'gestational-diabetes', 'gestational-hypertension', 'postpartum-depression') AND rnd(i, 'nursing') < 0.4 AND nursing_on < today()
  UNION ALL
  SELECT 500000 + i, 'Z52.4', dx_date FROM p WHERE diagnosis = 'healthy-donor' AND rnd(i, 'gives a kidney') < 0.04 AND dx_date - birth_date > 18 * 366
  UNION ALL
  SELECT 500000 + i, 'Z78.0', dx_date FROM p WHERE is_female AND dx_date - birth_date > 55 * 365 AND rnd(i, 'menopause') < 0.4
  UNION ALL
  SELECT 500000 + i, 'Z80.3', dx_date FROM p WHERE rnd(i, 'family') < CASE WHEN diagnosis = 'breast-cancer' THEN 0.2 ELSE 0.04 END
  UNION ALL
  SELECT 500000 + i, code, dx_date FROM p, (VALUES ('Z80.9', 0.12), ('Z83.3', 0.15), ('Z82.0', 0.03), ('Z82.49', 0.18), ('Z72.3', 0.08), ('Z82.3', 0.1), ('Z80.0', 0.06), ('Z59.00', 0.006)) t(code, share) WHERE rnd(i, 'family ' || code) < share AND dx_date - birth_date > 18 * 365;
CREATE TABLE warehouse_medication AS
  SELECT 500000 + i AS person_id, upper(drug) || ' INJ/TAB' AS drug_name, on_date AS start_date FROM drug;
CREATE TABLE warehouse_procedure AS SELECT 500000 + i AS person_id, cpt, on_date AS performed_on FROM procedure;
-- The normal range is printed as text: 3.5-5, <200 or >40.
CREATE TABLE warehouse_lab AS
  SELECT 500000 + i AS person_id, n.test_name, value::VARCHAR AS result, on_date AS resulted_on,
         CASE WHEN r.low IS NULL THEN '<' || r.high WHEN r.high IS NULL THEN '>' || r.low ELSE r.low || '-' || r.high END AS reference_range
  FROM lab JOIN (VALUES ('4548-4', 'HGB A1C'), ('13457-7', 'LDL CALC'), ('98979-8', 'EGFR CKD-EPI'), ('2857-1', 'PSA TOTAL'), ('1988-5', 'CRP'),
                        ('33762-6', 'NT-PROBNP'), ('3016-3', 'TSH'), ('1742-6', 'ALT'), ('5385-0', 'TRAB'), ('31017-7', 'TTG IGA'), ('72260-3', 'CSF PTAU181'), ('103675-5', 'PTAU181 PLASMA'), ('104663-0', 'PTAU217'), ('2742-5', 'ACE'), ('2890-2', 'UPCR'),
               ('3209-4', 'FACTOR VIII'),
               ('2571-8', 'TRIG'), ('2085-9', 'HDL'), ('2093-3', 'CHOL'), ('10835-7', 'LP(A)'), ('1558-6', 'GLUC FAST'), ('1986-9', 'C-PEPTIDE'), ('10230-1', 'LVEF'),
               ('89579-7', 'HS-TNI'), ('48065-7', 'D-DIMER'), ('3084-1', 'URIC ACID'), ('2986-8', 'TESTO'), ('2243-4', 'E2'), ('10501-5', 'LH'), ('15067-2', 'FSH'), ('19080-1', 'HCG'),
               ('3024-7', 'FT4'), ('2143-6', 'CORTISOL'), ('2731-8', 'PTH'), ('17861-6', 'CALCIUM'), ('1989-3', 'VIT D'), ('2132-9', 'B12'), ('2160-0', 'CREAT'), ('9318-7', 'UACR'),
               ('1751-7', 'ALB'), ('1920-8', 'AST'), ('6768-6', 'ALP'), ('2324-2', 'GGT'), ('1975-2', 'TBILI'), ('3040-3', 'LIPASE'), ('6301-6', 'INR'), ('38445-3', 'CALPRO'),
               ('4537-7', 'ESR'), ('11572-5', 'RF'), ('33935-8', 'ANTI-CCP'), ('5130-0', 'DSDNA'), ('4485-9', 'C3'), ('4498-2', 'C4'), ('2465-3', 'IGG'), ('19113-0', 'IGE'),
               ('711-2', 'EOS ABS'), ('6690-2', 'WBC'), ('751-8', 'NEUT ABS'), ('731-0', 'LYMPH ABS'), ('718-7', 'HGB'), ('4544-3', 'HCT'), ('777-3', 'PLT'), ('2276-4', 'FERRITIN'),
               ('2157-6', 'CK'), ('2064-4', 'CERULO'), ('2524-7', 'LACTATE'), ('33959-8', 'PCT'), ('26881-3', 'IL-6'), ('24467-3', 'CD4 ABS'), ('20447-9', 'HIV VL'), ('1834-1', 'AFP'),
               ('2039-6', 'CEA'), ('24108-3', 'CA 19-9'), ('10334-1', 'CA 125'), ('6875-9', 'CA 15-3'), ('9811-1', 'CGA'), ('101281-4', 'NFL'), ('30160-6', 'CSF TAU'),
               ('33203-1', 'CSF AB42'), ('19868-9', 'FVC'), ('39156-5', 'BMI'), ('8480-6', 'SBP'), ('8462-4', 'DBP'),
               ('2823-3', 'K'), ('2951-2', 'NA'), ('2075-0', 'CL'), ('1963-8', 'HCO3'), ('3094-0', 'BUN'), ('19123-9', 'MG'), ('2777-1', 'PHOS'), ('2345-7', 'GLUC'), ('20448-7', 'INSULIN'), ('787-2', 'MCV'), ('4679-7', 'RETIC'),
               ('742-7', 'MONO ABS'), ('2885-2', 'TP'), ('14804-9', 'LDH'), ('5902-2', 'PT'), ('14979-9', 'PTT'), ('3255-7', 'FIBRINOGEN'), ('2498-4', 'IRON'), ('2502-3', 'TSAT'), ('2284-8', 'FOLATE'), ('4542-7', 'HAPTO'), ('1798-8', 'AMYLASE'),
               ('30522-7', 'HS-CRP'), ('13965-9', 'HCY'), ('1869-7', 'APO A1'), ('1884-6', 'APO B'), ('2484-4', 'IGF-1'), ('38476-8', 'AMH'), ('2842-3', 'PROLACTIN'), ('2191-5', 'DHEA-S'), ('2839-9', 'PROG'), ('1992-7', 'CALCITONIN'),
               ('2141-0', 'ACTH'), ('1763-2', 'ALDO'), ('4576-5', 'HGB F'), ('14875-9', 'PHE'), ('33358-3', 'M-SPIKE'), ('48378-4', 'FLC RATIO'), ('1952-1', 'B2M'), ('72172-0', 'MOCA'), ('72106-8', 'MMSE'), ('44261-6', 'PHQ-9'),
               ('70274-6', 'GAD-7'), ('89247-1', 'ECOG'), ('42595-9', 'HBV DNA'), ('2458-8', 'IGA'), ('2472-9', 'IGM'), ('1825-9', 'A1AT'), ('21582-2', 'TRYPTASE'), ('30934-4', 'BNP'), ('67151-1', 'HS-TNT'), ('20150-9', 'FEV1'),
               ('19926-5', 'FEV1/FVC'), ('19911-7', 'DLCO'), ('8867-4', 'HR'), ('59408-5', 'SPO2'), ('8310-5', 'TEMP'), ('29463-7', 'WEIGHT'), ('8302-2', 'HEIGHT'), ('33863-2', 'CYSTATIN C'), ('15060-7', 'NSE'), ('55180-4', 'HE4'),
               ('10886-0', 'PSA FREE'), ('3013-0', 'TG'), ('3074-2', 'TNF-A'), ('33211-4', 'IL-8'), ('26848-2', 'IL-10'), ('27415-9', 'IFN-G'), ('34694-0', 'VEGF'), ('8099-4', 'TPO AB'), ('13926-1', 'GAD65'), ('6206-7', 'PEANUT IGE'),
               ('21365-2', 'LEPTIN'), ('47828-9', 'ADIPONECTIN'), ('24966-4', 'DXA SPINE'), ('97604-3', 'GFAP'), ('74757-6', 'SFLT/PLGF'), ('3187-2', 'FACTOR IX'), ('107378-2', 'VWF RCO'), ('69380-4', 'BCR-ABL IS'), ('2077-6', 'SWEAT CL'),
               ('88055-9', 'ELF'), ('77615-3', 'LIVER STIFF'), ('22763-7', 'AMMONIA'), ('56844-4', 'IOP'), ('96269-6', 'FENO'), ('9274-2', 'APGAR5'), ('49051-6', 'GA WEEKS'), ('8339-4', 'BIRTH WT'), ('2880-3', 'CSF PROT'), ('14334-7', 'LITHIUM'),
               ('11253-2', 'TACRO'), ('20578-1', 'VANCO'), ('3520-4', 'CYCLOSPORINE'), ('10535-3', 'DIGOXIN'), ('4086-5', 'VALPROATE'), ('39803-2', 'INFLIXIMAB'), ('1813-5', 'A-GAL'), ('2915-7', 'RENIN'), ('8116-6', 'CD19 ABS'), ('15061-5', 'EPO'),
               ('2991-8', 'FREE T'),
               ('14135-8', 'CD8 ABS'), ('20402-4', 'NK ABS'), ('82334-4', 'IL-17A'), ('2466-1', 'IGG1'), ('2467-9', 'IGG2'), ('2469-5', 'IGG4'), ('5640-8', 'ETHANOL'),
               ('1518-0', 'GLUC 2H OGTT'), ('13969-1', 'CK-MB'), ('5763-8', 'ZINC'), ('2923-1', 'VIT A'), ('41171-0', 'CTX'), ('6874-2', 'UR CA 24H'), ('2701-1', 'UR OXALATE 24H'), ('30471-7', 'LEVETIRACETAM'), ('9780-8', 'SPERM CONC'),
               ('6106-9', 'EGG IGE'), ('7258-7', 'MILK IGE'), ('6718-1', 'CASHEW IGE'), ('69990-0', 'AHI'),
               ('706-2', 'BASO PCT'), ('770-8', 'NEUT PCT'), ('788-0', 'RDW'), ('785-6', 'MCH'), ('27819-2', 'PROTEIN C ACT'), ('27822-6', 'PROTEIN S ACT'), ('3034-6', 'TRANSFERRIN'), ('2500-7', 'TIBC'), ('8122-4', 'CD3 ABS'),
               ('80700-8', 'TREG PCT'), ('13629-1', 'IL-1B'), ('33939-0', 'IL-2'), ('27161-9', 'IL-4'), ('33938-2', 'IL-5'), ('33822-8', 'IL-13'), ('33823-6', 'IL-18'), ('1903-4', 'VIT C'), ('1823-4', 'VIT E'), ('9622-2', 'VIT K'),
               ('5631-7', 'COPPER'), ('5724-0', 'SELENIUM'), ('77307-7', 'LEAD'), ('97605-0', 'UCH-L1'), ('77194-9', 'ABI'), ('8664-5', 'PACK YEARS'), ('20563-3', 'COHB'), ('3051-0', 'FT3'), ('13967-5', 'SHBG'), ('1968-7', 'DBILI'),
               ('14338-8', 'PREALBUMIN'), ('2692-2', 'OSMO'), ('33037-3', 'ANION GAP'), ('6873-4', 'BHB'), ('2744-1', 'ART PH'), ('2963-7', 'GH'), ('10365-5', 'COTININE'), ('26465-5', 'CSF WBC'), ('2342-4', 'CSF GLUC'), ('3298-7', 'ACETAMINOPHEN'),
               ('3968-5', 'PHENYTOIN'), ('3432-2', 'CARBAMAZEPINE'), ('6948-4', 'LAMOTRIGINE'), ('6833-8', 'CAT IGE'), ('6098-8', 'DOG IGE'), ('6096-2', 'DUST MITE IGE'), ('6265-3', 'GRASS IGE'), ('6085-5', 'RAGWEED IGE'), ('15283-5', 'BIRCH IGE'),
               ('789-8', 'RBC'), ('13945-1', 'UR RBC'), ('5821-4', 'UR WBC'), ('2161-8', 'UR CREAT'), ('2336-6', 'GLOBULIN'), ('27811-9', 'ANTITHROMBIN'), ('2639-3', 'MYOGLOBIN'), ('74103-3', 'NGAL'), ('15069-8', 'FRUCTOSAMINE'),
               ('25907-7', 'STOOL ELASTASE'), ('2668-2', 'UR NOREPI 24H'), ('38494-1', 'METANEPHRINE'), ('2756-5', 'UR PH'), ('2889-4', 'UR PROT 24H'), ('9279-1', 'RESP RATE'), ('72514-3', 'PAIN SCORE'), ('8280-0', 'WAIST'), ('2703-7', 'PO2 ART'),
               ('2019-8', 'PCO2 ART'), ('28542-9', 'MPV'), ('74117-3', 'ADALIMUMAB'), ('14836-1', 'METHOTREXATE'),
               ('48498-0', 'SAA'), ('14628-2', 'BILE ACIDS'), ('2338-2', 'GLUCAGON'), ('27882-0', 'PROINSULIN'), ('32554-8', 'THIAMINE'), ('30552-4', 'VITAMIN B6'), ('62419-7', 'GALECTIN 3'),
               ('53622-7', 'ADAMTS13'), ('91670-0', 'CSF OREXIN A'), ('1668-3', '17-OH PROGESTERONE'), ('92665-9', 'GDF15'),
               ('105304-0', 'PD-L1 TPS'), ('105303-2', 'PD-L1 CPS'), ('85329-1', 'ER PCT'), ('85325-9', 'PR PCT'), ('29593-1', 'KI-67 PCT'), ('94076-7', 'TMB'), ('35266-6', 'GLEASON'), ('44648-4', 'NOTTINGHAM'), ('92839-0', 'BRESLOW'), ('72089-6', 'NIHSS'), ('75859-9', 'MRS'), ('44760-7', 'MELD'), ('98152-2', 'CHILD-PUGH'), ('98488-0', 'FIB-4'), ('75842-5', 'CDAI')) n(loinc, test_name) USING (loinc) LEFT JOIN lab_range r USING (i, loinc)
  UNION ALL
  SELECT 500000 + i, test_name, CASE WHEN is_positive THEN 'Positive' ELSE 'Negative' END, on_date, NULL
  FROM marker JOIN (VALUES ('16112-5', 'ER IHC'), ('16113-3', 'PR IHC'), ('85319-2', 'HER2 IHC'), ('92843-2', 'FLT3 D835'), ('100022-3', 'IDH1 MUT'), ('100023-1', 'IDH2 MUT'), ('49556-4', 'P16 IHC'),
               ('8093-7', 'SSA AB'), ('43625-3', 'ACHR AB'), ('21619-2', 'APOE MUT'), ('48174-7', 'MTB NAA'), ('104715-8', 'HCV RNA'), ('3206-0', 'FVIII INHIBITOR'), ('4821-5', 'HLA-B27'),
               ('55135-8', 'ABL1 KD MUT'), ('21654-9', 'CFTR MUT'),
               ('21665-5', 'EGFR MUT'), ('21702-6', 'KRAS MUT'), ('78205-2', 'ALK FISH'), ('102038-7', 'ROS1 MUT'), ('58415-1', 'BRAF V600E'), ('21636-6', 'BRCA1 MUT'),
               ('38530-2', 'BRCA2 MUT'), ('60033-8', 'PIK3CA MUT'), ('21739-8', 'TP53 MUT'), ('83052-1', 'PD-L1 IHC'), ('62862-8', 'MSI IHC'), ('18474-7', 'HER2 TISSUE IHC'),
               ('8061-4', 'ANA'), ('5196-1', 'HBSAG'), ('94500-6', 'SARS-COV-2 PCR'),
               ('600-7', 'BLOOD CULTURE'), ('82675-0', 'HPV HR DNA'), ('92142-9', 'FLU A PCR'), ('92141-1', 'FLU B PCR'), ('92131-2', 'RSV PCR'), ('94762-2', 'SARS2 AB'), ('22587-0', 'TREP AB'), ('16128-1', 'HCV AB'), ('22322-2', 'HBSAB'),
               ('16933-4', 'HBCAB'), ('31844-4', 'HBEAG'), ('56888-1', 'HIV AG/AB'), ('17780-8', 'HP STOOL AG'), ('54067-4', 'CDIFF PCR'), ('18481-2', 'STREP A'), ('50687-3', 'MALARIA AG'), ('91064-6', 'DENGUE NS1'), ('91078-6', 'ZIKA RNA'),
               ('22244-8', 'CMV IGG'), ('22296-8', 'EBNA'), ('71773-6', 'TB IGRA'), ('11006-4', 'LYME AB'), ('21613-5', 'CT NAA'), ('13317-3', 'MRSA CULTURE'), ('17351-8', 'ANCA'), ('17316-1', 'MPO AB'), ('63310-7', 'PR3 AB'),
               ('43638-6', 'AQP4 IGG'), ('91545-4', 'MOG IGG'), ('38362-0', 'MUSK AB'), ('82991-1', 'PLA2R AB'), ('31627-3', 'SMITH AB'), ('8091-1', 'RNP AB'), ('8092-9', 'SCL-70'), ('16137-2', 'CENTROMERE'), ('27183-3', 'CARDIOLIPIN'),
               ('40647-0', 'LUPUS AC'), ('14236-4', 'AMA'), ('14252-1', 'ASMA'), ('31547-3', 'ISLET AB'), ('63219-0', 'DSG3'), ('90927-5', 'RET FUSION'), ('90926-7', 'MET AMP'), ('100026-4', 'MET MUT'), ('93813-4', 'NTRK FUSION'),
               ('43399-5', 'JAK2 V617F'), ('77174-1', 'CALR MUT'), ('104295-1', 'ESR1 MUT'), ('21624-2', 'ATM MUT'), ('21719-0', 'NRAS MUT'), ('58483-9', 'BRAF MUT'), ('95784-5', 'FGFR2 FUSION'), ('21676-2', 'FGFR3 MUT'), ('54448-6', 'NPM1 MUT'),
               ('77171-7', 'KIT EX11'), ('104293-6', 'PDGFRA MUT'), ('105010-3', 'FRA IHC'), ('60252-4', 'MGMT METH'), ('93796-1', 'MYCN AMP'), ('33055-5', 'KI-67 IHC'), ('49457-5', 'AR IHC'), ('96969-1', 'MYD88 MUT'), ('21551-7', 'PML-RARA'),
               ('20990-8', 'APC MUT'), ('41086-0', 'MLH1 MUT'), ('41084-5', 'MSH2 MUT'), ('21731-5', 'RB1 MUT'), ('53876-9', 'LRRK2 MUT'), ('41104-1', 'GBA MUT'), ('41053-0', 'SMN1 MUT'), ('21763-8', 'HTT CAG'), ('40833-6', 'SOD1 MUT'),
               ('21717-4', 'NF1 MUT'), ('48980-7', 'TSC2 MUT'), ('46207-7', 'PKD MUT'), ('21689-5', 'HBB MUT'), ('48033-5', 'TTR MUT'), ('56159-7', 'LDLR MUT'), ('21723-2', 'SERPINA1 MUT'), ('21247-2', 'DMD MUT'), ('35137-9', 'MECP2 MUT'),
               ('21759-6', 'FMR1 CGG'), ('21667-1', 'F5 MUT'), ('24475-6', 'F2 MUT'), ('50956-2', 'HLA-B5701'), ('45284-7', 'DPYD MUT'), ('1007-4', 'DAT POLY'), ('29771-3', 'FIT'), ('32358-4', 'CSF OCB'), ('107925-0', 'EBV DNA'),
               ('20479-2', 'MEASLES IGG'), ('22415-4', 'MUMPS IGG'), ('25514-1', 'RUBELLA IGG'), ('19162-7', 'VZV IGG'), ('630-4', 'URINE CULTURE'), ('624-7', 'SPUTUM CULTURE'), ('5816-4', 'URATE CRYSTALS'), ('43689-9', 'HLA-DQ2/DQ8'),
               ('10438-0', 'CD20 IHC'), ('10432-3', 'CD30 IHC'), ('29770-5', 'KARYOTYPE'),
               ('17850-9', 'HSV1 IGG'), ('17851-7', 'HSV2 IGG'), ('92130-4', 'RHINOVIRUS PCR'), ('92134-6', 'HMPV PCR'), ('96503-8', 'ADENOVIRUS PCR'), ('79210-1', 'FLT3 ITD'), ('95778-7', 'TERT PROMOTER'),
               ('17547-1', 'ROTAVIRUS AG'), ('14211-7', 'HEV IGG'), ('2349-9', 'UR GLUCOSE'),
               ('30246-3', 'CMV PCR'), ('15210-8', 'THYROGLOBULIN AB'), ('43914-1', 'B2GP1 IGG'), ('8076-2', 'JO1 AB'),
               ('80686-9', 'CYP2C9 MUT'), ('72512-7', 'VKORC1 MUT'), ('47403-1', 'CYP2D6 MUT'), ('66489-6', 'CYP2C19 MUT'), ('93412-5', 'SLCO1B1 MUT'),
               ('21694-5', 'HFE MUT'), ('81846-8', 'C9ORF72 RPT'), ('21733-1', 'RET MUT')) n(loinc, test_name) USING (loinc);
-- The sequencing lab names the mutation as text.
CREATE TABLE warehouse_variant AS
  SELECT 500000 + i AS person_id, name, on_date AS reported_on FROM variant JOIN (VALUES
    ('12578', 'KRAS G12C'), ('12582', 'KRAS G12D'), ('12583', 'KRAS G12V'), ('12579', 'KRAS G12R'), ('12580', 'KRAS G13D'), ('177881', 'KRAS Q61H'), ('16609', 'EGFR L858R'), ('16613', 'EGFR T790M'), ('163343', 'EGFR EX19DEL'),
    ('375941', 'BRAF V600K'), ('13900', 'NRAS Q61R'), ('73058', 'NRAS Q61K'), ('13652', 'PIK3CA H1047R'), ('13655', 'PIK3CA E545K'), ('31944', 'PIK3CA E542K'), ('12374', 'TP53 R175H'), ('12366', 'TP53 R273H'), ('12356', 'TP53 R248Q'),
    ('156444', 'IDH1 R132H'), ('14716', 'IDH2 R140Q'), ('375987', 'IDH2 R172K'), ('3764845', 'ESR1 D538G'), ('3257895', 'ESR1 Y537S'), ('16339', 'FGFR3 S249C'), ('37055', 'MYD88 L265P'), ('7105', 'CFTR F508del'), ('7120', 'CFTR G551D'),
    ('15333', 'HBB E6V'), ('17864', 'APOE E4'), ('17848', 'APOE E2'), ('1940', 'LRRK2 G2019S'), ('4290', 'GBA N370S'), ('4288', 'GBA L444P'), ('17662', 'BRCA1 185delAG'), ('17677', 'BRCA1 5382insC'), ('9325', 'BRCA2 6174delT'),
    ('13426', 'TTR V122I'), ('13417', 'TTR V30M'), ('17967', 'SERPINA1 E342K'), ('17969', 'SERPINA1 E264V'), ('14763', 'SOD1 A4V'), ('9', 'HFE C282Y'), ('10', 'HFE H63D'), ('642', 'F5 R506Q'), ('13852', 'KIT D816V'),
    ('822', 'APC I1307K'), ('13919', 'RET M918T'), ('7115', 'CFTR G542X')) n(variant, name) USING (variant);
-- What is only picked from a list: a tumor's grade, HER2 low, and the class of heart failure.
CREATE TABLE warehouse_grading AS
  SELECT 500000 + i AS person_id, 'Tumor grade' AS scale, 'G' || grade AS answer, on_date AS graded_on FROM tumor_grade
  UNION ALL SELECT 500000 + i, 'Gleason grade group', grade_group::VARCHAR, on_date FROM gleason
  UNION ALL SELECT 500000 + i, 'HER2', 'Low', on_date FROM her2_low
  UNION ALL SELECT 500000 + i, 'NYHA', ['I', 'II', 'III', 'IV'][class], on_date FROM heart_class;
-- What people said about smoking, drinking and periods, for seven in ten.
CREATE TABLE warehouse_social AS
  SELECT 500000 + i AS person_id, CASE WHEN is_smoker THEN 'Current' WHEN rnd(i, 'smoked') < 0.2 THEN 'Former' ELSE 'Never' END AS tobacco,
         CASE WHEN dx_date - birth_date < 18 * 365 THEN NULL WHEN rnd(i, 'drinks') < 0.55 THEN 'Current' WHEN rnd(i, 'drinks') < 0.67 THEN 'Former' ELSE 'Never' END AS alcohol,
         CASE WHEN is_female AND dx_date - birth_date BETWEEN 15 * 365 AND 46 * 365 THEN 'Regular' WHEN is_female AND dx_date - birth_date > 56 * 365 THEN 'Stopped' END AS periods, dx_date AS asked_on FROM p WHERE rnd(i, 'social') < 0.7 AND dx_date - birth_date > 15 * 365;
-- Blood groups, for six in ten.
CREATE TABLE warehouse_blood_group AS
  SELECT 500000 + i AS person_id, CASE WHEN rnd(i, 'abo') < 0.45 THEN 'O' WHEN rnd(i, 'abo') < 0.85 THEN 'A' WHEN rnd(i, 'abo') < 0.96 THEN 'B' ELSE 'AB' END || CASE WHEN rnd(i, 'rh') < 0.85 THEN '+' ELSE '-' END AS blood_group, dx_date AS typed_on
  FROM p WHERE rnd(i, 'typed') < 0.6;
-- The oncology clinic keeps its own log of treatment: one row for each line of therapy, with what the scans showed.
CREATE TABLE warehouse_oncology AS
  SELECT 500000 + i AS person_id, line AS line_no, regimen, t.on_date AS started_on, r.outcome AS best_response, r.seen_on AS responded_on, x.seen_on AS progressed_on
  FROM treatment_line t JOIN (SELECT i, line, string_agg(upper(drug), ' + ' ORDER BY drug) AS regimen FROM cancer_drug GROUP BY ALL) USING (i, line) LEFT JOIN (FROM response WHERE outcome != 'progression') r USING (i, line) LEFT JOIN (FROM response WHERE outcome = 'progression') x USING (i, line);

-- Tumor boards write the stage as a group, such as IIA, and skip one patient in five.
CREATE TABLE warehouse_staging AS
  SELECT 500000 + i AS person_id, ['I', 'II', 'III', 'IV'][stage] || CASE WHEN stage < 4 THEN ['', 'A', 'B'][1 + floor(rnd(i, 'substage') * 3)::INT] ELSE '' END AS stage_group,
         on_date AS staged_on
  FROM tumor_stage WHERE rnd(i, 'tumor board') < 0.8;

-- Specimen system: MRNs are padded text, and 1% were mistyped.
-- Each new consent form asked more, and 3 in 10 earlier participants signed the latest one since.
CREATE TABLE signed AS
  SELECT i, CASE WHEN dx_date >= DATE '2024-01-01' OR rnd(i, 'signed again') < 0.3 THEN 2024 WHEN dx_date >= DATE '2018-01-01' THEN 2018 ELSE 2012 END AS form FROM p;
CREATE MACRO answered(i, topic, share) AS CASE WHEN rnd(i, topic) < share THEN 'Yes' ELSE 'No' END;
CREATE TABLE lims_participant AS
  SELECT 'BB' || i AS participant,
         'MRN-' || lpad((CASE WHEN rnd(i, 'typo') < 0.01 THEN i + 90000000 ELSE i END)::VARCHAR, 8, '0') AS mrn,
         CASE WHEN rnd(i, 'consent') < 0.04 THEN 'Withdrawn' ELSE 'Active' END AS consent,
         CASE WHEN diagnosis != 'healthy-donor' THEN 'Patient' WHEN dx_date - birth_date < 18 * 365.25 THEN 'Healthy child' ELSE 'Healthy volunteer' END AS cohort, dx_date AS enrolled_on,
         -- Empty if the form didn't ask.
         form::VARCHAR AS consent_form,
         CASE WHEN form >= 2018 THEN answered(i, 'industry', 0.75) END AS allows_industry,
         CASE WHEN form >= 2018 THEN answered(i, 'genetics', 0.85) END AS allows_genetics,
         CASE WHEN form >= 2024 THEN answered(i, 'ai', 0.6) END AS allows_ai
  FROM p JOIN signed USING (i);
-- Most people gave blood once to six times over the years. One in twelve is in a study that draws blood every quarter.
CREATE TABLE draw AS
  SELECT i, d, (dx_date - days(200) + days(rnd(i, 'draw' || d) * 2400))::DATE AS drawn
  FROM p LEFT JOIN death USING (i), range(1, 7) t(d) WHERE rnd(i, 'quarterly') >= 0.08 AND d <= 1 + (rnd(i, 'draws') * 5)::INT AND drawn >= birth_date AND drawn < coalesce(death.died_on, today())
  UNION ALL
  SELECT i, d, (dx_date + days(d * 91 - 150 + rnd(i, 'draw' || d) * 20))::DATE AS drawn_on
  FROM p LEFT JOIN death USING (i), range(1, 9) t(d) WHERE rnd(i, 'quarterly') < 0.08 AND drawn_on >= birth_date AND drawn_on < coalesce(death.died_on, today());
-- Whoever is admitted with something acute may give blood in the first days.
INSERT INTO draw
  SELECT i, 20 + row_number() OVER (PARTITION BY i ORDER BY dx_date, diagnosis), (dx_date + days(rnd(i, 'admitted' || diagnosis) * 5))::DATE AS drawn
  FROM has_disease JOIN disease_acute USING (diagnosis) LEFT JOIN death USING (i) WHERE rnd(i, 'acute draw' || diagnosis) < 0.4 AND drawn BETWEEN DATE '2012-06-01' AND coalesce(died_on, today()) - 1;
-- Since 2019 many cancer studies draw into tubes that keep cell-free DNA. A few other people's blood goes into heparin.
CREATE MACRO plasma(i, d, is_cancer, drawn) AS CASE WHEN is_cancer AND drawn >= DATE '2019-01-01' AND rnd(i, 'streck' || d) < 0.35 THEN 'Plasma (Streck)' WHEN rnd(i, 'heparin') < 0.06 THEN 'Plasma (Heparin)' ELSE 'Plasma (EDTA)' END;
-- What is collected besides blood. Tissue is taken at the biopsy and then at the operation, if there were any. Brain, spinal cord and retina come from tumor and epilepsy surgery, or are given after death.
CREATE MACRO after_death(organ, is_cancer, diagnosis) AS coalesce(organ IN ('brain', 'hippocampus', 'spinal cord', 'retina') AND NOT is_cancer AND diagnosis != 'epilepsy', false);
CREATE TABLE operation AS SELECT i, organ, min(on_date) AS first_on, max(on_date) AS last_on FROM procedure JOIN procedure_tissue USING (snomed) WHERE on_date >= DATE '2012-06-01' GROUP BY ALL;
-- For the first disease, and for anything acute later on.
CREATE TABLE source AS
  SELECT i, is_cancer, is_female, diagnosis, dx_date, true AS is_first FROM p
  UNION ALL
  SELECT i, is_cancer, is_female, h.diagnosis, h.dx_date, false FROM has_disease h JOIN disease_acute a ON a.diagnosis = h.diagnosis JOIN (SELECT i, is_cancer, is_female, diagnosis AS first_diagnosis FROM p) USING (i) WHERE h.diagnosis != first_diagnosis AND h.dx_date >= DATE '2012-06-01';
CREATE TABLE extra AS
  SELECT i, is_cancer, diagnosis, material, organ, again,
         CASE WHEN after_death(organ, is_cancer, diagnosis) THEN died_on WHEN material = 'tissue' AND again = 1 AND first_on IS NOT NULL THEN first_on WHEN material = 'tissue' AND last_on > first_on THEN last_on
              ELSE (dx_date + days(rnd(i, 'extra') * CASE WHEN a.diagnosis IS NULL THEN 60 ELSE 5 END + (again - 1) * (200 + rnd(i, 'extra again') * 900)))::DATE END AS collected_on
  FROM source JOIN disease_material USING (diagnosis) LEFT JOIN death USING (i) LEFT JOIN operation o USING (i, organ) LEFT JOIN disease_acute a USING (diagnosis), range(1, 3) t(again)
  WHERE (is_female OR material NOT IN ('vaginal swab', 'breast milk', 'cervical swab', 'menstrual blood')) AND rnd(i, 'collects' || material || coalesce(organ, '')) < CASE WHEN after_death(organ, is_cancer, diagnosis) THEN 0.8 WHEN diagnosis = 'healthy-donor' THEN 0.2 ELSE 0.5 END
    AND (again = 1 OR (rnd(i, 'collects again') < CASE WHEN material = 'tissue' AND last_on > first_on THEN 0.75 ELSE 0.35 END AND coalesce(organ, '') NOT IN ('brain', 'hippocampus', 'spinal cord', 'retina', 'placenta', 'appendix', 'gallbladder') AND material NOT IN ('cord blood', 'amniotic fluid', 'umbilical cord', 'meconium')))
    AND (is_first OR (organ IS NULL AND again = 1))
    AND collected_on < today() AND collected_on <= coalesce(died_on, today());
-- Tissue left over from other operations, benign growths that were taken out, and biopsies of a metastasis. 400: from the cancer, 450: not.
CREATE TABLE leftover AS
  SELECT i, CASE WHEN is_cancer AND diagnosis = first_diagnosis THEN 400 ELSE 450 END + row_number() OVER (PARTITION BY i ORDER BY organ) AS a, organ, on_date AS collected_on
  FROM (SELECT i, organ, arg_min(diagnosis, on_date) AS diagnosis, min(on_date) AS on_date FROM (
          SELECT i, organ, diagnosis, on_date FROM procedure JOIN procedure_tissue USING (snomed) WHERE rnd(i, 'leftover' || organ) < 0.35
          UNION ALL
          SELECT i, organ, diagnosis, (dx_date + days(rnd(i, 'removed on ' || diagnosis) * 40))::DATE FROM has_disease JOIN disease_removed USING (diagnosis) WHERE rnd(i, 'removed ' || diagnosis) < share)
        LEFT JOIN death USING (i) WHERE on_date BETWEEN DATE '2012-06-01' AND coalesce(died_on, today()) - 1 GROUP BY ALL)
    JOIN (SELECT i, is_cancer, diagnosis AS first_diagnosis FROM p) USING (i) ANTI JOIN (FROM extra WHERE material = 'tissue') USING (i, organ)
  WHERE organ != 'brain' OR is_cancer
  UNION ALL
  SELECT i, 500, site, (on_date + days(rnd(i, 'metastasis biopsy') * 21))::DATE AS taken_on FROM mets LEFT JOIN death USING (i) WHERE rnd(i, 'biopsied metastasis') < 0.35 AND taken_on < coalesce(died_on, today());
-- Healthy tissue that comes away in an ordinary operation, or is taken at a scan that finds nothing. Numbered from 600.
INSERT INTO leftover
  SELECT i, 600 + row_number() OVER (PARTITION BY i ORDER BY organ), organ, min(on_date) FROM procedure JOIN (VALUES
    ('444783004', 'colon', 0.12), ('73761001', 'colon', 0.12), ('73761001', 'ileum', 0.05), ('76009000', 'stomach', 0.12), ('76009000', 'esophagus', 0.08), ('59214008', 'breast', 0.6), ('59214008', 'skin', 0.3), ('59214008', 'adipose', 0.3),
    ('236886002', 'cervix', 0.25), ('236886002', 'endometrium', 0.25), ('236886002', 'fallopian tube', 0.25), ('236886002', 'ovary', 0.15), ('173422009', 'tonsil', 0.35), ('427074001', 'liver', 0.15), ('427074001', 'stomach', 0.3), ('52734007', 'bone', 0.1), ('609588000', 'bone', 0.1),
    ('1220582003', 'nose', 0.3), ('108034003', 'prostate', 0.2), ('232717009', 'artery', 0.15), ('232717009', 'vein', 0.2), ('80146002', 'appendix', 0.1), ('38102005', 'gallbladder', 0.08), ('50465008', 'skin', 0.15), ('11466000', 'uterus', 0.08)
    ) t(snomed, organ, share) USING (snomed) LEFT JOIN death USING (i) JOIN (SELECT i, is_cancer FROM p) USING (i)
  WHERE NOT is_cancer AND rnd(i, 'healthy ' || organ) < share AND on_date BETWEEN DATE '2012-06-01' AND coalesce(died_on, today()) - 1 GROUP BY i, organ;
CREATE TABLE tube AS
  SELECT i, d, 0 AS a, NULL AS parent_label, 'Whole Blood' AS specimen_class, NULL AS organ, drawn, 10000 AS volume_ul FROM draw
  UNION ALL
  SELECT i, d, a, 'BB' || i || '-' || d, CASE WHEN a <= 3 THEN plasma(i, d, is_cancer, drawn) ELSE 'Serum' END, NULL, drawn,
         200 + (rnd(i, 'vol' || d || '-' || a) * 16)::INT * 50
  FROM draw JOIN (SELECT i, is_cancer FROM p) USING (i), range(1, 7) t(a)
  UNION ALL -- some blood is kept whole, or only as cells
  SELECT i, d, a, NULL, class, NULL, drawn, 500 + (rnd(i, 'vol' || d || '-' || a) * 7)::INT * 500
  FROM draw, (VALUES (20, 'Whole Blood', 0.15), (21, 'Buffy Coat', 0.2), (23, 'PBMC', 0.2), (24, 'Red Cells', 0.06), (25, 'Platelet Rich Plasma', 0.04)) t(a, class, share) WHERE rnd(i, 'kept' || d || '-' || a) < share
  UNION ALL
  SELECT i, 1, a, NULL, class, NULL, drawn, 100 FROM draw, (VALUES (7, 'DNA', 0.3), (22, 'RNA', 0.08)) t(a, class, share) WHERE d = 1 AND rnd(i, lower(class)) < share
  UNION ALL -- everything else is collected around the time of diagnosis, and for one person in three again in a later year
  SELECT i, 1, 100 * again + row_number() OVER (PARTITION BY i, again ORDER BY material, organ),
         NULL, m.class, organ, collected_on, CASE WHEN organ IS NULL AND material NOT IN ('hair', 'nail', 'stone', 'dried blood', 'umbilical cord') THEN 500 + (rnd(i, 'xvol') * 30)::INT * 50 END
  FROM extra
  JOIN (VALUES ('tissue', 'FFPE Block'), ('stool', 'Stool'), ('urine', 'Urine'), ('csf', 'CSF'), ('synovial fluid', 'Synovial Fluid'), ('swab', 'NP Swab'), ('marrow', 'Bone Marrow'), ('saliva', 'Saliva'),
               ('cord blood', 'Cord Blood'), ('sputum', 'Sputum'), ('lavage', 'BAL'), ('breast milk', 'Breast Milk'), ('amniotic fluid', 'Amniotic Fluid'), ('placenta', 'Placenta'),
               ('pleural fluid', 'Pleural Fluid'), ('ascites', 'Ascites'), ('semen', 'Semen'), ('aqueous humor', 'Aqueous Humor'), ('vitreous', 'Vitreous'), ('tears', 'Tears'), ('dried blood', 'Dried Blood Spot'), ('hair', 'Hair'), ('cervical swab', 'Cervical Swab'), ('pericardial fluid', 'Pericardial Fluid'), ('fibroblasts', 'Fibroblasts'), ('cell line', 'Lymphoblastoid Line'), ('throat swab', 'Throat Swab'), ('buccal swab', 'Buccal Swab'),
               ('rectal swab', 'Rectal Swab'), ('skin swab', 'Skin Swab'), ('nail', 'Nail'), ('bile', 'Bile'), ('meconium', 'Meconium'), ('stone', 'Stone'), ('menstrual blood', 'Menstrual Blood'), ('umbilical cord', 'Umbilical Cord'),
               ('tracheal aspirate', 'Tracheal Aspirate'), ('wound swab', 'Wound Swab'), ('sweat', 'Sweat'), ('nasal swab', 'Nasal Swab'),
               ('vaginal swab', 'Vaginal Swab')) m(material, class) USING (material)
  UNION ALL
  SELECT i, 1, a, NULL, CASE WHEN rnd(i, 'frozen' || a) < 0.3 THEN 'Frozen Tissue' ELSE 'FFPE Block' END, organ, collected_on, NULL FROM leftover
  UNION ALL -- some operations also give frozen tissue, or healthy tissue from beside the tumor
  SELECT i, 1, 300 + 10 * dense_rank() OVER (PARTITION BY i ORDER BY organ) + n, NULL, class, organ, collected_on, NULL
  FROM extra, (VALUES (0, 'Frozen Tissue', 0.3), (1, 'FFPE Block', 0.35), (2, 'Frozen Tissue', 0.12)) t(n, class, share)
  WHERE material = 'tissue' AND again = 1 AND (n = 0 OR is_cancer OR diagnosis IN ('uterine-fibroids', 'crohns-disease', 'ulcerative-colitis', 'psoriasis', 'eczema', 'hidradenitis', 'keloid')) AND rnd(i, 'also' || n || organ) < share;
CREATE TABLE lims_specimen AS
  SELECT 'BB' || i || '-' || d || CASE WHEN a > 0 THEN '-' || a ELSE '' END AS label, 'BB' || i AS participant, parent_label,
         specimen_class, organ, drawn AS collected_on,
         -- Filled in by pathology, for 19 pieces of tissue in 20.
         CASE WHEN organ IS NULL OR specimen_class = 'Placenta' OR rnd(i, 'pathology' || a) < 0.05 THEN NULL WHEN a BETWEEN 301 AND 399 AND a % 10 IN (1, 2) THEN 'Adjacent normal' WHEN is_healthy OR a BETWEEN 600 AND 699 THEN 'Normal' WHEN is_cancer AND a NOT BETWEEN 450 AND 499 THEN 'Tumor' ELSE 'Lesional' END AS pathology,
         -- Where a tumor came from and how much of the piece is tumor, for nine in ten, and a count for frozen cells.
         CASE WHEN pathology = 'Tumor' AND rnd(i, 'origin' || a) < 0.93 THEN CASE a WHEN 500 THEN 'Metastatic' ELSE 'Primary' END END AS tumor_origin,
         CASE WHEN pathology = 'Tumor' AND rnd(i, 'reviewed' || a) < 0.9 THEN 5 * (2 + (rnd(i, 'tumor content' || a) ** 0.7 * 17)::INT) END AS tumor_pct,
         CASE WHEN specimen_class = 'PBMC' AND drawn >= DATE '2015-01-01' THEN round(98 - rnd(i, 'viability' || d) ** 2 * 45) END AS viability_pct,
         CASE WHEN specimen_class = 'PBMC' THEN round(1 + rnd(i, 'cells' || d) * 24, 1) END AS cells_million,
         -- Older tubes were not always measured.
         CASE WHEN drawn >= DATE '2016-01-01' OR rnd(i, 'measured' || d) < 0.6 THEN volume_ul END AS volume_ul,
         CASE WHEN volume_ul IS NOT NULL THEN floor(rnd(i, 'thaw' || d || '-' || a) ** 2 * 4)::INT END AS thaw_count,
         CASE WHEN a = 0 THEN 'Processed' WHEN rnd(i, 'status' || d || '-' || a) < 0.75 THEN 'Stored'
              WHEN rnd(i, 'status' || d || '-' || a) < 0.9 THEN 'Distributed' ELSE 'Depleted' END AS storage_status
  FROM tube JOIN (SELECT i, is_cancer, diagnosis = 'healthy-donor' AS is_healthy FROM p) USING (i);
CREATE TABLE lims_assay AS
  SELECT label, assay FROM lims_specimen
  JOIN (VALUES ('DNA', 'WGS 30x', 0.4), ('DNA', 'SNP Array', 0.5), ('DNA', 'EPIC Array', 0.1), ('FFPE Block', 'RNA-Seq', 0.3), ('FFPE Block', 'Tumor Panel', 0.2),
               ('Bone Marrow', 'Single-Cell RNA', 0.15), ('Plasma (EDTA)', 'Olink', 0.04), ('Serum', 'Metabolomics', 0.03)) t(specimen_class, assay, share)
  USING (specimen_class) WHERE rnd(label, assay) < share;

CREATE TABLE exports AS SELECT t AS table_name, t || '.parquet' AS file_name FROM (VALUES
  ('warehouse_person'), ('warehouse_condition'), ('warehouse_medication'), ('warehouse_procedure'), ('warehouse_lab'), ('warehouse_staging'), ('warehouse_variant'), ('warehouse_grading'), ('warehouse_oncology'), ('warehouse_social'), ('warehouse_blood_group'),
  ('lims_participant'), ('lims_specimen'), ('lims_assay')) e(t);
