# Decisions

## Land management (Phase 1, 3.3.0)

- Land is read at Home as soon as Home is set. Every finding is a caution, never "out of limits".
- National BLM Surface Management Agency layer only (no Arizona-specific layer; that is a separate branch).
- Tribal and Native (BIA, NTVALL, NTVPIC), NPS, FWS and Department of Defense (including USACE) warn
  "Seek or Notify Land Management Agency." Other managers are listed only.
- Wilderness: "A Wilderness Incursion is required by the Land Management Agency." At Home it takes
  precedence over the manager warning.
- The USFS ranger district is looked up only when the land manager (at Home or in the flight area) is USFS.
- Not included: PAD-US local-manager lookup, "near boundary" flag.

## Polygon flight area (Phase 2)

- A polygon is an optional alternative to target + corridor + ring. No target is needed with one.
- **Polygon only: transit from Home to a polygon is not checked** (terrain between, obstacles, TFRs,
  airspace, land). The planner and the pre-flight report say so when Home is outside the area.
- An existing shape is picked by tapping it; any polygon visible, including Data Sync shapes.
- Drawing uses Air Aware's own tool: 3 to 50 corners, Undo / Done / Clear, no dragging, no crossing
  outlines. Nothing is added to the map as a CoT.
- Transit time and time on station use the furthest point of the polygon.
- Sent to a Data Sync: Home, operating range, the flight area (with altitude height) and the UAS grid.
- Land is checked over the whole flight area for both plan types, in addition to the Home check.
- Over an area, wilderness is listed first and every warning manager is still raised.

## Flight Risk Assessment (3.5.0)

- Points FRAT in the PAVE layout, modelled on the FAA sample FRATs, not a GAR (green-amber-red) worksheet.
- Environment items are scored from the plan and weather; the pilot cannot untick them.
- Bands: low under 10, medium from 10, high from 20, set in Settings. Medium is a caution, high is
  out of limits, so the pilot note is required. Unreviewed questions are a caution.
- Night and civil twilight come from the sun elevation at Home, at the time of viewing (not a planned
  launch time).
- Item points are fixed in code (`plugin/lib/frat.ts`), not editable in Settings.

## Implementation choices, not yet confirmed

- Holes in a picked polygon are ignored (this can only over-report).
- A picked shape is a copy; later edits to the shape do not follow.
