/**
 * Building into the Floodplain
 * For cities that at least doubled their built-up area between 1990 and 2020,
 * how much of the new growth landed in the mapped 100-year flood zone?
 *
 * Paste into the Google Earth Engine Code Editor (code.earthengine.google.com) and press Run.
 * All processing runs on GEE servers. Nothing is downloaded. The only output is a
 * small CSV (one row per city) plus a one-row global summary, exported to Google Drive.
 *
 * Data (all in the public GEE catalog, nothing to upload):
 *   - Urban centres:  GHS-SMOD, class 30 "urban centre". GHS-UCDB uses the same definition.
 *                     To use your own UCDB polygons instead, set CFG.ucdbAsset.
 *   - Built-up:       GHS-BUILT-S R2023A (m² built per 100 m cell)
 *   - Population:     GHS-POP R2023A, 2020
 *   - Flood hazard:   JRC CEMS GloFAS river flood hazard v2.1, chosen return period (default RP100).
 *                     v1 (deprecated by Google) gives near-identical results; kept as a check
 *   - Water:          JRC Global Surface Water 1.4, to leave permanent rivers and lakes out of
 *                     the land baseline for S (nobody can build on them)
 *   - Names:          USDOS LSIB (country, world region), FAO GAUL 2025 level 1 (province/state)
 *
 * The same analysis runs from Python in gee/floodplain.py (keep the two in step).
 *
 * City names are not in any GEE dataset. They are added afterwards by analysis/build.py
 * (nearest large place in Natural Earth), using the lat/lon written here.
 *
 * TWO MODES
 *   CFG.testMode = true   Week 1. Runs only the cities in CFG.testCities, prints a table in the
 *                         Console and zooms the map to each. Fast, no export.
 *   CFG.testMode = false  Week 2+. Global run. Two CSV exports appear in the Tasks tab.
 *
 * ROBUSTNESS VARIANTS (plan section 6a): change one setting, set CFG.variant to a short label,
 * run again. The label goes into the export file names, e.g. floodplain_cities_rp500.csv.
 */

var CFG = {
  variant: 'main',      // label for this run: 'main', 'rp10', 'rp500', 'depth05', 'w2000', ...
  testMode: true,       // true = 3 test cities only (Week 1); false = global run
  testCities: [         // [name, lon, lat]; a point inside each city
    ['Dhaka', 90.4125, 23.8103],
    ['Lagos', 3.3792, 6.5244],
    ['Ho Chi Minh City', 106.6297, 10.8231]
  ],
  yearStart: 1990,      // GHSL epochs: 1975 to 2030 in 5-year steps. 2000 for the 2000–2020 check
  yearEnd: 2020,        // 2025 for the 2020–2025 check. City outlines use this year
  minPop2020: 300000,   // city population in 2020
  minGrowth: 2,         // built-up end / built-up start. Sets passes_filter; build.py also derives ≥1.5× and all
  permWater: 90,        // % of 1984–2021 observations with water = permanent water, left out of land
  returnPeriod: 100,    // GloFAS return period: 10, 20, 50, 100, 200 or 500
  minDepth: 0,          // flood if depth > this (m). 0.5 for the depth cut-off check
  floodVersion: 'v2_1', // 'v2_1' (main), 'v1', 'aq_river', 'v2_1_coast', 'aq_both' (see FLOOD_MAPS)
  outline: 'centre',    // 'centre' = urban centres (main); 'cluster' = incl. suburbs (outline check)
                        // The global 'cluster' run is too big for one pass: make the outlines
                        // first (python gee/floodplain.py --outlines --outline cluster) and set
                        // ucdbAsset to 'projects/<project>/assets/floodplain_outlines_cluster'.
  ucdbAsset: null,      // e.g. 'projects/your-project/assets/GHS_UCDB'; null = derive from SMOD
  driveFolder: 'floodplain',
  tileScale: 4          // raise to 8 or 16 if the export runs out of memory
};

// Columns keep the plan's names (built1990_km2, pop2020...). In a time-window variant,
// "1990" means CFG.yearStart and "2020" means CFG.yearEnd; the summary row records both.

