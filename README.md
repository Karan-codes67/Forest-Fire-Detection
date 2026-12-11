# VanRaksha — Fire and smoke reporting

## Run on this computer

In PowerShell from the outputs directory, run the command below if the server has stopped.

```powershell
..\work\venv\Scripts\python.exe server.py
```

Open http://127.0.0.1:4173/ for public reporting and http://127.0.0.1:4173/#officer for the dashboard. Use the same URL in separate browser profiles for the two officers. Both share this server. This loopback demo has no external dispatch connection. To use separate phones, host the entire Python app behind HTTPS with persistent private storage. Serving only dist omits the APIs.

## Install from the archive

Use Node, Python 3.12 and uv. Create .env.local beside package.json before building. Supply the two officer UUIDs from Supabase Authentication → Users, separated by a comma with no spaces. The API checks Supabase sessions against this list. Never put a privileged key here.

```ini
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
OFFICER_IDS=FIRST_UUID,SECOND_UUID
```

```powershell
npm ci
npm run build
uv venv --python 3.12
uv pip install -r requirements.txt --torch-backend cpu
.venv\Scripts\python.exe server.py
```

For a fresh Supabase project, disable public signups, create two confirmed email accounts and run schema.sql once to enable the existing Forest incidents records and evidence bucket. The current project already has the incidents table. The original policies trust every authenticated user for the legacy forest workflow. Disable public registration and audit existing users before using real data.

## Demonstration

1. Choose Report a Fire or Report Smoke. Use 1234567890 as the demo number. Phone ownership is unverified. Use a quick description, place or drag a pin and confirm it. GPS centres the map only. Unknown location saves null coordinates. Attach a JPEG, PNG or WebP up to 8 MB and 20 MP or proceed without a photo.
2. Sign in as an approved officer. Community reports refresh every 12 seconds. Compare suggested matches before linking a new report to an existing active incident. The two records must be within 1 km and two hours by observation time, with compatible categories, similar notes or similar photos. Delayed delivery does not exclude a match. Unknown locations require individual review. The original submissions remain available.
3. Distinct phone numbers with distinct photo evidence count toward corroboration. This is an estimate. Similar photos use a 256-bit difference hash with at most ten differing bits. Limits are eight requests per number and forty per client IP over ten minutes. Reusing media or spoofing contact information can still evade these checks.
4. Priority starts LOW for sparse information. A mapped location, landmark, likely detection, field verification, smoke confirmation or two distinct contacts yields MEDIUM. Confirmed fire or a located incident with three contacts or two plus a likely detection yields HIGH. This is an experimental queue order. Review all priorities.
5. Save verification status, then choose Mark as Resolved and confirm. Check the other account’s Resolved tab. The public case resolution is an administrative decision. The separate Forest incidents tab retains the original containment, independent closure, offline field reporting and recovery workflow.

## Intelligence demonstration

