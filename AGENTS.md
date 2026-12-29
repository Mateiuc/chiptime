# Architecture rules

- Mount the imperative web photo camera inside the topmost open dialog when present, with explicit pointer events, and enable capture only after video dimensions are ready; this preserves modal focus and touch interaction on phones.
- Accept scanned VINs only through `createVinConsensus` after two identical consecutive readings of all 17 characters; no country or check-digit shortcuts, so all vehicles follow the same verification rule.
- Redeploy an edge function in the same turn its source changes; the live VIN reader once ran an older prompt than the repository.
- Where the browser Contact Picker is missing, route contacts through `parseContactText` (paste or .vcf) instead of hiding or erroring the pick button; iOS browsers cannot open the address book.
- Read the visitor address in edge functions only through `extractIp` (`_shared/addressKey.ts`, `sb-forwarded-for` first); `cf-connecting-ip` is the shared API proxy, so it makes every visitor look like one.
- Build every bill file through `billWithDiagnostic` and save it with `downloadBlob`; a report that cannot be attached must surface as a visible error, never a silent plain bill.
- Gmail diagnostic imports use a pre-provisioned workspace binding, admin-only access, persistent source deduplication and version-checked task patches; this prevents mailbox sharing across workspaces and stale inbox imports from overwriting newer reports or other work.