// ---------- Rasters ----------
var GHSL = 'JRC/GHSL/P2023A/';
var bStart = ee.Image(GHSL + 'GHS_BUILT_S/' + CFG.yearStart).select('built_surface');
var bEnd = ee.Image(GHSL + 'GHS_BUILT_S/' + CFG.yearEnd).select('built_surface');
var pop2020 = ee.Image(GHSL + 'GHS_POP/2020').select('population_count');
// People at the start and end year, for the people-in-the-flood-zone columns.
var popStart = ee.Image(GHSL + 'GHS_POP/' + CFG.yearStart).select('population_count');
var popEnd = ee.Image(GHSL + 'GHS_POP/' + CFG.yearEnd).select('population_count');
var ghslProj = bEnd.projection();  // Mollweide, 100 m

// Flood zone from the chosen map (same options as floodplain.py --flood-version):
//   v2_1        GloFAS v2.1 river flood (main run)
//   v1          GloFAS v1 river flood (deprecated by Google; robustness check)
//   aq_river    WRI Aqueduct river flood, historical baseline, ~1 km
//   v2_1_coast  GloFAS v2.1 river OR Aqueduct coastal (historical, no subsidence)
//   aq_both     Aqueduct river OR Aqueduct coastal
// Each flag is painted onto a constant image so it can never carry partial masks.
function floodFlag(depth) { return ee.Image(0).where(depth.gt(CFG.minDepth), 1); }
function glofas(version) {
  if (version === 'v1') {
    return floodFlag(ee.ImageCollection('JRC/CEMS_GLOFAS/FloodHazard/v1')
      .filter(ee.Filter.eq('return_period', CFG.returnPeriod)).select('depth').mosaic());
  }
  return floodFlag(ee.ImageCollection('JRC/CEMS_GLOFAS/FloodHazard/' + version)
    .select('RP' + CFG.returnPeriod + '_depth').mosaic());
}
function aqueduct(kind) {
  var ic = ee.ImageCollection('WRI/Aqueduct_Flood_Hazard_Maps/V2')
    .filter(ee.Filter.eq('climatescenario', 'historical'))
    .filter(ee.Filter.eq('returnperiod', CFG.returnPeriod))
    .filter(ee.Filter.eq('floodtype', kind));
  if (kind === 'inuncoast') {
    ic = ic.filter(ee.Filter.eq('year', 2010)).filter(ee.Filter.eq('subsidence', 'nosub'));
  }
  return floodFlag(ee.Image(ic.first()).select('inundation_depth'));
}
var FLOOD_MAPS = {
  v2_1: function () { return glofas('v2_1'); },
  v1: function () { return glofas('v1'); },
  aq_river: function () { return aqueduct('inunriver'); },
  v2_1_coast: function () { return glofas('v2_1').max(aqueduct('inuncoast')); },
  aq_both: function () { return aqueduct('inunriver').max(aqueduct('inuncoast')); }
};
var flood = FLOOD_MAPS[CFG.floodVersion]().rename('flood');

// Gross new built-up: only cells that gained built surface.
var newBuilt = bEnd.subtract(bStart).max(0);
var cellArea = ee.Image.pixelArea();

// Permanent water (rivers, lakes) is not buildable, so it is left out of the land baseline.
// Otherwise S is pulled down in river cities, where the channel itself is in the flood zone.
// The water layer is 30 m and its mask is fractional (on average 20% "missing" inside Dhaka),
// which the sum reducer counts as part-cells. So the water flag is painted onto a constant,
// fully unmasked image first, then averaged from the 30 m pixels into each 100 m GHSL cell.
// Tested on the 3 test cities: land + water = city area, exact.
var gsw = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence');
var water = ee.Image(0).where(gsw.gte(CFG.permWater), 1)
  .setDefaultProjection(gsw.projection())
  .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 1024})
  .reproject(ghslProj)
  .rename('water');                                  // fraction of the cell, 0 to 1
var landArea = cellArea.multiply(ee.Image(1).subtract(water));