1. Open the public page once online. On localhost or HTTPS, allow the service worker to install. Disconnect and submit a smoke report with a photo. Enter coordinates manually and confirm the pin, or choose unknown location. The browser stores the full pending report in IndexedDB on this device and origin. Do not clear site data. Keep the page open or reopen it after reconnecting. It retries on load, on reconnect and every minute with the original submission ID. A pending report has not reached an officer. The optional SMS link drafts a message without a recipient. There is no SMS gateway.
2. Open Officer → Intelligence → Monitor. The server requests seven-day South Asia VIIRS files from [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/content/active_fire/) every 30 minutes while running. NOAA-20, NOAA-21 and Suomi NPP feeds are processed independently. Filtering uses a simplified [geoBoundaries India ADM1](https://www.geoboundaries.org/) boundary from DataMeet India, [CC BY 2.5 IN](https://creativecommons.org/licenses/by/2.5/in/). Border classifications are approximate. A feed timestamp records retrieval. Check acquisition time separately. Pass gaps, clouds, small fires and processing delays limit coverage. A thermal anomaly may have a non-forest source.
3. Choose an orange marker. Inspect public and forest observations within 2 km and six hours, including delayed submissions. Select a synced incident to link each source, or create a possible fire for review. Creation uses the original forest event queue. Confirm sync in Forest incidents before linking additional evidence. These suggestions neither dispatch a team nor alter public priority. The local SQLite reviews table keeps source, incident, officer and time. The same server must be used by both officers. No new Supabase migration is required.
4. Select a forecast day or a weather circle. [Open-Meteo](https://open-meteo.com/en/docs) forecasts refresh hourly. Each site's daily maximum temperature and wind, minimum humidity and total rainfall are ranked against its preceding 30 days with ties assigned mid-rank. Humidity and rain are reversed, then all four percentiles are averaged. Bands start at 0, 25, 50 and 75. The resulting experimental index covers six sample sites. It cannot estimate ignition probability, local fuel moisture or conditions throughout a mountain district.
5. In Recovery choose a forest incident and two clear dates. The [Earth Search catalogue](https://earth-search.aws.element84.com/v1) and [Sentinel-2 COGs](https://registry.opendata.aws/sentinel-2-l2a-cogs/) receive site queries. The analysis uses Copernicus Sentinel-2 L2A, a 50 by 50 grid of 20 m cells, B8A with B04 for NDVI and B8A with B12 for NBR. Only comparable vegetation or bare land classes in both scenes count. At least half the square must be usable. dNBR is earlier minus later NBR. Use a locally calibrated threshold only for screening. Revisit the same site and compare field observations before drawing conclusions.
6. Briefings generates a rolling seven-day PDF and archives the previous completed week on the first scheduled run after Monday midnight IST. The report uses database queries and rules. It can include partial weeks when the server was offline. The thermal, intelligence_cache, reviews, recovery and briefings tables live in the same private SQLite database. The server retains the last successful feed if an update fails.

The Windows launcher uses this workspace's Python environment. For an extracted archive use the installation steps above. Set VANRAKSHA_HOST to the laptop's current Wi-Fi IPv4 address before launching Python to enable LAN access. Plain LAN HTTP lacks encrypted transport and offline page installation. Use only dummy data on a trusted demo network. Use HTTPS for real devices.

## Data and tests

The local Python server creates .private/reports.db with cases, reports, history and request limits. Original image bytes are stored in SQLite and served through authenticated photo routes. Keep this directory private and back it up. Supabase handles officer authentication and the existing forest records. Public reports require connection to this server. The CPU model can run without internet after installation. Supabase and map tiles require connectivity.

POST /api/reports accepts multipart form data. GET /api/cases and GET /api/photo/<id> require an approved Supabase bearer token. POST /api/cases/<id> checks the current record version and records decisions or an officer-approved link. Never publish this source directory as static files.

Production build and isolated Chromium tests passed with two simulated officer identities, real inference and temporary SQLite. Covered mobile width, preset and photo-free submissions, manual pin, unknown location, static maps, original and annotated photos, linking, repeated numbers, status changes and cross-session resolution. API checks covered invalid images, malformed numbers, coordinate validation, anonymous access denial, repeated IDs, database reinitialization, confirmation, stale updates, photo similarity and rate limits. Live officer sessions still require account-holder testing.
## Model evaluation

The candidate is [luminous0219 YOLOv8n](https://github.com/luminous0219/fire-and-smoke-detection-yolov8). Inspected README, args.yaml, results.csv, checkpoint metadata, validation montage, PR/F1 curves and confusion matrix. The local 6,262,051-byte best.pt checkpoint has class 0 fire and class 1 smoke. SHA-256 is ac0a10257b2bc1f20c9d957f8adeeb61dd6140322fc19d0b4a116cb491776d16.

The repository reports 640-pixel training over 150 epochs, AP50 of 0.950 for fire and 0.901 for smoke, combined F1 near 0.86 at 0.411 confidence, and final mAP50–95 of 0.640. Its confusion matrix shows more missed smoke objects than missed fires and false detections against background for both classes. These metrics describe its own validation set.

Local CPU spot checks used the six [DeepQuestAI samples](https://github.com/DeepQuestAI/Fire-Smoke-Dataset/tree/master/Assets). Dataset overlap is unknown. Peak matching confidence rounded to whole percentages is shown below. A dash means no detection at the 15% inference floor.

| Sample | Original | Brightness ×0.3 | Blur radius 8 | 96 × 72 |
|---|---|---|---|---|
| Fire 1 | 77 | 61 | 45 | 77 |
| Fire 2 | 75 | 61 | — | 65 |
| Smoke 1 | 73 | 27 | 33 | — |
| Smoke 2 | 23 | 68 | 16 | 43 |
| Neutral 1 | — | — | 51 smoke | — |
| Neutral 2 | — | — | — | — |

Reducing the subject to a thumbnail inside a larger grey frame lost both smoke detections. This simulates smaller subjects only. Actual distance, phone camera performance, false-alarm frequency and image age remain unvalidated. Use for assisted review only. A stronger next evaluation needs locally labelled phone images stratified by range, weather, lighting, compression and confusing backgrounds such as mist and cloud. Compare against a detector fine-tuned on that material with independent incident-level holdouts.

The demo flags confidence below 60% or poor sharpness, exposure or resolution as uncertain. This threshold is provisional. Visual estimates use the union of box areas, brightness inside boxes and region count, constrained by quality and confidence. These measures cannot establish actual spread, temperature, danger to people or photograph authenticity. An absent photo or missing evidence yields no fabricated confidence or severity.

The upstream repository includes AGPL-3.0. See MODEL-LICENSE.txt and [Ultralytics licensing](https://www.ultralytics.com/license). Preserve notices and review corresponding-source requirements before distributing this integration or offering network access to modified covered software. Section 13 requires a source offer to remote users of modified covered programs. Confirm the rights to the weights and training data separately before wider deployment. This package is prepared for local evaluation.
