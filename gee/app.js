/**
 * Building into the Floodplain: Earth Engine App (plan deliverable 3)
 *
 * Interactive map of the real 100 m layers: the 100-year river flood zone and built-up area
 * year by year (1975–2025), with every city from the study. Click a city, or search, to see its
 * numbers and its 1975–2025 curve.
 *
 * Publish: paste into the Code Editor, Run to preview, then Apps → New App.
 * Needs the asset written by gee/upload_cities.py (city names, metrics, time series).
 * Deep links: <app url>#lat=23.8;lon=90.4;zoom=11  (used by the dashboard's city panel)
 */

var ASSET = 'projects/ee-qandeelf2003/assets/floodplain_cities';
var EPOCHS = [1975, 1980, 1985, 1990, 1995, 2000, 2005, 2010, 2015, 2020, 2025];
var GHSL = 'JRC/GHSL/P2023A/';
var C = {flood: '2b83ba', inside: 'd7191c', outside: 'f4a261', text: '333333', muted: '666666',
         eNeg: '2370cd', eMid: 'bdbdbd', ePos: 'ec4647', eHigh: 'a8201f'};

// ---------------------------------------------------------------- data
var cities = ee.FeatureCollection(ASSET).map(function (f) {
  return f.set('name_lc', ee.String(f.get('name')).toLowerCase());
});
// Display layers. The data are 100 m cells; drawn as-is they show as big squares when zoomed in.
// Both are read with bilinear resampling and thresholded, so edges follow smooth contours.
// Unmasked first, so "not flood" (the orange built-up outside) works everywhere.
var flood = ee.ImageCollection('JRC/CEMS_GLOFAS/FloodHazard/v2_1').select('RP100_depth')
  .map(function (i) { return i.gt(0).unmask(0).resample('bilinear'); }).max().gt(0.5);

function paint(b, alpha) {
  var outside = b.and(flood.not()).selfMask().visualize({palette: [C.outside]});
  var inside = b.and(flood).selfMask().visualize({palette: [C.inside]});
  return ee.ImageCollection([outside.updateMask(b.and(flood.not()).multiply(alpha)),
                             inside.updateMask(b.and(flood).multiply(alpha))]).mosaic();
}
function builtLayer(year) {
  var frac = ee.Image(GHSL + 'GHS_BUILT_S/' + year).select('built_surface').divide(10000).resample('bilinear');
  var alpha = frac.clamp(0.15, 0.6).unitScale(0.15, 0.6).multiply(0.5).add(0.45);   // denser = more solid
  return paint(frac.gt(0.15), alpha);                    // ≥15% of the ground built, as in the analysis
}
// Street-level detail: ESA WorldCover 10 m, built-up class, 2021 only.
var detail10m = paint(ee.ImageCollection('ESA/WorldCover/v200').first().eq(50), ee.Image(0.9));

function cityStyle(fc) {
  return fc.map(function (f) {
    // Grey when E is undefined or its 1990 base is under 1 km² (too small for E to mean much).
    var base = ee.Number(ee.Algorithms.If(f.get('built1990_in_flood_km2'), f.get('built1990_in_flood_km2'), 0));
    var e = ee.Number(ee.Algorithms.If(base.gte(1), ee.Algorithms.If(f.get('exposure_ratio'), f.get('exposure_ratio'), -1), -1));
    var col = ee.Algorithms.If(e.lt(0), C.eMid,
      ee.Algorithms.If(e.lt(0.95), C.eNeg, ee.Algorithms.If(e.lt(1.05), C.eMid,
      ee.Algorithms.If(e.lt(2), C.ePos, C.eHigh))));
    var size = ee.Number(f.get('new_built_in_flood_km2')).add(1).log().multiply(2).add(4).min(14).round();
    return f.set('style', {color: 'ffffff', fillColor: col, pointSize: size, width: 1});
  }).style({styleProperty: 'style'});
}

