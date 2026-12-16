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
 *   - Urban centres:  GHS-SMOD 2020, class 30 "urban centre". GHS-UCDB uses the same definition.
 *                     To use your own UCDB polygons instead, set CFG.ucdbAsset.
 *   - Built-up:       GHS-BUILT-S R2023A, 1990 and 2020 (m² built per 100 m cell)
 *   - Population:     GHS-POP R2023A, 2020
 *   - Flood hazard:   JRC CEMS GloFAS river flood hazard, chosen return period (default RP100)
 */

var CFG = {
  minPop2020: 300000,   // city population in 2020
  minGrowth: 2,         // built-up 2020 / built-up 1990
  returnPeriod: 100,    // GloFAS return period: 10, 20, 50, 100, 200 or 500
  ucdbAsset: null,      // e.g. 'projects/your-project/assets/GHS_UCDB'; null = derive from SMOD
  driveFolder: 'floodplain',
  tileScale: 4          // raise to 8 or 16 if the export runs out of memory
};

// ---------- Rasters ----------
var GHSL = 'JRC/GHSL/P2023A/';
var b1990 = ee.Image(GHSL + 'GHS_BUILT_S/1990').select('built_surface');
var b2020 = ee.Image(GHSL + 'GHS_BUILT_S/2020').select('built_surface');
var pop2020 = ee.Image(GHSL + 'GHS_POP/2020').select('population_count');
var ghslProj = b2020.projection();  // Mollweide, 100 m

var flood = ee.ImageCollection('JRC/CEMS_GLOFAS/FloodHazard/v1')
  .filter(ee.Filter.eq('return_period', CFG.returnPeriod))
  .select('depth')
  .mosaic()
  .gt(0)
  .unmask(0)
  .rename('flood');

// Gross new built-up: only cells that gained built surface.
var newBuilt = b2020.subtract(b1990).max(0);
var cellArea = ee.Image.pixelArea();

// Everything summed per city in one pass. Built-up and area are in m².
var stack = ee.Image.cat([
  b1990.rename('built1990'),
  b2020.rename('built2020'),
  newBuilt.rename('newBuilt'),
  newBuilt.multiply(flood).rename('newBuiltFlood'),
  b1990.multiply(flood).rename('built1990Flood'),
  cellArea.rename('area'),
  cellArea.multiply(flood).rename('areaFlood'),
  pop2020.rename('pop2020')
]);

// ---------- Urban centre polygons ----------
var world = ee.Geometry.BBox(-180, -60, 180, 78);

function centresFromSMOD() {
  var smod = ee.Image(GHSL + 'GHS_SMOD_V2-0/2020').select('smod_code');
  return smod.eq(30).selfMask().reduceToVectors({
    geometry: world,
    crs: smod.projection(),
    scale: 1000,
    geometryType: 'polygon',
    eightConnected: false,
    labelProperty: 'uc',
    maxPixels: 1e10
  });
}

var centres = CFG.ucdbAsset ? ee.FeatureCollection(CFG.ucdbAsset) : centresFromSMOD();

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

var cities = stats
  .filter(ee.Filter.gte('pop2020', CFG.minPop2020))
  .filter(ee.Filter.gt('built1990', 0))
  .map(function (f) {
    var b90 = f.getNumber('built1990');
    var b20 = f.getNumber('built2020');
    var nb = f.getNumber('newBuilt');
    var nbF = f.getNumber('newBuiltFlood');
    var b90F = f.getNumber('built1990Flood');
    var shareNew = ratio(nbF, nb);          // share of new growth in the flood zone
    var share1990 = ratio(b90F, b90);       // share of the 1990 city in the flood zone
    var c = f.geometry().centroid(100);
    return ee.Feature(c, {
      pop2020: f.getNumber('pop2020').round(),
      built1990_km2: b90.divide(KM2),
      built2020_km2: b20.divide(KM2),
      growth_ratio: b20.divide(b90),
      new_built_km2: nb.divide(KM2),
      new_built_in_flood_km2: nbF.divide(KM2),
      share_new_in_flood: shareNew,
      share_1990_in_flood: share1990,
      share_land_in_flood: ratio(f.getNumber('areaFlood'), f.getNumber('area')),
      // > 1 means new building is drawn to flood-prone land more than random placement would give
      selection_ratio: ee.Algorithms.If(
        ee.Number(f.getNumber('areaFlood')).gt(0),
        ee.Number(ee.Algorithms.If(shareNew, shareNew, 0))
          .divide(f.getNumber('areaFlood').divide(f.getNumber('area'))), null),
      // > 1 means the city grew into the flood zone faster than its old footprint sat in it
      exposure_ratio: ee.Algorithms.If(
        ee.Number(ee.Algorithms.If(share1990, share1990, 0)).gt(0),
        ee.Number(shareNew).divide(share1990), null),
      lon: c.coordinates().get(0),
      lat: c.coordinates().get(1)
    });
  })
  .filter(ee.Filter.gte('growth_ratio', CFG.minGrowth));

