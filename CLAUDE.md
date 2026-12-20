# Notes for Claude Code

## Register form scan: open privacy issue (not fixed yet)

- The admission form scan (`public/scan.js`) sends the whole form photo to the Gemini Developer API free
  tier. On the free tier Google may use that content to improve its products, and the photo shows fields
  the app never stores (religion, caste, date of birth, measurements). Members can be minors.
- The owner needs every field on the form scanned, so masking parts of the photo is not an option.
- Free alternatives to evaluate next time (check current pricing and terms first):
  - **Google Cloud Vision**, `DOCUMENT_TEXT_DETECTION` for handwriting. Free tier of about 1,000 units a
    month; Google doesn't train on customer data. Needs billing enabled on the project.
  - **Azure AI Document Intelligence**, free F0 tier of about 500 pages a month.
- Nothing is implemented yet. Raise this before changing the scan or launching to more gyms.