// ---------------------------------------------------------------- map
var map = ui.Map();
map.setOptions('SATELLITE');
map.style().set('cursor', 'crosshair');
map.setControlVisibility({layerList: true, zoomControl: true, mapTypeControl: false, fullscreenControl: false});
var floodLayer = ui.Map.Layer(flood.selfMask(), {palette: [C.flood]}, 'Flood zone (100-year, GloFAS v2.1)', true, 0.45);
var builtLyr = ui.Map.Layer(builtLayer(2020), {}, 'Built-up 2020', true);
var fastOnly = true;
var detailLayer = ui.Map.Layer(detail10m, {}, 'Built-up 2021, 10 m detail (ESA WorldCover)', false);
var cityLayer = ui.Map.Layer(cityStyle(cities.filter(ee.Filter.eq('fast', 1))), {}, 'Cities (colour = E)', true);
var selLayer = ui.Map.Layer(ee.Image(), {}, 'Selected city', true);
map.layers().reset([floodLayer, builtLyr, detailLayer, cityLayer, selLayer]);

// ---------------------------------------------------------------- side panel
var H = function (t, size, bold) {
  return ui.Label(t, {fontSize: size || '13px', fontWeight: bold ? 'bold' : 'normal', margin: '4px 8px', color: C.text});
};
var panel = ui.Panel({style: {width: '380px', padding: '8px'}});
panel.add(H('Building into the Floodplain', '22px', true));
panel.add(ui.Label('For cities that at least doubled their built-up area since 1990, how much of the new ' +
  'growth landed in the mapped 100-year river flood zone?', {fontSize: '13px', margin: '0 8px 8px', color: C.muted}));
var headline = H('Loading results…', '14px', true);
panel.add(headline);
panel.add(ui.Label('Lower bound: river floods only. Coastal and rain floods are not counted.',
  {fontSize: '11px', color: C.muted, margin: '0 8px 8px'}));

// Year slider and play
var yearLabel = ui.Label('2020', {fontSize: '26px', fontWeight: 'bold', margin: '0 8px'});
var slider = ui.Slider({min: 1975, max: 2025, step: 5, value: 2020, style: {stretch: 'horizontal'}});
var timer = null;
function setYear(y) {
  yearLabel.setValue(y + (y === 2025 ? ' (projected)' : ''));
  builtLyr.setEeObject(builtLayer(y));
  builtLyr.setName('Built-up ' + y);
}
slider.onSlide(function (y) { setYear(y); });
var playBtn = ui.Button({label: '▶ Play 1975 → 2025', style: {stretch: 'horizontal'}});
function stop() { if (timer !== null) { ui.util.clear(timer); timer = null; } playBtn.setLabel('▶ Play 1975 → 2025'); }
function step() {
  var y = slider.getValue();
  if (y >= 2025) { stop(); return; }
  slider.setValue(y + 5);                                 // fires onSlide → setYear
  timer = ui.util.setTimeout(step, 1500);
}
playBtn.onClick(function () {
  if (timer !== null) { stop(); return; }
  playBtn.setLabel('❚❚ Pause');
  if (slider.getValue() >= 2025) slider.setValue(1975);
  timer = ui.util.setTimeout(step, 1200);
});
panel.add(H('Watch the cities grow', '14px', true));
panel.add(ui.Panel([yearLabel], ui.Panel.Layout.flow('horizontal')));
panel.add(slider);
panel.add(playBtn);

// Legend
function swatch(col, text) {
  return ui.Panel([ui.Label('', {backgroundColor: '#' + col, padding: '7px', margin: '2px 6px 2px 8px'}),
                   ui.Label(text, {fontSize: '12px', margin: '2px 0'})], ui.Panel.Layout.flow('horizontal'));
}
panel.add(swatch(C.flood, 'Flood zone (100-year river flood)'));
panel.add(swatch(C.inside, 'Built-up inside the flood zone'));
panel.add(swatch(C.outside, 'Built-up outside the flood zone'));
panel.add(ui.Label('City dots: red = new growth more flood-exposed than the 1990 city (E > 1), ' +
  'blue = less, grey ≈ equal or not reliable (under 1 km² in the flood zone in 1990). Bigger = more km² built in the flood zone.', {fontSize: '11px', color: C.muted, margin: '4px 8px'}));

