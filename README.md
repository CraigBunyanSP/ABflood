# Aberfoyle River Outlook

A self-updating web page for Aberfoyle that shows river levels, the rainfall forecast for the hills above the village, a five day flood outlook, and tide times and river state for Stirling. It refreshes every 30 minutes and costs nothing to run on GitHub.

This is a community tool, not an official warning service. SEPA Floodline is the authority.

## Setting it up (about 10 minutes)

1. Create a free GitHub account if you don't have one, then create a new **public** repository (for example `aberfoyle-river`). Public matters, because scheduled runs on public repos are free and unlimited.
2. Upload everything in this folder to the repository, keeping the folder structure (`.github/workflows/update.yml` must be included, it's what makes it self-running). The easiest way is to drag the unzipped folder onto the "uploading an existing file" link on the empty repo page, or use GitHub Desktop.
3. In the repo go to **Settings > Pages** and set **Source** to **Deploy from a branch**, branch **gh-pages**, folder **/ (root)**. (GitHub usually does this by itself the first time the workflow publishes.)
4. Go to the **Actions** tab, pick **Update river data**, and click **Run workflow**. After a minute or so it will show a green tick and a link to the live page, something like `https://<your-username>.github.io/aberfoyle-river/`.
5. That's it. It will now update itself every 30 minutes. Share the link.

If you want a nicer address (for example `aberfoyleriver.scot`), buy the domain and add it under Settings > Pages > Custom domain.

GitHub sometimes runs scheduled jobs late at busy times. If you want it to the minute, a free service like cron-job.org can trigger the workflow through GitHub's API instead.

## What it uses

| Data | Source | Used for |
|---|---|---|
| Duchray Water at Renagour Bridge, Aberfoyle (15 min) | SEPA KiWIS API, ts 61246010 | Live level, chart, flood warning level |
| Renagour Bridge daily maximum since 2015 | SEPA, ts 61250010 | "Highest since..." context |
| Loch Ard level (15 min) | SEPA, ts 61262010 | Live level, chart |
| High Corrie (Gartmore) rain gauge (hourly) | SEPA, ts 56545010 | Measured rain |
| River Forth at Craigforth, Stirling | SEPA, ts 59973010 and 59977010 | Stirling river state |
| Rainfall, snowfall and temperature forecast | Open-Meteo, UK Met Office model (`ukmo_seamless`) | Flood outlook |
| Sea level including tides, Forth at Leith | Open-Meteo marine API | Stirling tide times (+45 min) |
| Flood warning status for Aberfoyle | SEPA Floodline page, group 27335 | Headline |
| Weather warnings | Met Office RSS, Central, Tayside & Fife | Headline |
| Council river sensors | Stirling Council / Hydro International Timeview images | Embedded charts |

No API keys are needed.

## How the outlook works

The model is a logistic regression in `scripts/model.mjs`, fitted on March 2022 to November 2026. It predicts the chance that Renagour Bridge reaches:

- **2.5 m** ("flood warning level"). Every SEPA flood warning for Aberfoyle since late 2025 was issued when Renagour passed about this level.
- **2.0 m** ("river high").

It uses three numbers, all from the same forecast model, averaged over three points on the catchment:

- rain in the 24 hour window being forecast
- rain in the 24 hours before that
- rain in the 7 days before that (how wet the ground is)

On the training data, days given under 5% almost never reached 2.5 m, 5 to 20% reached it 7% of the time, 20 to 50% reached it 36% of the time, and over 50% reached it 88% of the time.

Known limits:

- It was fitted on near-observed rainfall, so real forecasts (especially 3 or more days out) are less certain than these numbers suggest.
- It doesn't include snowmelt. The page flags when there's likely snow on the hills and a thaw is forecast.
- It doesn't use the river's current level. The headline and today's card do, so a river that's already high is shown as high.
- Renagour Bridge measures the Duchray Water only. Loch Ard is shown alongside because it rises and falls more slowly.

`docs/history.csv` logs every run (level, warning status, forecast rain, probabilities), so after a winter you can check how well it did and refit.

## Tides

Tides don't reach Aberfoyle: the river there is about 19 m above sea level. SEPA's gauges show a clear 12.4 hour tidal rhythm in the estuary and none at Craigforth, Gargunnock, Renagour Bridge or Loch Ard (checked in the dry spell of April to May 2025). Tides are shown for Stirling, where a big tide meeting a high river does matter.

## Files

- `scripts/update.mjs` fetches everything and writes `docs/data.json`. Run locally with `node scripts/update.mjs` (Node 22 or later, no installs).
- `scripts/model.mjs` holds the model and tide maths.
- `docs/index.html` is the page. Plain HTML, CSS and JavaScript, no build step.
- `.github/workflows/update.yml` runs the update every 30 minutes and publishes the page by force-pushing `docs/` (with fresh `data.json`) to the `gh-pages` branch, keeping that branch to a single commit.
- `test/run_fixture.mjs` runs the whole pipeline against made-up data shaped like the real APIs, for testing changes offline.

Data: SEPA (Open Government Licence), Open-Meteo (CC BY 4.0), Met Office, Stirling Council.
