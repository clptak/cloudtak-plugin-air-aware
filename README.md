# Air Aware

A CloudTAK plugin for crews working under or in the air. It answers two questions: what is in the column of air I am in, and what am I allowed to do here. It is a port of the takwerx [AirAware ATAK plugin](https://github.com/takwerx/air-aware). It reads the same published data packs and FAA feeds, draws them on CloudTAK's map, and adds a UAS flight planner.

**Minimum CloudTAK: v14.4.1**. Built and verified against CloudTAK v14.4.1 (commit 184ecb2, 2026-11-27). There is no upper limit, and newer CloudTAK versions are expected to work. Please report breakage as an issue.

## What it does

Nine layers, each switched on or off on its own:

| Layer | What you see | Source |
|---|---|---|
| **TFR** | FAA Temporary Flight Restrictions. Red when in effect, amber when scheduled. Optionally drawn as 3D volumes from floor to ceiling. | tfr.faa.gov list and XNOTAM detail documents |
| **NOTAMs** | Drone operations, parachute drops, unlit towers, cranes, closed runways. Colored by kind, with the FAA text as issued. Zoom 7+. | FAA NOTAM Management Service, via the takwerx relay (republished every few minutes) |
| **Airspace** | Class A–E. Each published shelf is drawn separately, in sectional colors (B/D blue, C/E magenta, Class E from 1,200 ft AGL blue). Zoom 6+. | FAA AIS airspace, takwerx pack |
| **Special Use** | Prohibited, Restricted, Warning and Alert areas, and MOAs, with hours (continuous or activated by NOTAM). Zoom 5+. | FAA AIS airspace, takwerx pack |
| **UAS Ceilings** | The FAA UAS Facility Map grid, colored from 0 ft (red) to 400 ft (green). A pinned line states the ceiling at the map center. Zoom 9+. | FAA UASFM, takwerx pack |
| **UAS No-Fly** | National Security UAS Flight Restrictions: bases, labs, dams and nuclear sites, surface to 400 ft AGL. The details include the FAA point of contact. | FAA NSUFR feature services (full-time, part-time and pending) |
| **Obstacles** | Digital Obstacle File towers, wires, turbines and stacks, labelled with height AGL and top MSL. You can filter by height and type. Zoom 9+. | FAA DOF, takwerx pack |
| **METARs** | Flight-category dots: VFR green, MVFR blue, IFR red, LIFR magenta, as published (never derived). Zoom 6+. | aviationweather.gov |
| **Special Flight Rules Airspace** | SFRAs and special air traffic rules areas (Washington DC, Grand Canyon, New York Hudson/East River corridor, Luke AFB, Niagara Falls, Alaska and Florida terminal areas). Wide-dashed sectional blue with blue labels. Zoom 5+. | FAA AIS airspace (type SATA) |

Clicking anything on the map opens its details in a floating pane. A CoT marker drawn on top takes the click instead.

**UAS Flight Planner** tab. It walks you through the plan one step at a time, and everything recalculates as you change it. Every height is in ft above Home, the way the drone's altimeter reads it:
1. **Home / Takeoff Point**: click the map. The step disappears once Home is set.
2. **Target / Area Of Interest**: click the map, or use **Set Home As Target** to work over the takeoff point. The step disappears once the target is set; **Clear Plan** starts over.
3. **Mission**: max distance from operator (¼, ½, ¾, 1, 1½ mi or custom), target standoff distance (overhead, 250 ft, 500 ft, 1000 ft, ¼ mi or custom) and corridor buffer each side of the track (100, 250, 500, 1000 ft or custom). The flight area is the buffered corridor from Home to the standoff point plus a ring around the target. Shows the target's distance and bearing, the gimbal angle and slant range from the standoff point at your altitude, the furthest point from Home (warns past your range), transit time and time on station from cruise speed and battery endurance (20% reserve).
4. **Altitude**: **Recommend** uses the legal ceiling: the lower of 400 ft and the lowest UAS grid ceiling overlapping the flight area (a 100 ft and a 200 ft cell means 100 ft). **Set My Own** is lowered to that ceiling. A grid below 400 ft is never exceeded; where there is none, a taller obstacle (top plus your clearance) can raise the ceiling above 400 ft, only as far as it needs. Terrain does not change the altitude.
5. **Flight Area Check**: UAS grid cells are drawn across the whole range; everything else only where it overlaps the flight area: UAS grid cells, obstacles (flagged when they reach your altitude plus clearance), TFRs, UAS No-Fly areas, airspace (Class A left out), special use airspace and NOTAMs. When a UAS Facility Map grid overlaps the flight area, it warns you to set up a LAANC authorization or waiver first (a 0 ft grid cannot be approved automatically). You can enter the authorization number, which is optional, not verified and cleared with the plan; entering it replaces the warning with a reminder to check what it covers.

<img src="docs/images/weather-planner.png" alt="Weather in the UAS Flight Planner: each value marked against its limit under a Within Limits banner" width="360">

**Weather** appears at the bottom of the planner, below the Flight Area Check, as soon as Home is set. It fills from the nearest current METAR (aviationweather.gov, through CloudTAK's plugin proxy, so it works in a browser and in the iOS and Android apps): conditions (clear, cloudy, rain, snow), wind speed and direction, gusts, temperature, dew point and spread, visibility and ceiling. Each line is marked within limits, caution or out of limits, and anything not within limits is repeated in the Flight Area Check. **Edit** picks another station or overrides a value with an on-site reading. Limits are under **Settings → Weather Alarms**; the defaults are 25 mph wind, 30 mph gusts, 14 to 104°F, 5°F spread (a caution, flagged as icing risk below 30°F), 3 mi visibility, 900 ft ceiling, 500 ft below clouds, 90 min report age and 20 mi station distance. Thunderstorms and freezing precipitation always alarm. These are advisory surface reports: check your aircraft's limits and the conditions on site.

**Flight Risk Assessment (FRAT)**, below Land Management, is a points score in the PAVE layout (Pilot, Aircraft, enVironment, External pressures) used by the FAA's sample FRATs. Environment items are scored automatically from the plan and the weather: each weather line in caution (+2) or out of limits (+5), wind or gusts within limits but at 75% of the limit or more (+2), night (+3) or civil twilight (+1) from the sun at Home, a TFR or UAS No-Fly area (+5), a UAS grid (+2, or +3 for a 0 ft cell) and no LAANC number entered (+1), special use airspace (+2), NOTAMs (+1), obstacles reaching the altitude (+3), no terrain (+1), the area past the operating range (+3), no time on station (+3) or under 5 min (+2), transit to a polygon not checked (+2) and a land management warning at Home (+2). The pilot ticks the questions that apply (rest and IMSAFE, currency, visual observer, aircraft condition, batteries, sensors, people below, line of sight, interference, traffic, time pressure, crew briefing, communications) and confirms they were all reviewed. The default bands are low under 10, medium from 10 (a caution) and high from 20 (out of limits); both are under **Settings → Flight Risk Assessment**. Until the questions are reviewed, the FRAT is a caution. The answers are kept until **Clear Plan**.

**Pre-Flight Record**, below the weather, documents the plan in a Data Sync. Choose a mission you are subscribed to and can write to (the active one is preselected) and press **Send to DataSync**. A plain-text report is added to the mission log with the keywords `uas` and `preflight`: the result (within limits, caution or out of limits), everything flagged, the plan, the flight area findings, any LAANC or waiver authorization number, the weather with its METAR, the alarm limits in force, and the FRAT score with every item that scored. Unless the plan is within limits, a pilot note is required. With **Send the plan's map objects** on, Home (carrying the report in its remarks), target, standoff point, track, corridor, standoff ring, operating range and (switchable) the UAS ceiling grid squares are also added to the mission, in a folder named `Preflight - <date time>`. With **Settings → 3D volumes** on, the UAS ceiling squares, flight corridor and standoff ring are raised to their ceiling or the planned altitude: the sent shapes carry the CoT height (only on a server with the [optional server route](#optional-server-route-for-3d-pre-flight-objects); otherwise they are sent flat, with a warning), and this plugin draws the active mission's copies in 3D in CloudTAK. Editing such a shape in CloudTAK removes its CoT height. Each send adds new entries and objects. **Preview** shows the report first. Sending needs a connection.

Home is drawn as an ICS helispot (H in a circle) and the target as a hostile diamond. **Clear Plan** is at the bottom of the planner and in the Air Aware header while a plan is up.

While a plan is up, the map shows only the hazards that overlap the flight area, whatever the Layers switches say. Clear the plan to browse the layers again.

Distances in miles also show feet (for example 0.62 mi / 3,274 ft). **Settings → Units** switches the panel between Imperial (default) and Metric (km / m, m, km/h). Published records in the details pane (TFR and airspace limits, obstacle heights) stay in the feet they were published in.

Settings (layers, obstacle filters, planner numbers) are stored per browser.

## How to use

1. Open the CloudTAK main menu and choose **Air Aware**.
2. In **Layers**, switch on what you need. Each layer's status line says what it is showing and what it is *not* showing (for example, zoom gates or unreachable sources). A quiet map is not an empty sky.
3. Click a feature to read its details.
4. The planner reads ground elevation from CloudTAK's terrain (for obstacle tops relative to Home, the gimbal angle and the terrain readout), with 3D terrain on or off. It tries the terrain (raster-dem) overlay on the map first, then the server's **Default Terrain** (Admin → Config → Map, for example as set by the Terrain Data Downloader plugin), then MapLibre's 3D terrain. Where none of these has data, it says so.

### Differences from the ATAK plugin

- No offline tile store. The plugin keeps fetched data in memory for the session (manifests for hours, NSUFR for an hour, TFRs for 5 minutes, NOTAMs for 3 minutes, unchanged tiles until the manifest changes).
- Land management is read at Home and over the flight area. It lists who manages the land, not who owns it; boundaries are 1:24,000. Every finding is a caution, never "out of limits". Operational guidance, not a legal determination.
- The planner uses a Home-to-target corridor and target ring and works in ft above Home. Instead of a target, the flight area can be a polygon: an existing shape tapped on the map, or one drawn in the planner (3 to 50 corners). Transit from Home to a polygon is not checked. "Make a geofence from a restriction", and the LAANC / DroneZone / Flight Service links are not included.
- Terrain comes from CloudTAK's terrain (DEM overlay or the server's Default Terrain), not ATAK's elevation data.
- 3D volumes start at the map's ground plane and are not corrected for terrain. Read the published numbers on the details page.

## TAK Portal Marketplace

### Configuration required

Air Aware needs no server route and no API image rebuild (one [optional route](#optional-server-route-for-3d-pre-flight-objects) adds CoT height to pre-flight objects). It reaches the FAA and takwerx sources through CloudTAK's own plugin proxy (`POST /api/proxy`), using the signed-in user's session.

1. **One-time admin setup** (CloudTAK admin settings): turn on the **plugin proxy** (`proxy::enabled`) and add these origins to the proxy whitelist (`proxy::whitelist`):

   ```
   https://mapdepot.takwerx.org
   https://tfr.faa.gov
   https://services6.arcgis.com
   https://aviationweather.gov
   https://services1.arcgis.com
   https://gis.blm.gov
   https://apps.fs.usda.gov
   ```

   They serve the airspace, obstacle, UAS Facility Map and NOTAM packs; the TFR list and details; FAA AIS Special Flight Rules Airspace and the NSUFR services; METARs, and land management at Home (BLM surface management, designated wilderness, USFS ranger districts). Until this is done, each layer's status line names the origin that is missing.
2. **Outbound HTTPS from the CloudTAK API container** to those origins. No action is needed if the server already has normal internet egress.
3. After install: **Settings → Refresh App** in CloudTAK (a normal browser refresh is not enough).

Limits of CloudTAK's proxy: responses are capped at 1 MB and requests time out after 15 s. Every pack file Air Aware reads fits. The NSUFR pack does not (about 1.7 MB), so the UAS No-Fly layer reads the FAA's NSUFR feature services directly, in pages.

For the planner's ground readouts, CloudTAK needs terrain data: either a **Default Terrain** set under Admin → Config → Map (for example by the Terrain Data Downloader plugin), or a terrain overlay that users add themselves. Without one, the planner still sets the altitude from the grid but cannot place obstacle tops relative to Home.

### Catalog entry
```json
{
  "id": "air-aware",
  "name": "Air Aware",
  "description": "TFRs, NOTAMs, airspace, UAS ceilings, UAS no-fly zones, obstacles, METARs and a UAS flight planner.",
  "repo": "https://github.com/ValleyTacticalSolutions/cloudtak-plugin-air-aware.git",
  "ref": "main",
  "added": "2026-11-20",
  "maintainer": "ValleyTacticalSolutions",
  "web": { "source": "plugin", "dest": "air-aware" },
  "exclude": ["test", "docs", "**/*.md"],
  "detect": ["api/web/plugins/air-aware/index.ts", "app/plugins/air-aware/index.ts"],
  "additionalActions": [
    {
      "title": "Enable the CloudTAK plugin proxy",
      "text": "Air Aware reads public FAA and takwerx data through CloudTAK's plugin proxy.",
      "instructions": [
        "In CloudTAK admin settings, turn on the plugin proxy (proxy::enabled).",
        "Add https://mapdepot.takwerx.org, https://tfr.faa.gov, https://services6.arcgis.com, https://aviationweather.gov, https://services1.arcgis.com, https://gis.blm.gov and https://apps.fs.usda.gov to the proxy whitelist (proxy::whitelist).",
        "Make sure the CloudTAK API container can reach those origins over HTTPS.",
        "After install, have users run Settings -> Refresh App in CloudTAK."
      ],
      "snippet": "curl -sI https://mapdepot.takwerx.org/airaware/airspace/airspace.json https://tfr.faa.gov/tfrapi/exportTfrList https://aviationweather.gov/api/data/metar?ids=KDEN"
    }
  ]
}
```
<!-- Requires CloudTAK v14.4.1 or newer (catalog has no version field; this note is for reviewers). -->

To list it: submit the repo URL through TAK Portal's CloudTAK Marketplace plugin request form, or open an issue/PR on ValleyTacticalSolutions/TAK-Portal adding the entry to `catalog/cloudtak-plugins.json`.

## Manual install (without TAK Portal)

```bash
CT=/path/to/CloudTAK
mkdir -p "$CT/app/plugins/air-aware"
cp -a plugin/. "$CT/app/plugins/air-aware/"
```
Then rebuild the CloudTAK web build, do the one-time proxy setup above, and run **Settings → Refresh App** in CloudTAK.

**Upgrading from 2.x:** replace the old server route, `api/stateless/routes/plugin-air-aware.ts`, with the one below (or delete it), rebuild the API image, and do the proxy setup. The 3.x data layers no longer use a server route. If TAK Portal installed 2.x and you do not want the optional route, drop `routes` from its catalog entry.

## Optional server route for 3D pre-flight objects

`server/plugin-air-aware.ts` adds `PUT /api/plugin/air-aware/mission/:guid/cot`, which submits the pre-flight objects with the CoT `<height>` that CloudTAK's own route drops. It requires the same mission permissions as the core route. To install it:

```bash
cp server/plugin-air-aware.ts "$CT/api/stateless/routes/"
```
Then rebuild the API image.

## Upstream requests

All requests go through `POST /api/proxy` as the signed-in user (`plugin/lib/egress.ts`). The plugin builds every URL itself and refuses any origin outside the seven above.

| Data | Upstream |
|---|---|
| Pack manifests | `mapdepot.takwerx.org/airaware/<pack>/<pack>.json` |
| Pack tiles | `…/<pack>/tiles/<lat>_<lon>.json.gz` (unpacked in the browser) |
| Airspace wide areas | `…/airspace/wide.json.gz` |
| UAS No-Fly | `services6.arcgis.com/…/DoD_Mar_13`, `Part_Time_National_Security_UAS_Flight_Restrictions`, `UAS_NSR_Pending` (paged) |
| Special Flight Rules Airspace | `services6.arcgis.com/…/Airspace/FeatureServer/0` (TYPE_CODE SATA) |
| TFR list / detail | `tfr.faa.gov/tfrapi/exportTfrList`, `tfr.faa.gov/download/detail_<id>.xml` |
| METARs | `aviationweather.gov/api/data/metar?bbox=…` |
| Land manager | `gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_LimitedScale/MapServer/1` (point and polygon queries, `ADMIN_AGENCY_CODE`) |
| Wilderness | `services1.arcgis.com/IAQQkLXctKHrf8Av/…/Designated_Wilderness/FeatureServer/0` (point and polygon queries) |
| USFS ranger district | `apps.fs.usda.gov/arcx/rest/services/EDW/EDW_RangerDistricts_03/MapServer/0` (point and polygon queries, only on Forest Service land) |

## Core imports

None. The plugin imports nothing from CloudTAK's `src/`, so it also works as a runtime bundle:

- `plugin/lib/host.ts` resolves the CloudTAK server URL and token and makes authenticated requests (`apiFetch`). `PluginAPI` has no server-URL or authenticated-fetch helper, so this is local to the plugin.
- `plugin/lib/egress.ts` sends every outside request through CloudTAK's plugin proxy.
- `plugin/lib/vendor/MenuTemplate.vue` is a copy of CloudTAK's menu frame. Re-sync it when CloudTAK changes the menu chrome.
- The host's `cloudtak-app` store is read from `api.pinia` for `isMobileDetected`.

## Mobile (CloudTAK iOS/Android app)

The mobile bundle needs **CloudTAK v14.4.1 or newer** (runtime plugins, the same minimum as the compiled Marketplace install).

The native apps only run runtime bundles, not plugins compiled into the web build. The bundle needs only the one-time proxy setup under Configuration required. If the server has the optional route, the app uses it too.

1. Build: `npm install && npm run bundle` creates `release/air-aware-<version>.tar.gz` (`manifest.json` + `index.js`). Each push to `main` with a new `package.json` version publishes a GitHub release carrying the same file.
2. Upload (CloudTAK admin): `POST /api/plugin/bundle` with the tar.gz.
3. On the phone: **Settings → Plugins**, then load Air Aware. It is stored on the device and loads offline.

The bundle contains everything except `vue`, `vue-router` and `@tak-ps/vue-tabler`, which the app provides.

## Development

The Marketplace install compiles the plugin inside CloudTAK. To check it against the latest CloudTAK `main` (ESLint, `vue-tsc`, Vite build):

```bash
bash verify-cloudtak.sh . air-aware
```

## License

AGPL-3.0-or-later, the same license as the AirAware ATAK plugin it is ported from. The data packs are published by takwerx, and the underlying data is from the FAA and aviationweather.gov.
