# Where the shared vocabulary comes from

`src/vocabulary.json` is a short list picked by hand: about 2,600 codes out of several hundred thousand. Which code is under
which is our own work, checked against the sources below. The demo's patients are made up.

- Diseases, specimens, body sites, procedures and observations use SNOMED CT codes and names. SNOMED CT is copyright SNOMED
  International. Its Global Patient Set offers codes and names free under CC BY-ND 4.0 (https://www.snomed.org/gps).
- Which ICD-10-CM codes belong to a disease was checked against the Mondo Disease Ontology, CC BY 4.0 (https://mondo.monarchinitiative.org).
- This material contains content from LOINC (http://loinc.org). LOINC is copyright Regenstrief Institute, Inc. and the LOINC
  Committee, available at no cost under the license at http://loinc.org/license. Some test names are shortened here.
- Drugs use RxNorm. This product uses publicly available data from the U.S. National Library of Medicine; NLM is not responsible
  for the product and does not endorse it.
- Drug classes use MED-RT, and single mutations use ClinVar numbers. Both are in the public domain.

Not legal advice: have someone check these licences before real use.
