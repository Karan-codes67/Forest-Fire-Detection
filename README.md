# वन-Raksha

![VanRaksha • From forest fire alert to verified recovery](docs/forest.svg)

**Live on Render.** Both apps are available from anywhere with internet and can be installed on Android from Chrome. [Civilian app](https://forest-fire-detection-ya1m.onrender.com/civilian/) · [Officer app](https://forest-fire-detection-ya1m.onrender.com/officer/)

**वन-Raksha helps forest officers connect eyewitness reports with satellite hotspots and follow a fire through recovery.** Built at the 2026 Goa University Infofest Hackathon, the prototype pairs an English and Hindi reporting app with a shared officer dashboard.

**[Watch the live demo on YouTube](https://youtu.be/H_bq_gCZl_o)**

[Quick start](#quick-start) · [Android apps](#try-or-install-on-android) · [Architecture](#architecture) · [Presentation](VanRaksha-Presentation.pptx)

## VanRaksha in action

<table>
<tr>
<th width="33%">Satellite heatmap</th>
<th width="33%">Civilian reporting</th>
<th width="34%">Officer dashboard</th>
</tr>
<tr>
<td align="center" valign="top"><a href="docs/satellite-heatmap-india.png"><img src="docs/satellite-heatmap-india.png" height="180" alt="Zoomed satellite heatmap showing thermal detections over central and eastern India"></a></td>
<td align="center" valign="top"><a href="docs/citizen.png"><img src="docs/citizen.png" height="180" alt="Mobile fire and smoke reporting screen"></a></td>
<td align="center" valign="top"><a href="docs/officer.png"><img src="docs/officer.png" height="180" alt="Officer dashboard showing incident counts by status"></a></td>
</tr>
<tr>
<td valign="top">Compare community reports with NASA FIRMS hotspot clusters across India.</td>
<td valign="top">Pin a fire or smoke sighting and send it when you reconnect.</td>
<td valign="top">Verify reports and track how long cases take to resolve.</td>
</tr>
</table>

*Click any image to enlarge it. The heatmap shows saved thermal observations. The dashboard uses sample data.*

### What happens when a witness loses signal?

A witness sees smoke across a valley at 3:10 pm. They place the pin on the opposite hillside, attach a photo and submit offline. Their phone reconnects at 3:45 pm.

1. **The original observation time survives.** IndexedDB keeps the report and photo on the device. The app retries delivery with the same submission ID.
2. **The officer gets a notification on delivery.** With a confirmed pin, **View on heatmap** opens the reported area alongside NASA FIRMS satellite observations. Reports with unknown locations stay available for manual review.
3. **The officer checks the evidence.** The dashboard suggests related reports using location, observation time and similarity. Linking keeps the original submissions and decision history.
4. **Follow-up continues after containment.** The forest incident workflow requires independent confirmation for closure. Later visits record vegetation, erosion and spring conditions. Officers can review suspected reignition and compare satellite imagery over time.

## Quick start

### Try or install on Android

Open either link in **Chrome on your Android phone**. You can try the app in Chrome or install it from **⋮ → Add to Home screen → Install**. If Chrome shows **Install app** directly, tap that. Repeat for the other app to get two separate icons.

| App | Open on your phone | Sign-in |
| --- | --- | --- |
| **VanRaksha Civilian** | [Open Civilian app](https://forest-fire-detection-ya1m.onrender.com/civilian/) | Enter a test number and use the demo code shown on screen. |
| **VanRaksha Officer** | [Open Officer app](https://forest-fire-detection-ya1m.onrender.com/officer/) | Access requires a verified email address approved for officer use. Contact [Karan](https://github.com/Karan-codes67) to request access. |

*First load after inactivity may take about a minute. Use sample reports in the hosted demo.*

<details>
<summary><b>Run locally or host your own copy</b></summary>

### Run locally

Use **Python 3.12**, **uv**, **Node.js 22 LTS** and a **Supabase** project. These commands use Windows PowerShell.

```powershell
git clone https://github.com/Karan-codes67/Forest-Fire-Detection.git
cd Forest-Fire-Detection
npm ci
uv venv --python 3.12
uv pip install -r requirements.txt --torch-backend cpu
```

In a fresh Supabase project, disable public signups, create two confirmed officer accounts and run [schema.sql](schema.sql) once in the SQL Editor. Copy the user IDs from **Authentication → Users**. The forest workflow trusts authenticated accounts, so restrict membership to approved officers.

Create `.env.local` beside `package.json` before building. Use the publishable key and keep privileged credentials out of the frontend.

```ini
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
OFFICER_IDS=FIRST_UUID,SECOND_UUID
```

```powershell
npm run build
$env:VANRAKSHA_DEMO_OTP = '1'
.\.venv\Scripts\python.exe -u server.py
```

Open [Civilian reporting](http://127.0.0.1:4173/#civilian) and [Officer dashboard](http://127.0.0.1:4173/#desk) on the same computer. After building, Windows users with Edge can also run [Launch Judge Demo.cmd](Launch%20Judge%20Demo.cmd) to start both windows.

> **Local demo** · The civilian form displays its own one-time code. This simulates phone verification. The prototype has no emergency dispatch connection.

### Host the apps

1. On an always-on host, clone the repo and follow **Run locally** to configure Supabase, install dependencies, and build the frontend.
2. Run `server.py` under a service manager so the server restarts automatically. Put an HTTPS reverse proxy on the same host and route your domain to `127.0.0.1:4173`. Keep `.private` on persistent storage so reports and the phone session signing key survive restarts.
3. Add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_VERIFY_SERVICE_SID` to the server environment for live civilian SMS. Keep `VANRAKSHA_DEMO_OTP` unset on the hosted server. Confirm your Verify service can deliver to your test phone number.
4. On Android, open the HTTPS address ending in `/civilian/` in Chrome. In the browser menu, choose **Install app** or **Add to Home screen**. Repeat with `/officer/` to get a separate launcher icon.

Open the civilian app at least once online before testing offline reporting. The phone needs connectivity for SMS verification and for reports to reach officers. Existing signed-in users can queue a report on their device and send it on reconnect.

### Deploy to Render

Create one **Python 3 Web Service** from branch `main`, with the root directory left blank. Set these fields:

| Field | Value |
| --- | --- |
| Build Command | `bash build-render.sh` |
| Start Command | `python -u server.py` |
| Health Check Path | `/healthz` |

Add the Supabase and officer variables listed under **Run locally**. Add the Twilio Verify credentials listed above for civilian SMS login. Render provides `PORT`. For a sample-data demo without SMS, set `VANRAKSHA_HOSTED_DEMO_OTP=1` and leave the Twilio variables unset. The civilian page displays the code and does not verify phone ownership. Keep this flag unset for live SMS verification.

For a Free-plan demo, set `VANRAKSHA_DISABLE_AI=1` to avoid loading the photo model into the 512 MB instance. Photos still reach officers for manual review. Free instances sleep and lose local files. To retain SQLite data and the reporter session signing key on a paid instance, mount a persistent disk at `/var/data` and set `VANRAKSHA_DATA_DIR=/var/data`.

After the deploy is live, open `/civilian/` and `/officer/` on the Render HTTPS hostname in Android Chrome and install each separately.

#### Keep reports and photos on the Render Free plan

In Supabase, open **Connect** and copy the **Session pooler** URI. Substitute your database password, percent-encoding reserved URI characters if needed. In Render **Environment**, save the full URI as the secret `DATABASE_URL`, then deploy. Keep it out of the frontend, source control, and logs. The server uses TLS and creates its own `vanraksha_private` schema on startup. Use the database owner URI during initial setup. No change to the existing officer sign-in configuration is required.

Submit a new sample report with a photo, confirm both appear in the officer dashboard, restart the service, then check again. This setting does not import previous SQLite reports. Keep copies of any reports you need before switching. Local development still uses SQLite when the URI is absent.

Photo bytes count toward the Supabase database quota. Use this setup for a small demo and monitor usage. Supabase Free projects can pause after a period of inactivity. A pause preserves the data, and the project can be restored from the Supabase dashboard.

</details>

<details>
<summary><b>Try the offline workflow step by step</b></summary>

1. Sign in with an officer account. In a separate browser profile, open the civilian page online and use a fictional ten-digit Indian mobile number starting with 6–9. Enter the displayed demo code.
2. Choose **Report Smoke**, confirm a pin and optionally attach a JPEG, PNG or WebP image. Switch only the civilian tab to **Offline** in DevTools and submit.
3. Restore connectivity with the civilian page open. Allow a dashboard refresh cycle of about 12 seconds. Open the pending bell and choose **View on heatmap**.
4. Compare the pin with nearby observations, then review the submission in **Community reports**. Record a decision and open **Summary** to see the updated breakdown.

</details>

## Architecture

```mermaid
flowchart LR
  A[Civilian · React] -->|Offline| B[(IndexedDB)]
  B -->|Retry on reconnect| C[Flask API]
  A -->|Online| C
  C -->|Optional photo| D[Local YOLOv8n]
  C <--> E[(SQLite)]
  F[NASA FIRMS · VIIRS] --> C
  G[Sentinel-2 · Open-Meteo] --> C
  H[Officer · React + Leaflet] <--> C
  H <--> I[Supabase Auth, forest records and storage]
```

| Officer question | Evidence |
| --- | --- |
| Is there visible fire or smoke? | [Local inference](detection.py) draws bounding boxes and estimates visual severity. A weak or missing detection still leaves the report available for review. |
| Could two reports describe the same fire? | [Case matching](server.py) compares reports within 1 km and two hours. Repeated numbers and similar photos limit how much corroboration increases priority. |
| Was heat detected nearby? | [Intelligence](intelligence.py) compares satellite detections with observations within 2 km and six hours. Hotspots can have other sources, and clouds or gaps between passes can hide a fire. |
| Is the site recovering? | [Recovery analysis](recovery.py) compares Sentinel-2 vegetation and burn indices across dates. Field visits add observations from the ground. |

The Python server serves both the built UI and the APIs. Keep `.private/reports.db` private and backed up. It contains reporter contact details, photos and case history. Supabase stores the separate forest records and evidence. Map tiles, feed updates and Supabase require connectivity.

<details>
<summary><b>Satellite sources, weather and weekly briefings</b></summary>


- Open Officer → Intelligence → Monitor. The server requests seven-day South Asia VIIRS files from [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/content/active_fire/) every 30 minutes while running. NOAA-20, NOAA-21 and Suomi NPP feeds are processed independently. Filtering uses a simplified [geoBoundaries India ADM1](https://www.geoboundaries.org/) boundary from DataMeet India, [CC BY 2.5 IN](https://creativecommons.org/licenses/by/2.5/in/). Border classifications are approximate. A feed timestamp records retrieval. Check acquisition time separately. Pass gaps, clouds, small fires and processing delays limit coverage. A thermal anomaly may have a non-forest source.
- Choose an orange marker. Inspect public and forest observations within 2 km and six hours, including delayed submissions. Select a synced incident to link each source, or create a possible fire for review. Creation uses the original forest event queue. Confirm sync in Forest incidents before linking additional evidence. These suggestions neither dispatch a team nor alter public priority. The local SQLite reviews table keeps source, incident, officer and time. The same server must be used by both officers. No new Supabase migration is required.
- Select a forecast day or a weather circle. [Open-Meteo](https://open-meteo.com/en/docs) forecasts refresh hourly. Each site's daily maximum temperature and wind, minimum humidity and total rainfall are ranked against its preceding 30 days with ties assigned mid-rank. Humidity and rain are reversed, then all four percentiles are averaged. Bands start at 0, 25, 50 and 75. The resulting experimental index covers six sample sites. It cannot estimate ignition probability, local fuel moisture or conditions throughout a mountain district.
- In Recovery choose a forest incident and two clear dates. The [Earth Search catalogue](https://earth-search.aws.element84.com/v1) and [Sentinel-2 COGs](https://registry.opendata.aws/sentinel-2-l2a-cogs/) receive site queries. The analysis uses Copernicus Sentinel-2 L2A, a 50 by 50 grid of 20 m cells, B8A with B04 for NDVI and B8A with B12 for NBR. Only comparable vegetation or bare land classes in both scenes count. At least half the square must be usable. dNBR is earlier minus later NBR. Use a locally calibrated threshold only for screening. Revisit the same site and compare field observations before drawing conclusions.
- Briefings generates a rolling seven-day PDF and archives the previous completed week on the first scheduled run after Monday midnight IST. The report uses database queries and rules. It can include partial weeks when the server was offline. The thermal, intelligence_cache, reviews, recovery and briefings tables live in the same private SQLite database. The server retains the last successful feed if an update fails.

</details>

<details>
<summary><b>Model evaluation, limitations and licensing</b></summary>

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

</details>
