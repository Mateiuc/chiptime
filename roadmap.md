# Roadmap

## Claude-only AI + free-form voice schedule
- [x] Edge function: Claude VIN OCR (vision)
- [x] Edge function: Claude voice schedule parser (free-form)
- [x] VinScanner: providers = claude (online) | tesseract (offline only)
- [x] Remove Gemini / Grok / OCR.space code, keys and settings UI
- [x] ScheduleEntry supports new clients/vehicles not yet in the app
- [x] Schedule list default order: date, client, car, work to be done, notes
- [x] Start job creates the client/vehicle records on demand
- [x] XML backup: scheduled jobs are not part of the XML backup format, nothing to add

## Faster VIN scanning
- [x] Require two exact readings on all scan paths
- [x] Reduce image transfer and Claude response time
- [x] Deploy and verify the reader and regression tests

## Security findings (Dec 19)
- [x] Owner invites only by the owner
- [x] Shop links to client pages: 15 minutes, end when the worker is removed
- [x] Team membership checks: signed-in and about yourself only
- [x] Paid only by owners and admins (screens and saved data)
- [x] Wrong client-page PIN tries counted per visitor address

## Gmail diagnostic import
- [ ] Connect Gmail (user authorization required)
- [ ] Desktop-only Sync inbox and editable sender in Settings
- [ ] Read VIN inside PDFs, match latest job and replace diagnostic attachment
- [ ] Persist processed and unmatched reports; test imports and access controls