// Everything summed per city in one pass. Built-up and area are in m².
var stack = ee.Image.cat([
  bStart.rename('built1990'),
  bEnd.rename('built2020'),
  newBuilt.rename('newBuilt'),
  newBuilt.multiply(flood).rename('newBuiltFlood'),
  bStart.multiply(flood).rename('built1990Flood'),
  landArea.rename('area'),
  landArea.multiply(flood).rename('areaFlood'),
  cellArea.multiply(water).rename('water'),
  cellArea.rename('total'),                          // check: land + water = total
  pop2020.rename('pop2020'),
  popStart.rename('popStart'),
  popEnd.rename('popEnd'),
  popStart.multiply(flood).rename('popStartFlood'),
  popEnd.multiply(flood).rename('popEndFlood')
]);

// ---------- Urban centre polygons ----------
var world = ee.Geometry.BBox(-180, -60, 180, 78);

var testPoints = ee.FeatureCollection(CFG.testCities.map(function (c) {
  return ee.Feature(ee.Geometry.Point([c[1], c[2]]), {name: c[0]});
}));

function centresFromSMOD(region) {
  var smod = ee.Image(GHSL + 'GHS_SMOD_V2-0/' + CFG.yearEnd).select('smod_code');
  // 'centre': urban centres (class 30), as in the GHS-UCDB. 'cluster': also the
  // suburbs and peri-urban rings around them (classes 21-30), a wider outline.
  var urban = CFG.outline === 'cluster' ? smod.gte(21) : smod.eq(30);
  return urban.selfMask().reduceToVectors({
    geometry: region,
    crs: smod.projection(),
    scale: 1000,
    geometryType: 'polygon',
    eightConnected: false,
    labelProperty: 'uc',
    maxPixels: 1e10
  });
}

var centres;
if (CFG.ucdbAsset) {
  centres = ee.FeatureCollection(CFG.ucdbAsset);
} else if (CFG.testMode) {
  // Only vectorise a 150 km box around each test city: seconds instead of a global pass.
  centres = centresFromSMOD(testPoints.geometry().buffer(150000).bounds());
} else {
  centres = centresFromSMOD(world);
}

if (CFG.testMode) {
  // Keep the centre that contains each test point, and carry the test name onto it.
  centres = ee.Join.saveFirst('pt')
    .apply(centres, testPoints, ee.Filter.intersects({leftField: '.geo', rightField: '.geo'}))
    .map(function (f) { return f.set('name', ee.Feature(f.get('pt')).get('name')).set('pt', null); });
}

// ---------- Zonal statistics ----------
var stats = stack.reduceRegions({
  collection: centres,
  reducer: ee.Reducer.sum(),
  crs: ghslProj,
  scale: 100,
  tileScale: CFG.tileScale
});

var KM2 = 1e6;
function ratio(a, b) {
  return ee.Algorithms.If(ee.Number(b).gt(0), ee.Number(a).divide(b), null);
}
function orZero(x) {
  return ee.Number(ee.Algorithms.If(x, x, 0));
}