// Country and region names for each centre.
var gaul = ee.FeatureCollection('FAO/GAUL/2015/level1');
cities = ee.Join.saveFirst('adm')
  .apply(cities, gaul, ee.Filter.intersects({leftField: '.geo', rightField: '.geo', maxError: 100}))
  .map(function (f) {
    var adm = ee.Feature(f.get('adm'));
    return f.set({country: adm.get('ADM0_NAME'), region: adm.get('ADM1_NAME')});
  });

// ---------- Global summary (one row) ----------
var totNew = cities.aggregate_sum('new_built_km2');
var totNewF = cities.aggregate_sum('new_built_in_flood_km2');
var tot90 = cities.aggregate_sum('built1990_km2');
var tot90F = cities.map(function (f) {
  return f.set('b90f', f.getNumber('built1990_km2').multiply(ee.Number(ee.Algorithms.If(
    f.get('share_1990_in_flood'), f.get('share_1990_in_flood'), 0))));
}).aggregate_sum('b90f');

var summary = ee.FeatureCollection([ee.Feature(null, {
  return_period: CFG.returnPeriod,
  n_cities: cities.size(),
  new_built_km2: totNew,
  new_built_in_flood_km2: totNewF,
  share_new_in_flood: ee.Number(totNewF).divide(totNew),
  share_1990_in_flood: ee.Number(tot90F).divide(tot90),
  exposure_ratio: ee.Number(totNewF).divide(totNew).divide(ee.Number(tot90F).divide(tot90)),
  cities_exposure_gt_1: cities.filter(ee.Filter.gt('exposure_ratio', 1)).size()
})]);

// ---------- Outputs ----------
var COLS = ['country', 'region', 'lat', 'lon', 'pop2020', 'built1990_km2', 'built2020_km2',
  'growth_ratio', 'new_built_km2', 'new_built_in_flood_km2', 'share_new_in_flood',
  'share_1990_in_flood', 'share_land_in_flood', 'exposure_ratio', 'selection_ratio'];

Export.table.toDrive({
  collection: cities.sort('new_built_in_flood_km2', false),
  description: 'floodplain_cities_RP' + CFG.returnPeriod,
  folder: CFG.driveFolder,
  fileFormat: 'CSV',
  selectors: COLS
});

Export.table.toDrive({
  collection: summary,
  description: 'floodplain_summary_RP' + CFG.returnPeriod,
  folder: CFG.driveFolder,
  fileFormat: 'CSV'
});

// Map layers for a visual check (rendered on demand as tiles, nothing stored).
Map.setOptions('SATELLITE');
Map.setCenter(90.4, 23.8, 9);  // Dhaka, a good test case
Map.addLayer(flood.selfMask(), {palette: ['1f78b4']}, 'Flood zone RP' + CFG.returnPeriod, true, 0.5);
Map.addLayer(newBuilt.selfMask(), {min: 0, max: 5000, palette: ['fee08b', 'd73027']}, 'New built-up 1990→2020');
Map.addLayer(newBuilt.multiply(flood).selfMask(), {min: 0, max: 5000, palette: ['ff00ff']}, 'New built-up inside flood zone');

print('Two exports are ready in the Tasks tab. Click Run on each.');