var fastBox = ui.Checkbox({label: 'Fast-growing cities only (built-up ≥ 2×)', value: true, style: {fontSize: '12px'}});
fastBox.onChange(function (on) {
  fastOnly = on;
  cityLayer.setEeObject(cityStyle(on ? cities.filter(ee.Filter.eq('fast', 1)) : cities));
});
panel.add(fastBox);
var detailBox = ui.Checkbox({label: 'Street-level detail (10 m, 2021 only)', value: false, style: {fontSize: '12px'}});
detailBox.onChange(function (on) {
  detailLayer.setShown(on); builtLyr.setShown(!on);
  if (on) { stop(); if (map.getZoom() < 12) map.setZoom(12); }
});
panel.add(detailBox);
panel.add(ui.Label('The study data are 100 m squares, so edges are smoothed for display. The 10 m layer is ' +
  'a sharper 2021 map from another source, for looking at streets; numbers come from the 100 m data.',
  {fontSize: '11px', color: C.muted, margin: '0 8px 6px'}));

// Search
var search = ui.Textbox({placeholder: 'Find a city, e.g. Dhaka', style: {stretch: 'horizontal'}});
search.onChange(function (t) {
  var q = String(t).trim().toLowerCase();
  if (!q) return;
  var hits = cities.filter(ee.Filter.stringStartsWith('name_lc', q)).sort('pop2020', false);
  hits.size().evaluate(function (n) {
    if (!n) { info.clear(); info.add(H('No city found for “' + t + '”.')); return; }
    showCity(ee.Feature(hits.first()), true);
  });
});
panel.add(H('Find a city', '14px', true));
panel.add(search);

// City details
var info = ui.Panel();
panel.add(info);

// Top 10 list
var top = ui.Panel();
panel.add(H('Most new building in the flood zone', '14px', true));
panel.add(top);

// ---------------------------------------------------------------- city details
var fmt = function (x, d) { return x === null || x === undefined ? 'n/a' : Number(x).toFixed(d === undefined ? 1 : d); };
var pct = function (x) { return x === null || x === undefined ? 'n/a' : Math.round(x * 100) + '%'; };

function showCity(feature, zoom) {
  info.clear();
  info.add(H('Loading…'));
  feature.evaluate(function (f) {
    if (!f) return;
    var p = f.properties, g = f.geometry.coordinates;
    info.clear();
    info.add(H(p.name, '18px', true));
    info.add(ui.Label([p.region, p.country].filter(function (x) { return x; }).join(', ') +
      (p.fast ? ' · rank ' + p.rank + ' of fast-growing cities' : ' · grew ' + fmt(p.growth_ratio, 2) + '×, below the 2× filter'),
      {fontSize: '12px', color: C.muted, margin: '0 8px 6px'}));
    var e = p.exposure_ratio, s = p.selection_ratio;
    var verdict = e === null || e === undefined ? 'No 1990 buildings sat in the flood zone, so E is not defined.' :
      (p.built1990_in_flood_km2 || 0) < 1 ? 'Under 1 km² of the 1990 city sat in the flood zone, too little for E (' + fmt(e, 2) +
        ') to mean much. Compare the shares below instead.' :
      e > 1.05 ? 'New growth is ' + fmt(e, 2) + '× as flood-exposed as the 1990 city: it is building INTO the flood zone.' :
      e < 0.95 ? 'New growth is less flood-exposed than the 1990 city (E ' + fmt(e, 2) + '): building away from it.' :
      'New growth is about as flood-exposed as the 1990 city.';
    info.add(ui.Label(verdict, {fontSize: '13px', margin: '4px 8px', fontWeight: 'bold'}));
    var rows = [
      ['New built-up in flood zone, 1990–2020', fmt(p.new_built_in_flood_km2) + ' km²'],
      ['Share in flood zone: 1990 city', pct(p.share_1990_in_flood)],
      ['Share in flood zone: new growth', pct(p.share_new_in_flood)],
      ['Share in flood zone: all city land', pct(p.share_land_in_flood)],
      ['Exposure ratio E · selection ratio S', fmt(e, 2) + ' · ' + fmt(s, 2)],
      ['Population 2020', Math.round(p.pop2020 / 1000).toLocaleString() + ' k'],
      ['Built-up 1990 → 2020', fmt(p.built1990_km2, 0) + ' → ' + fmt(p.built2020_km2, 0) + ' km²']
    ];
    rows.forEach(function (r) {
      info.add(ui.Panel([ui.Label(r[0], {fontSize: '12px', color: C.muted, margin: '1px 8px', stretch: 'horizontal'}),
                         ui.Label(r[1], {fontSize: '12px', margin: '1px 8px'})], ui.Panel.Layout.flow('horizontal')));
    });
    var fl = EPOCHS.map(function (y) { return p['flood' + y]; });
    var bl = EPOCHS.map(function (y) { return p['built' + y]; });
    var chart = ui.Chart.array.values({array: ee.Array([fl, bl]).transpose(), axis: 0, xLabels: EPOCHS})
      .setSeriesNames(['Inside flood zone', 'All built-up'])
      .setChartType('LineChart')
      .setOptions({title: 'Built-up, km² (2025 projected)', legend: {position: 'bottom'}, height: 220,
                   colors: ['#' + C.inside, '#999999'], hAxis: {format: '####'}, vAxis: {minValue: 0},
                   lineWidth: 2, pointSize: 3});
    info.add(chart);
    selLayer.setEeObject(ee.FeatureCollection([ee.Feature(ee.Geometry.Point(g))]).style(
      {color: 'ffff00', pointSize: 12, width: 3, fillColor: '00000000'}));
    if (zoom) map.setCenter(g[0], g[1], 10);
  });
}