var cities = stats
  .filter(ee.Filter.gt('built1990', 0))
  .map(function (f) {
    var b90 = f.getNumber('built1990');
    var b20 = f.getNumber('built2020');
    var nb = f.getNumber('newBuilt');
    var nbF = f.getNumber('newBuiltFlood');
    var b90F = f.getNumber('built1990Flood');
    var area = f.getNumber('area');         // land only: permanent water left out
    var areaF = f.getNumber('areaFlood');
    var shareNew = ratio(nbF, nb);          // s_new: share of new growth in the flood zone
    var share1990 = ratio(b90F, b90);       // s_old: share of the start-year city in the flood zone
    var shareLand = ratio(areaF, area);     // s_land: share of city land in the flood zone
    var c = f.geometry().centroid(100);
    var lon = ee.Number(c.coordinates().get(0));
    var lat = ee.Number(c.coordinates().get(1));
    var growth = b20.divide(b90);
    var pop = f.getNumber('pop2020').round();
    var ps = f.getNumber('popStart'), pe = f.getNumber('popEnd');
    var psF = f.getNumber('popStartFlood'), peF = f.getNumber('popEndFlood');
    var sharePopStart = ratio(psF, ps);     // share of the start-year people in the flood zone
    var sharePopEnd = ratio(peF, pe);       // share of the end-year people in the flood zone
    return ee.Feature(c, {
      // Stable id from the centre point, for joining runs and variants.
      city_id: ee.String('uc_').cat(lat.format('%.3f')).cat('_').cat(lon.format('%.3f')),
      name: f.get('name'),                 // set in test mode only; build.py fills the rest
      pop2020: pop,
      built1990_km2: b90.divide(KM2),
      built2020_km2: b20.divide(KM2),
      growth_ratio: growth,
      new_built_km2: nb.divide(KM2),
      new_built_in_flood_km2: nbF.divide(KM2),
      built1990_in_flood_km2: b90F.divide(KM2),
      land_km2: area.divide(KM2),
      land_in_flood_km2: areaF.divide(KM2),
      water_km2: f.getNumber('water').divide(KM2),
      total_km2: f.getNumber('total').divide(KM2),
      share_new_in_flood: shareNew,
      share_1990_in_flood: share1990,
      share_land_in_flood: shareLand,
      // E > 1: the city grew into the flood zone faster than its old footprint sat in it.
      exposure_ratio: ee.Algorithms.If(orZero(share1990).gt(0),
        orZero(shareNew).divide(share1990), null),
      // S > 1: new building is drawn to flood-prone land more than random placement would give.
      selection_ratio: ee.Algorithms.If(orZero(shareLand).gt(0),
        orZero(shareNew).divide(shareLand), null),
      passes_filter: pop.gte(CFG.minPop2020).and(growth.gte(CFG.minGrowth)),
      pop_start: ps.round(),
      pop_end: pe.round(),
      pop_start_in_flood: psF.round(),
      pop_end_in_flood: peF.round(),
      share_pop_start_in_flood: sharePopStart,
      share_pop_end_in_flood: sharePopEnd,
      // Above 1: the flood zone's share of the city's people went up.
      pop_exposure_ratio: ee.Algorithms.If(orZero(sharePopStart).gt(0),
        orZero(sharePopEnd).divide(sharePopStart), null),
      lon: lon,
      lat: lat
    });
  });

// The global run exports every city with 300k+ people, and passes_filter marks the ones that
// also grew at least CFG.minGrowth×. One export then serves the main table (passes_filter = 1),
// the growth-filter checks (≥1.5×, all 300k+) and the dashboard's "all cities" view.
// Test mode keeps all test cities, to inspect them.
if (!CFG.testMode) {
  cities = cities.filter(ee.Filter.gte('pop2020', CFG.minPop2020));
}

// Country and world region (LSIB), province or state (GAUL), at the centre point.
function addAdmin(fc, table, key, props) {
  return ee.Join.saveFirst(key)
    .apply(fc, table, ee.Filter.intersects({leftField: '.geo', rightField: '.geo', maxError: 100}))
    .map(function (f) {
      var adm = ee.Feature(f.get(key));
      var out = {};
      Object.keys(props).forEach(function (k) { out[k] = adm.get(props[k]); });
      return f.set(out).set(key, null);
    });
}
cities = addAdmin(cities, ee.FeatureCollection('USDOS/LSIB_SIMPLE/2017'), 'lsib',
  {country: 'country_na', world_region: 'wld_rgn'});
cities = addAdmin(cities, ee.FeatureCollection('FAO/GAUL/2025/level1'), 'gaul',
  {region: 'GAUL1_NAME'});

// ---------- Global summary (one row) ----------
// Global E from summed areas, not averaged city ratios, so big cities count in proportion.
// Only cities that pass the filter count. analysis/build.py recomputes this with the interval.
var main = cities.filter(ee.Filter.eq('passes_filter', 1));
var totNew = ee.Number(main.aggregate_sum('new_built_km2'));
var totNewF = ee.Number(main.aggregate_sum('new_built_in_flood_km2'));
var tot90 = ee.Number(main.aggregate_sum('built1990_km2'));
var tot90F = ee.Number(main.aggregate_sum('built1990_in_flood_km2'));
var totLand = ee.Number(main.aggregate_sum('land_km2'));
var totLandF = ee.Number(main.aggregate_sum('land_in_flood_km2'));
var totPopS = ee.Number(main.aggregate_sum('pop_start'));
var totPopE = ee.Number(main.aggregate_sum('pop_end'));
var totPopSF = ee.Number(main.aggregate_sum('pop_start_in_flood'));
var totPopEF = ee.Number(main.aggregate_sum('pop_end_in_flood'));

