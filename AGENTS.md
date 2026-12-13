# Architecture rules

- Mount the imperative web photo camera inside the topmost open dialog when present, with explicit pointer events, and enable capture only after video dimensions are ready; this preserves modal focus and touch interaction on phones.- Accept AI-scanned VINs through `createVinConsensus` (check digit, or two identical consecutive frames), never check-digit-only; non-North-American VINs have no check digit.
- Redeploy an edge function in the same turn its source changes; the live VIN reader once ran an older prompt than the repository.
- Where the browser Contact Picker is missing, route contacts through `parseContactText` (paste or .vcf) instead of hiding or erroring the pick button; iOS browsers cannot open the address book.
- Build every bill file through `billWithDiagnostic` and save it with `downloadBlob`; a report that cannot be attached must surface as a visible error, never a silent plain bill.