map.onClick(function (pt) {
  var p = ee.Geometry.Point([pt.lon, pt.lat]);
  var pool = fastOnly ? cities.filter(ee.Filter.eq('fast', 1)) : cities;
  var near = pool.filterBounds(p.buffer(40000)).map(function (f) {
    return f.set('d', f.geometry().distance(p, 100));
  }).sort('d');
  near.size().evaluate(function (n) {
    if (!n) { info.clear(); info.add(H('No study city within 40 km of that point. Click nearer a dot.')); return; }
    showCity(ee.Feature(near.first()), false);
  });
});

// ---------------------------------------------------------------- headline and top 10
var fast = cities.filter(ee.Filter.eq('fast', 1));
ee.Dictionary({
  n: fast.size(),
  withE: fast.filter(ee.Filter.notNull(['exposure_ratio'])).size(),
  gt1: fast.filter(ee.Filter.gt('exposure_ratio', 1)).size(),
  km2: fast.aggregate_sum('new_built_in_flood_km2'),
  top: fast.sort('new_built_in_flood_km2', false).limit(10).toList(10).map(function (f) {
    f = ee.Feature(f);
    return [f.get('name'), f.get('country'), f.get('new_built_in_flood_km2'), f.get('city_id')];
  })
}).evaluate(function (d) {
  headline.setValue(d.gt1 + ' of ' + d.withE + ' fast-growing cities built into the 100-year flood zone faster ' +
    'than their old footprint, adding ' + Math.round(d.km2).toLocaleString() + ' km² of exposed buildings since 1990.');
  d.top.forEach(function (t, i) {
    var b = ui.Button({label: (i + 1) + '. ' + t[0] + ', ' + t[1] + ' · ' + Math.round(t[2]) + ' km²',
                       style: {stretch: 'horizontal', margin: '1px 8px', fontSize: '12px'}});
    b.onClick(function () { showCity(ee.Feature(cities.filter(ee.Filter.eq('city_id', t[3])).first()), true); });
    top.add(b);
  });
});

panel.add(ui.Label('Data: GHSL R2023A (JRC), GloFAS v2.1 flood hazard (JRC), JRC Global Surface Water, ' +
  'city names GeoNames (CC BY 4.0). Open code: Building into the Floodplain.', {fontSize: '10px', color: C.muted, margin: '10px 8px'}));

// ---------------------------------------------------------------- layout and deep links
ui.root.clear();
ui.root.add(ui.SplitPanel(panel, map));
var lat = Number(ui.url.get('lat', 20)), lon = Number(ui.url.get('lon', 80)), zoom = Number(ui.url.get('zoom', 4));
map.setCenter(lon, lat, zoom);
setYear(2020);
if (ui.url.get('lat', null) !== null) showCityNear(lon, lat);   // deep link from the dashboard
function showCityNear(lo, la) {
  var p = ee.Geometry.Point([lo, la]);
  var near = cities.filterBounds(p.buffer(40000)).map(function (f) {
    return f.set('d', f.geometry().distance(p, 100));
  }).sort('d');
  near.size().evaluate(function (n) { if (n) showCity(ee.Feature(near.first()), false); });
}