var summary = ee.FeatureCollection([ee.Feature(null, {
  variant: CFG.variant,
  year_start: CFG.yearStart,
  year_end: CFG.yearEnd,
  return_period: CFG.returnPeriod,
  flood_version: CFG.floodVersion,
  outline: CFG.outline,
  perm_water: CFG.permWater,
  min_depth_m: CFG.minDepth,
  min_growth: CFG.minGrowth,
  n_cities: main.size(),
  n_cities_300k: cities.size(),
  new_built_km2: totNew,
  new_built_in_flood_km2: totNewF,
  share_new_in_flood: totNewF.divide(totNew),
  share_1990_in_flood: tot90F.divide(tot90),
  share_land_in_flood: totLandF.divide(totLand),
  exposure_ratio: totNewF.divide(totNew).divide(tot90F.divide(tot90)),
  selection_ratio: totNewF.divide(totNew).divide(totLandF.divide(totLand)),
  cities_exposure_gt_1: main.filter(ee.Filter.gt('exposure_ratio', 1)).size(),
  pop_start: totPopS,
  pop_end: totPopE,
  pop_start_in_flood: totPopSF,
  pop_end_in_flood: totPopEF,
  pop_exposure_ratio: totPopEF.divide(totPopE).divide(totPopSF.divide(totPopS))
})]);

// ---------- Outputs ----------
var COLS = ['city_id', 'name', 'country', 'world_region', 'region', 'lat', 'lon', 'pop2020',
  'built1990_km2', 'built2020_km2', 'growth_ratio', 'new_built_km2', 'new_built_in_flood_km2',
  'built1990_in_flood_km2', 'land_km2', 'land_in_flood_km2', 'water_km2', 'total_km2',
  'share_new_in_flood', 'share_1990_in_flood', 'share_land_in_flood',
  'exposure_ratio', 'selection_ratio', 'passes_filter',
  'pop_start', 'pop_end', 'pop_start_in_flood', 'pop_end_in_flood',
  'share_pop_start_in_flood', 'share_pop_end_in_flood', 'pop_exposure_ratio'];

// Map layers for a visual check (rendered on demand as tiles, nothing stored).
Map.setOptions('SATELLITE');
Map.addLayer(water.gt(0.5).selfMask(), {palette: ['0b2a5b']}, 'Permanent water (not counted as land)', false);
Map.addLayer(flood.selfMask(), {palette: ['1f78b4']}, 'Flood zone RP' + CFG.returnPeriod, true, 0.5);
Map.addLayer(newBuilt.selfMask(), {min: 0, max: 5000, palette: ['fee08b', 'd73027']},
  'New built-up ' + CFG.yearStart + '→' + CFG.yearEnd);
Map.addLayer(newBuilt.multiply(flood).selfMask(), {min: 0, max: 5000, palette: ['ff00ff']},
  'New built-up inside flood zone');

if (CFG.testMode) {
  Map.addLayer(ee.Image().paint(centres, 0, 2), {palette: ['ffffff']}, 'City outlines');
  Map.centerObject(testPoints.first(), 9);
  print('TEST MODE: ' + CFG.testCities.length + ' cities. passes_filter = 1 means the city ' +
    'would be in the global table. Set CFG.testMode = false for the global run.');
  print(ui.Chart.feature.byFeature(cities.select(COLS), 'name').setChartType('Table'));
  print('Test summary (these cities only)', summary);
  // Buttons to jump between test cities.
  CFG.testCities.forEach(function (c) {
    print(ui.Button(c[0], function () { Map.setCenter(c[1], c[2], 10); }));
  });
} else {
  Map.setCenter(90.4, 23.8, 9);  // Dhaka, a good test case
  var tag = '_' + CFG.variant;
  Export.table.toDrive({
    collection: cities.sort('new_built_in_flood_km2', false),
    description: 'floodplain_cities' + tag,
    folder: CFG.driveFolder,
    fileFormat: 'CSV',
    selectors: COLS
  });
  Export.table.toDrive({
    collection: summary,
    description: 'floodplain_summary' + tag,
    folder: CFG.driveFolder,
    fileFormat: 'CSV'
  });
  print('Two exports are ready in the Tasks tab. Click Run on each.');
}
