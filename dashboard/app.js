/* Building into the Floodplain: dashboard. Data comes from data/data.js (analysis/build.py). */
(function () {
  'use strict';

  // Set this to the published Earth Engine App URL (deliverable 3) to link each city to it.
  var EE_APP_URL = '';

  var D = window.FLOOD_DATA;
  if (!D) {
    document.body.insertAdjacentHTML('afterbegin',
      '<p class="banner">No data found. Run <code>python analysis/build.py</code> (or <code>--sample</code>) first.</p>');
    return;
  }

  var css = getComputedStyle(document.body);
  var v = function (n) { return css.getPropertyValue(n).trim(); };
  var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

  var cities = D.cities;
  var byId = {};
  cities.forEach(function (c) { byId[c.city_id] = c; });
  var state = { region: '', country: '', fastOnly: true, selected: null, sortKey: 'rank', sortDir: 1, shown: 25 };
  var MIN_G = D.meta.min_growth || 2;
  var nFast = cities.filter(function (c) { return c.fast; }).length;
  // Rank within the current view: the main (≥2×) table, or all 300k+ cities.
  var rankOf = function (c) { return state.fastOnly ? c.rank : c.rank_all; };

  // ---------------------------------------------------------------- formatting
  var f0 = d3.format(',.0f'), f1 = d3.format(',.1f'), f2 = d3.format('.2f'), pct = d3.format('.0%');
  var fmtE = function (x) { return x == null ? 'n/a' : f2(x) + '×'; };
  var fmtPop = function (x) { return x >= 1e6 ? f1(x / 1e6) + ' M' : f0(x / 1e3) + ' k'; };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]; }); };

  // ---------------------------------------------------------------- colour by E (binned, diverging)
  // label: the E range (for researchers); plain: the same bin in everyday words.
  var BINS = [
    { max: 0.5, c: '--neg-3', label: '< 0.5', plain: 'Moving well away' },
    { max: 0.8, c: '--neg-2', label: '0.5–0.8', plain: 'Moving away' },
    { max: 0.95, c: '--neg-1', label: '0.8–0.95', plain: 'Slightly away' },
    { max: 1.05, c: '--mid', label: '≈ 1', plain: 'No change' },
    { max: 1.25, c: '--pos-1', label: '1.05–1.25', plain: 'Slightly into' },
    { max: 2, c: '--pos-2', label: '1.25–2', plain: 'Moving into' },
    { max: Infinity, c: '--pos-3', label: '≥ 2', plain: 'Moving well into' }
  ];
  function colorE(e) {
    if (e == null) return v('--none');
    for (var i = 0; i < BINS.length; i++) if (e < BINS[i].max) return v(BINS[i].c);
    return v('--pos-3');
  }

  // City colour: E bins, but grey when the 1990 flood-zone base is too small for E to mean much.
  var MIN_BASE = D.meta.min_base_km2 || 1;
  // Purple when almost all of the 1990 city was already in the flood zone: E cannot rise much above 1.
  var CAPPED = D.meta.capped_share || 0.9;
  function colorCity(c) {
    if (c.e_capped) return v('--sat');
    return c.e_reliable === false ? v('--none') : colorE(c.exposure_ratio);
  }

  // Everyday wording for a city's trend, used by the card, tooltip and table.
  function trend(c) {
    var e = c.exposure_ratio;
    if (e == null) return { text: 'Not enough data', tone: 'none' };
    if (c.e_capped) return { text: 'Almost all of it is in the flood zone already', tone: 'sat' };
    if (c.e_reliable === false) return { text: 'Too little to tell', tone: 'none' };
    if (e >= 1.25) return { text: 'Building more and more in the flood zone', tone: 'bad' };
    if (e > 1.05) return { text: 'Building slightly more in the flood zone', tone: 'warn' };
    if (e >= 0.95) return { text: 'About the same as before', tone: 'mid' };
    return { text: 'Moving away from the flood zone', tone: 'good' };
  }
  // A football pitch (105 × 68 m) is about 0.00714 km², so 1 km² ≈ 140 pitches.
  function pitches(km2) {
    var n = km2 / 0.00714;
    return n >= 1e6 ? f1(n / 1e6) + ' million' : n >= 1e4 ? f0(Math.round(n / 1e3)) + ',000' : f0(Math.round(n / 10) * 10);
  }
  var hasPeople = cities.some(function (c) { return c.pop_end_in_flood != null; });

  function visible() {
    return cities.filter(function (c) {
      return (!state.region || c.world_region === state.region) && (!state.country || c.country === state.country) &&
        (!state.fastOnly || c.fast);
    });
  }

  // ---------------------------------------------------------------- header, tiles, checks
  if (D.meta.sample) document.getElementById('sample-banner').hidden = false;
  var S = D.summary;
  var relShare = S.cities_reliable ? S.cities_reliable_gt_1 / S.cities_reliable : null;
  document.getElementById('headline').innerHTML =
    (relShare != null ? 'Of the fast-growing cities that already had buildings in a river flood zone in 1990, <em>' + Math.round(relShare * 10) +
      ' in 10</em> now put a bigger share of their new homes, shops and factories there. ' : '') +
    'Since 1990 these cities added <em>' + f0(S.new_built_in_flood_km2) + ' km²</em> of buildings there, about ' +
    pitches(S.new_built_in_flood_km2) + ' football pitches.';

  var tiles = [
    { v: f0(S.n_cities), l: 'fast-growing cities studied', n: 'Each has 300,000+ people and at least doubled in size since 1990' },
    { v: f0(S.new_built_in_flood_km2) + ' km²', l: 'of new building on flood-prone land',
      n: 'About ' + pitches(S.new_built_in_flood_km2) + ' football pitches · ' + pct(S.share_new_in_flood) + ' of all new building' },
    { v: (S.exposure_ratio >= 1 ? '+' : '−') + pct(Math.abs(S.exposure_ratio - 1)), l: 'bigger share of new building in the flood zone',
      n: pct(S.share_new_in_flood) + ' of new building vs ' + pct(S.share_1990_in_flood) + ' of the 1990 city' + (S.robust ? '. This holds in every check we ran.' : '.') },
    relShare != null ? { v: Math.round(relShare * 10) + ' in 10', l: 'cities are moving further into the flood zone',
      n: S.cities_reliable_gt_1 + ' of ' + S.cities_reliable + ' cities that had a real flood-zone footprint in 1990' } : null,
    hasPeople && S.pop_end_in_flood != null ? { v: fmtPop(S.pop_end_in_flood), l: 'people living on flood-prone land in 2020',
      n: 'Up from ' + fmtPop(S.pop_start_in_flood) + ' in 1990, in these cities' } : null
  ].filter(Boolean);
  document.getElementById('tiles').innerHTML = tiles.map(function (t) {
    return '<div class="tile"><div class="v">' + t.v + '</div><div class="l">' + t.l +
      '</div><div class="n">' + t.n + '</div></div>';
  }).join('');

  document.getElementById('checks').innerHTML = D.checks.map(function (c) {
    return '<li><span class="' + (c.pass ? 'ok">✓ Pass' : 'bad">✗ Fail') + '</span> · ' + esc(c.check) +
      ' <span class="sub">(' + esc(c.detail) + ')</span></li>';
  }).join('');
  document.getElementById('generated').textContent = 'Generated ' + D.meta.generated +
    (D.meta.sample ? ' from made-up sample numbers.' : '.');

  // ---------------------------------------------------------------- how sure are we?
  (function () {
    var el = document.getElementById('sure');
    var plus = function (e) { return (e >= 1 ? '+' : '−') + pct(Math.abs(e - 1)); };
    var range = function (lo, hi) { return plus(lo) + ' to ' + plus(hi); };
    var R = D.robustness || [], ci = S.e_ci || {};
    var noChina = R.find(function (r) { return r.variant === 'no_china'; });
    var others = R.filter(function (r) { return r.variant !== 'main' && r.variant !== 'no_china' && r.exposure_ratio != null; });
    var fast = cities.filter(function (c) { return c.fast; });
    var chinaKm = d3.sum(fast, function (c) { return c.country === 'China' ? c.new_built_in_flood_km2 : 0; });
    var nCapped = fast.filter(function (c) { return c.e_capped; }).length;
    var items = [
      { k: 'Best estimate', v: plus(S.exposure_ratio), n: 'New building is this much more likely to be in the flood zone than the 1990 city was. Likely range ' +
          range(S.e_ci_low, S.e_ci_high) + '.' },
      ci.country && ci.country.low != null ? { k: 'Counting each country once', v: range(ci.country.low, ci.country.high),
          n: 'Cities in one country share rivers and planning rules, so we also resampled whole countries (' + S.n_countries +
          '). The range gets wider but stays above zero.' } : null,
      noChina ? { k: 'Leaving China out', v: plus(noChina.exposure_ratio), n: 'China has ' + pct(chinaKm / S.new_built_in_flood_km2) +
          ' of the new building on flood-prone land. Without it (' + noChina.n_cities + ' cities): range ' + range(noChina.ci_low, noChina.ci_high) + '.' } : null,
      others.length ? { k: 'Other checks', v: others.filter(function (r) { return r.exposure_ratio > 1; }).length + ' of ' + others.length,
          n: 'Other flood maps, bigger and smaller floods, deeper water only, other years and looser filters. Each stays above zero.' } : null,
      nCapped ? { k: 'Already in the flood zone', v: nCapped + ' cities', n: 'At least ' + pct(CAPPED) + ' of the 1990 city was already flood-prone, so they cannot move much further in. Shown in purple.' } : null
    ].filter(Boolean);
    el.innerHTML = items.map(function (t) {
      return '<div class="it"><div class="k">' + t.k + '</div><div class="v">' + t.v + '</div><div class="n">' + t.n + '</div></div>';
    }).join('');
  })();

  // ---------------------------------------------------------------- filters
  var regionSel = document.getElementById('region-filter');
  D.regions.map(function (r) { return r.region; }).sort().forEach(function (r) {
    regionSel.insertAdjacentHTML('beforeend', '<option>' + esc(r) + '</option>');
  });
  regionSel.addEventListener('change', function () {
    state.region = regionSel.value; state.shown = 25; fillCountries(); renderAll(true);
  });
  // Country list follows the region and growth filters; each option shows its city count.
  var countrySel = document.getElementById('country-filter');
  function fillCountries() {
    var n = {};
    cities.forEach(function (c) {
      if ((!state.region || c.world_region === state.region) && (!state.fastOnly || c.fast) && c.country) n[c.country] = (n[c.country] || 0) + 1;
    });
    if (state.country && !n[state.country]) state.country = '';
    countrySel.innerHTML = '<option value="">All countries</option>' + Object.keys(n).sort().map(function (k) {
      return '<option value="' + esc(k) + '">' + esc(k) + ' (' + n[k] + ')</option>';
    }).join('');
    countrySel.value = state.country;
  }
  countrySel.addEventListener('change', function () {
    state.country = countrySel.value; state.shown = 25; renderAll(true);
  });
  var fastBox = document.getElementById('fast-only');
  function setFast(on) {
    state.fastOnly = on; fastBox.checked = on; state.shown = 25; fillCountries();
    if (state.sortKey === 'rank') state.sortDir = 1;
    renderAll(false);
  }
  fastBox.addEventListener('change', function () { setFast(fastBox.checked); });

  var label = function (c) { return c.name + ', ' + (c.country || ''); };
  var dl = document.getElementById('city-list');
  dl.innerHTML = cities.map(function (c) { return '<option value="' + esc(label(c)) + '">'; }).join('');
  var finderMsg = document.getElementById('finder-msg');
  function findCity(raw) {
    var q = raw.trim().toLowerCase();
    finderMsg.textContent = '';
    if (!q) return;
    var hit = cities.find(function (c) { return label(c).toLowerCase() === q; }) ||
      cities.find(function (c) { return c.name.toLowerCase().indexOf(q) === 0; }) ||
      cities.find(function (c) { return label(c).toLowerCase().indexOf(q) >= 0; });
    if (hit) {
      if ((state.region && hit.world_region !== state.region) || (state.country && hit.country !== state.country)) {
        state.region = ''; regionSel.value = ''; state.country = ''; fillCountries(); renderAll(false);
      }
      if (state.fastOnly && !hit.fast) setFast(false);   // a slower-growing city: show all cities
      select(hit.city_id, true);
      document.getElementById('map-h').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      finderMsg.textContent = 'We could not find "' + raw.trim() + '". This study covers cities with 300,000+ people; ' +
        'try the nearest big city or another spelling.';
    }
  }
  document.getElementById('finder').addEventListener('submit', function (e) {
    e.preventDefault(); findCity(document.getElementById('search').value);
  });
  document.getElementById('search').addEventListener('change', function (e) { findCity(e.target.value); });

  // ---------------------------------------------------------------- tooltip
  var tip = document.getElementById('tip');
  function showTip(evt, c) {
    tip.innerHTML = '<b>' + esc(c.name) + '</b>' + esc(c.country || '') +
      '<br>' + trend(c).text +
      '<br>New building on flood-prone land: ' + f1(c.new_built_in_flood_km2) + ' km²' +
      '<br>In the flood zone: ' + pct(c.share_1990_in_flood) + ' of the 1990 city, ' + pct(c.share_new_in_flood) + ' of new building';
    tip.hidden = false;
    var x = evt.clientX + 14, y = evt.clientY + 14;
    if (x + 270 > window.innerWidth) x = evt.clientX - 270;
    if (y + 120 > window.innerHeight) y = evt.clientY - 120;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function hideTip() { tip.hidden = true; }

  // ---------------------------------------------------------------- map
  var map = L.map('map', { worldCopyJump: true, minZoom: 2, zoomSnap: 0.5 }).setView([20, 20], 2);
  // Esri grey canvas: free, no key. Labels sit on a separate reference layer above the dots' pane.
  var canvas = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_' + (dark ? 'Dark' : 'Light') + '_Gray_';
  L.tileLayer(canvas + 'Base/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Basemap &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors', maxZoom: 16
  }).addTo(map);
  // Water and flood layers sit between the basemap and the city circles.
  map.createPane('water'); map.getPane('water').style.zIndex = 350; map.getPane('water').style.pointerEvents = 'none';
  // The same flood map the study uses: GloFAS 100-year river flood extent, live from the
  // Copernicus GloFAS map server (public WMS, no key). Darker blue = permanent lakes and rivers.
  var floodZone = L.tileLayer.wms('https://ows.globalfloods.eu/glofas-ows/ows.py', {
    layers: 'FloodHazard100y', format: 'image/png', transparent: true, version: '1.1.1',
    pane: 'water', opacity: 0.75, maxZoom: 16,
    attribution: 'Flood zone &copy; European Union, Copernicus Emergency Management Service (GloFAS)'
  }).addTo(map);
  // JRC Global Surface Water: how often each 30 m pixel was water, 1984–2021 (public tiles).
  var water = L.tileLayer('https://storage.googleapis.com/global-surface-water/tiles2021/occurrence/{z}/{x}/{y}.png', {
    pane: 'water', maxNativeZoom: 13, maxZoom: 16, opacity: 0.9,
    attribution: 'Surface water &copy; EC JRC / Google'
  });
  // Place names only once zoomed in: at world scale they are country names and crowd out the water.
  map.createPane('labels'); map.getPane('labels').style.zIndex = 650; map.getPane('labels').style.pointerEvents = 'none';
  var labels = L.tileLayer(canvas + 'Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'labels', minZoom: 5, maxZoom: 16 }).addTo(map);
  var sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Imagery &copy; Esri', maxZoom: 18
  });
  L.control.layers(null, {
    'Flood-prone land (100-year river flood)': floodZone,
    'Rivers and lakes (satellite, 1984–2021)': water,
    'Place names (when zoomed in)': labels,
    'Satellite imagery': sat
  }, { position: 'topright' }).addTo(map);

  var maxFlood = d3.max(cities, function (c) { return c.new_built_in_flood_km2; }) || 1;
  var rScale = d3.scaleSqrt().domain([0, maxFlood]).range([3, 24]);
  var layer = L.layerGroup().addTo(map);
  var markers = {};

  function drawMap(fit) {
    layer.clearLayers(); markers = {};
    var vis = visible().slice().sort(function (a, b) { return b.new_built_in_flood_km2 - a.new_built_in_flood_km2; });
    vis.forEach(function (c) {
      var m = L.circleMarker([c.lat, c.lon], {
        radius: rScale(c.new_built_in_flood_km2), color: v('--surface-1'), weight: 1,
        fillColor: colorCity(c), fillOpacity: (c.exposure_ratio == null || c.e_reliable === false) ? 0.4 : (c.fast ? 0.85 : 0.5),
        dashArray: c.fast ? null : '2 3'
      });
      m.on('mouseover', function (e) { showTip(e.originalEvent, c); });
      m.on('mousemove', function (e) { showTip(e.originalEvent, c); });
      m.on('mouseout', hideTip);
      m.on('click', function () { select(c.city_id, false); });
      m.addTo(layer); markers[c.city_id] = m;
    });
    if (fit && vis.length) {
      if (state.region || state.country) map.fitBounds(L.latLngBounds(vis.map(function (c) { return [c.lat, c.lon]; })).pad(0.15));
      else map.setView([20, 20], 2);
    }
    highlightMarker();
  }
  function highlightMarker() {
    Object.keys(markers).forEach(function (id) {
      var on = id === state.selected;
      markers[id].setStyle({ color: on ? v('--text-primary') : v('--surface-1'), weight: on ? 3 : 1 });
      if (on) markers[id].bringToFront();
    });
  }

  // Legend
  var legendSizes = [maxFlood / 10, maxFlood / 3, maxFlood].map(function (x) { return Math.max(1, Math.round(x / 10) * 10); });
  document.getElementById('map-legend').innerHTML =
    '<div class="ramp"><span>Colour, compared with the 1990 city:</span>' + BINS.map(function (b) {
      return '<span title="Flood-risk trend (E) ' + b.label + '"><span class="sw" style="background:' + v(b.c) + '"></span> ' + b.plain + '</span>';
    }).join('') + '<span><span class="sw" style="background:' + v('--none') + ';opacity:.5"></span> Too little to tell</span>' +
      '<span title="At least ' + pct(CAPPED) + ' of the 1990 city was in the flood zone"><span class="sw" style="background:' + v('--sat') +
      '"></span> Almost all in the flood zone already</span></div>' +
    '<div class="ramp"><span>Circle size, new building on flood-prone land (km²):</span>' + legendSizes.map(function (s) {
      var d = 2 * rScale(s); return '<span><span class="dot" style="width:' + d + 'px;height:' + d + 'px"></span>' + f0(s) + '</span>';
    }).join('') + '</div>' +
    '<div class="ramp"><span>Map layers (switch them in the corner of the map):</span>' +
      '<span><span class="sw" style="background:linear-gradient(90deg,#b8dbff,#9accff,#6799ff,#3366ff)"></span> Flood-prone land, shallow → deep: ' +
        'a big river flood (1% chance each year) covers it</span>' +
      '<span><span class="sw" style="background:#3338ff"></span> Permanent rivers and lakes</span></div>';

  // ---------------------------------------------------------------- rank-by
  var METRICS = {
    new_built_in_flood_km2: { fmt: function (c) { return f0(c.new_built_in_flood_km2) + ' km²'; }, title: 'Most new building on flood-prone land' },
    share_new_in_flood: { fmt: function (c) { return pct(c.share_new_in_flood); }, title: 'Biggest share of new building in the flood zone' },
    exposure_ratio: { fmt: function (c) { return fmtE(c.exposure_ratio); }, title: 'Moving into the flood zone fastest' }
  };
  function metricKey() { return METRICS[state.sortKey] ? state.sortKey : 'new_built_in_flood_km2'; }
  // Ranked list for the side panel. Share and trend skip cities with under 1 km² of new flood-zone
  // building (tiny towns at 100% would fill the list) and, for trend, cities whose E is not reliable.
  function ranked(list) {
    var k = metricKey();
    return list.filter(function (c) {
      if (c[k] == null) return false;
      if (k !== 'new_built_in_flood_km2' && (c.new_built_in_flood_km2 || 0) < 1) return false;
      return k !== 'exposure_ratio' || (c.e_reliable !== false && !c.e_capped);
    }).sort(function (a, b) { return b[k] - a[k]; });
  }
  var rankSel = document.getElementById('rank-by');
  rankSel.addEventListener('change', function () {
    var k = rankSel.value;
    state.sortKey = k === 'new_built_in_flood_km2' ? 'rank' : k;
    state.sortDir = k === 'new_built_in_flood_km2' ? 1 : -1;
    state.shown = 25; drawTable(); drawDetail();
  });

  // ---------------------------------------------------------------- detail panel
  function verdict(c) {
    var e = c.exposure_ratio, s = c.selection_ratio, out = [];
    if (e == null) out.push('In 1990 none of this city\'s buildings sat in the mapped flood zone, so E is not defined.');
    else if (c.e_capped) out.push(pct(c.share_1990_in_flood) + ' of the 1990 city already sat in the flood zone, so E (' + f2(e) +
      ') cannot rise much above 1. That is not "no change": ' + pct(c.share_new_in_flood) + ' of the new building is on flood-prone land too.');
    else if (c.e_reliable === false) out.push('Only ' + f2(c.built1990_in_flood_km2) + ' km² of the 1990 city sat in the flood zone, too little for E (' + f2(e) +
      ') to mean much. Look at the shares instead: ' + pct(c.share_1990_in_flood) + ' of the 1990 city vs ' + pct(c.share_new_in_flood) + ' of new growth.');
    else if (e > 1.05) out.push('New growth is <b>' + f1(e) + '×</b> as flood-exposed as the 1990 city: it is building <b>into</b> the flood zone.');
    else if (e < 0.95) out.push('New growth is less flood-exposed than the 1990 city (E ' + f2(e) + '): it is building <b>away</b> from the flood zone.');
    else out.push('New growth is about as flood-exposed as the 1990 city.');
    if (s != null) out.push(s > 1.05 ? 'New buildings land in the flood zone <b>' + f1(s) + '×</b> as often as random placement within the city would give.'
      : s < 0.95 ? 'New buildings avoid flood-prone land compared with random placement (S ' + f2(s) + ').'
      : 'New buildings land in the flood zone about as often as chance would give.');
    return out.join(' ');
  }
  function bar(lbl, x, cls) {
    return '<div class="sharebar"><span>' + lbl + '</span><span class="track"><span class="fill ' + cls +
      '" style="width:' + Math.min(100, (x || 0) * 100) + '%;display:block"></span></span><span>' + pct(x || 0) + '</span></div>';
  }
  function drawDetail() {
    var el = document.getElementById('detail');
    var c = byId[state.selected];
    if (!c) {
      var M = METRICS[metricKey()], top, head;
      if (!state.region && !state.country) {
        // One city per world region, so the list is not just China's river deltas.
        var seen = {};
        top = ranked(visible()).filter(function (t) {
          var r = t.world_region || 'Unknown'; if (seen[r]) return false; seen[r] = true; return true;
        }).slice(0, 8);
        head = M.title + ', top city in each region';
      } else {
        top = ranked(visible()).slice(0, 6);
        head = M.title + ' · ' + esc(state.country || state.region);
      }
      el.innerHTML = '<p class="empty">Tap a circle on the map, or search for your city above.</p>' +
        '<p><b>' + head + '</b></p>' +
        top.map(function (t) {
          return '<div class="row" style="cursor:pointer" data-id="' + esc(t.city_id) + '"><span>' + esc(t.name) +
            (state.country ? '' : ' <span class="sub">· ' + esc(!state.region ? t.world_region : t.country) + '</span>') + '</span><span>' + M.fmt(t) + '</span></div>';
        }).join('') +
        '<p class="sub small" style="margin-top:10px">Change "Rank by" in the city ranking below to rank by share or trend.</p>';
      el.querySelectorAll('[data-id]').forEach(function (r) {
        r.addEventListener('click', function () { select(r.getAttribute('data-id'), true); });
      });
      return;
    }
    var links = ['<a href="https://www.google.com/maps/@' + c.lat + ',' + c.lon + ',12z/data=!3m1!1e3" target="_blank" rel="noopener">Satellite view ↗</a>'];
    if (EE_APP_URL) links.unshift('<a href="' + EE_APP_URL + '#lat=' + c.lat + ';lon=' + c.lon + ';zoom=11" target="_blank" rel="noopener">Flood layers in Earth Engine ↗</a>');
    var t = trend(c);
    var people = c.pop_end_in_flood != null ?
      '<p class="story">About <b>' + fmtPop(c.pop_end_in_flood) + ' people</b> lived on flood-prone land here in 2020' +
        (c.pop_start_in_flood ? ', up from ' + fmtPop(c.pop_start_in_flood) + ' in 1990' : '') + '.</p>' : '';
    el.innerHTML =
      '<h3>' + esc(c.name) + '</h3>' +
      '<div class="where">' + esc([c.region, c.country].filter(Boolean).join(', ')) + ' · number ' + rankOf(c) + ' of ' + (state.fastOnly ? nFast : cities.length) +
        (state.fastOnly ? ' fast-growing cities' : ' cities') + '</div>' +
      '<div class="badge ' + t.tone + '">' + t.text + '</div>' +
      '<p class="story">Since 1990, ' + esc(c.name) + ' added <b>' + f0(c.new_built_km2) + ' km²</b> of new buildings. ' +
        '<b>' + f1(c.new_built_in_flood_km2) + ' km²</b> of that, about ' + pitches(c.new_built_in_flood_km2) + ' football pitches, is on land a river is likely to flood.</p>' +
      '<p class="story">' + pct(c.share_new_in_flood) + ' of the new building is in the flood zone, compared with ' +
        pct(c.share_1990_in_flood) + ' of the city that stood in 1990.</p>' + people +
      (c.fast ? '' : '<div class="note">This city grew less than ' + MIN_G + '× in size, so it is not in the headline numbers. Crowded cities often grow by filling in rather than spreading out.</div>') +
      '<div class="sharebars"><b style="font-size:12.5px">How much is in the flood zone</b>' +
        bar('1990 city', c.share_1990_in_flood, '') + bar('New building', c.share_new_in_flood, 'new') +
        bar('All city land', c.share_land_in_flood, 'land') + '</div>' +
      (c.ts ? '<div style="margin-top:8px"><b style="font-size:12.5px">Buildings on flood-prone land, 1975–2025</b>' + sparkline(c) + '</div>' : '') +
      (timelapse.has && timelapse.has(c.city_id) ? '<button class="btn" id="watch" type="button" style="width:100%;margin:6px 0 8px">▶ Watch the time-lapse</button>' : '') +
      '<details class="tech"><summary>Technical numbers</summary>' +
      '<div class="row"><span>Population 2020</span><span>' + fmtPop(c.pop2020) + '</span></div>' +
      '<div class="row"><span>Built-up 1990 → 2020</span><span>' + f0(c.built1990_km2) + ' → ' + f0(c.built2020_km2) + ' km²</span></div>' +
      '<div class="row"><span>Growth</span><span>' + f1(c.growth_ratio) + '×</span></div>' +
      '<div class="row"><span>Exposure ratio E</span><span>' + fmtE(c.exposure_ratio) + '</span></div>' +
      '<div class="row"><span>Selection ratio S</span><span>' + fmtE(c.selection_ratio) + '</span></div>' +
      (c.pop_exposure_ratio != null ? '<div class="row"><span>People exposure ratio</span><span>' + fmtE(c.pop_exposure_ratio) + '</span></div>' : '') +
      '<div class="verdict">' + verdict(c) + '</div></details>' +
      '<div class="links">' + links.join(' · ') + ' · <a href="#" id="clear-sel">Clear</a></div>';
    document.getElementById('clear-sel').addEventListener('click', function (e) { e.preventDefault(); select(null); });
    var w = document.getElementById('watch');
    if (w) w.addEventListener('click', function () { timelapse.show(c.city_id); });
  }

  // ---------------------------------------------------------------- scatter: s_old vs s_new
  var scatter = (function () {
    var W = 560, H = 440, m = { t: 12, r: 16, b: 44, l: 48 };
    var svg = d3.select('#scatter').append('svg').attr('viewBox', [0, 0, W, H]);
    var maxS = d3.quantile(cities.map(function (c) { return Math.max(c.share_1990_in_flood || 0, c.share_new_in_flood || 0); }).sort(d3.ascending), 0.99);
    var top = Math.min(1, Math.ceil((maxS || 0.4) * 10) / 10);
    var x = d3.scaleLinear().domain([0, top]).range([m.l, W - m.r]);
    var y = d3.scaleLinear().domain([0, top]).range([H - m.b, m.t]);
    svg.append('g').attr('class', 'grid').attr('transform', 'translate(0,' + (H - m.b) + ')')
      .call(d3.axisBottom(x).ticks(5).tickSize(-(H - m.b - m.t)).tickFormat('')).select('.domain').remove();
    svg.append('g').attr('class', 'grid').attr('transform', 'translate(' + m.l + ',0)')
      .call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat('')).select('.domain').remove();
    svg.append('path').attr('d', 'M' + x(0) + ',' + y(0) + 'L' + x(0) + ',' + y(top) + 'L' + x(top) + ',' + y(top) + 'Z')
      .attr('fill', v('--pos-2')).attr('opacity', 0.06);
    svg.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + (H - m.b) + ')').call(d3.axisBottom(x).ticks(5).tickFormat(pct));
    svg.append('g').attr('class', 'axis').attr('transform', 'translate(' + m.l + ',0)').call(d3.axisLeft(y).ticks(5).tickFormat(pct));
    svg.append('line').attr('x1', x(0)).attr('y1', y(0)).attr('x2', x(top)).attr('y2', y(top))
      .attr('stroke', v('--text-secondary')).attr('stroke-width', 1.5);
    svg.append('text').attr('x', x(top) - 6).attr('y', y(top) + 16).attr('text-anchor', 'end').text('E = 1');

    svg.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 8).attr('text-anchor', 'middle').text('1990 city in flood zone (s_old)');
    svg.append('text').attr('transform', 'rotate(-90)').attr('x', -(m.t + H - m.b) / 2).attr('y', 13).attr('text-anchor', 'middle').text('New growth in flood zone (s_new)');
    var dots = svg.append('g');
    var ring = svg.append('circle').attr('r', 9).attr('fill', 'none').attr('stroke', v('--text-primary')).attr('stroke-width', 2).style('display', 'none');
    var pts = [];
    var labels = svg.append('g');
    labels.append('text').attr('class', 'lbl halo').attr('x', x(top * 0.03)).attr('y', y(top * 0.96)).text('E > 1: growing into the flood zone');
    labels.append('text').attr('class', 'lbl halo').attr('x', x(top * 0.97)).attr('y', y(top * 0.04)).attr('text-anchor', 'end').text('E < 1: growing away from it');
    function draw() {
      pts = visible().filter(function (c) { return c.share_1990_in_flood != null && c.share_new_in_flood != null; });
      var sel = dots.selectAll('circle').data(pts, function (d) { return d.city_id; });
      sel.exit().remove();
      sel.enter().append('circle').attr('r', 4).attr('stroke', v('--surface-1')).attr('stroke-width', 1)
        .merge(sel)
        .attr('cx', function (d) { return x(Math.min(top, d.share_1990_in_flood)); })
        .attr('cy', function (d) { return y(Math.min(top, d.share_new_in_flood)); })
        .attr('fill', function (d) { return colorCity(d); }).attr('fill-opacity', function (d) { return d.e_reliable === false ? 0.5 : (d.fast ? 0.85 : 0.45); });
      labels.raise();
      mark();
    }
    function mark() {
      var c = byId[state.selected];
      if (c && c.share_1990_in_flood != null && pts.indexOf(c) >= 0) {
        ring.style('display', null).attr('cx', x(Math.min(top, c.share_1990_in_flood))).attr('cy', y(Math.min(top, c.share_new_in_flood))).raise();
      } else ring.style('display', 'none');
    }
    // Nearest-point hit target, bigger than the 8px dots.
    function nearest(evt) {
      var p = d3.pointer(evt, svg.node()), best = null, bd = 18 * 18;
      pts.forEach(function (d) {
        var dx = x(Math.min(top, d.share_1990_in_flood)) - p[0], dy = y(Math.min(top, d.share_new_in_flood)) - p[1];
        var dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; best = d; }
      });
      return best;
    }
    svg.on('mousemove', function (evt) { var d = nearest(evt); if (d) showTip(evt, d); else hideTip(); })
      .on('mouseleave', hideTip)
      .on('click', function (evt) { var d = nearest(evt); if (d) select(d.city_id, true); });
    return { draw: draw, mark: mark };
  })();

  // ---------------------------------------------------------------- regions
  (function () {
    var rows = D.regions, W = 560, rowH = 34, m = { t: 4, r: 120, l: 130 };
    var H = m.t + rows.length * rowH;
    var svg = d3.select('#regions').append('svg').attr('viewBox', [0, 0, W, H]);
    var x = d3.scaleLinear().domain([0, d3.max(rows, function (r) { return r.new_built_in_flood_km2; })]).range([m.l, W - m.r]);
    var g = svg.selectAll('g').data(rows).enter().append('g')
      .attr('transform', function (d, i) { return 'translate(0,' + (m.t + i * rowH) + ')'; })
      .style('cursor', 'pointer')
      .on('click', function (evt, d) { state.region = state.region === d.region ? '' : d.region; regionSel.value = state.region; state.shown = 25; fillCountries(); renderAll(true); });
    g.append('rect').attr('x', 0).attr('y', 0).attr('width', W).attr('height', rowH).attr('fill', 'transparent');
    g.append('text').attr('class', 'lbl').attr('x', m.l - 10).attr('y', rowH / 2 + 4).attr('text-anchor', 'end').text(function (d) { return d.region; });
    g.append('rect').attr('class', 'rbar').attr('x', m.l).attr('y', rowH / 2 - 7).attr('height', 14).attr('rx', 4)
      .attr('width', function (d) { return Math.max(2, x(d.new_built_in_flood_km2) - m.l); }).attr('fill', v('--accent'));
    g.append('text').attr('class', 'val').attr('y', rowH / 2 + 4)
      .attr('x', function (d) { return x(d.new_built_in_flood_km2) + 8; })
      .text(function (d) { return f0(d.new_built_in_flood_km2) + ' km² · E ' + fmtE(d.exposure_ratio); });
    g.on('mousemove', function (evt, d) {
      tip.innerHTML = '<b>' + esc(d.region) + '</b>' + d.n_cities + ' cities · ' + d.cities_exposure_gt_1 + ' with E > 1<br>' +
        f0(d.new_built_in_flood_km2) + ' km² new built-up in flood zone<br>Regional E ' + fmtE(d.exposure_ratio) + '<br><i>Click to filter</i>';
      tip.hidden = false; tip.style.left = (evt.clientX + 14) + 'px'; tip.style.top = (evt.clientY + 14) + 'px';
    }).on('mouseleave', hideTip);
    window.__regionBars = function () {
      svg.selectAll('.rbar').attr('opacity', function (d) { return !state.region || d.region === state.region ? 1 : 0.3; });
    };
  })();

  // ---------------------------------------------------------------- robustness (forest plot)
  (function () {
    var rows = D.robustness, W = 1100, rowH = 32, m = { t: 8, r: 60, b: 34, l: 330 };
    var H = m.t + rows.length * rowH + m.b;
    var svg = d3.select('#robustness').append('svg').attr('viewBox', [0, 0, W, H]);
    var lo = d3.min(rows, function (r) { return r.ci_low || r.exposure_ratio; });
    var hi = d3.max(rows, function (r) { return r.ci_high || r.exposure_ratio; });
    var x = d3.scaleLinear().domain([Math.min(0.8, lo - 0.1), Math.max(1.2, hi + 0.1)]).nice().range([m.l, W - m.r]);
    var yb = m.t + rows.length * rowH;
    svg.append('g').attr('class', 'grid').attr('transform', 'translate(0,' + yb + ')')
      .call(d3.axisBottom(x).ticks(8).tickSize(-(yb - m.t)).tickFormat('')).select('.domain').remove();
    svg.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + yb + ')').call(d3.axisBottom(x).ticks(8).tickFormat(function (t) { return t + '×'; }));
    svg.append('line').attr('x1', x(1)).attr('x2', x(1)).attr('y1', m.t).attr('y2', yb).attr('stroke', v('--text-primary')).attr('stroke-width', 1.5);
    svg.append('text').attr('x', x(1) + 6).attr('y', yb + 28).text('E = 1');
    var g = svg.selectAll('g.r').data(rows).enter().append('g').attr('class', 'r')
      .attr('transform', function (d, i) { return 'translate(0,' + (m.t + i * rowH + rowH / 2) + ')'; });
    g.append('text').attr('class', 'lbl').attr('x', m.l - 14).attr('y', 4).attr('text-anchor', 'end')
      .style('font-weight', function (d) { return d.variant === 'main' ? 700 : 400; }).text(function (d) { return d.label; });
    g.filter(function (d) { return d.ci_low != null; }).append('line')
      .attr('x1', function (d) { return x(d.ci_low); }).attr('x2', function (d) { return x(d.ci_high); })
      .attr('stroke', function (d) { return colorE(d.exposure_ratio); }).attr('stroke-width', 2).attr('stroke-linecap', 'round');
    g.append('circle').attr('cx', function (d) { return x(d.exposure_ratio); }).attr('r', function (d) { return d.variant === 'main' ? 7 : 5; })
      .attr('fill', function (d) { return colorE(d.exposure_ratio); }).attr('stroke', v('--surface-1')).attr('stroke-width', 2);
    g.append('text').attr('class', 'val').attr('x', function (d) { return x(d.ci_high || d.exposure_ratio) + 10; }).attr('y', 4)
      .text(function (d) { return fmtE(d.exposure_ratio); });
  })();

  // ---------------------------------------------------------------- table
  var COLS = [
    { k: 'rank', h: '#', f: f0, get: function (c) { return rankOf(c); } },
    { k: 'name', h: 'City', f: esc },
    { k: 'country', h: 'Country', f: esc },
    { k: 'pop2020', h: 'People', f: fmtPop },
    { k: 'growth_ratio', h: 'Grew', f: function (x) { return f1(x) + '×'; } },
    { k: 'new_built_km2', h: 'New building km²', f: f0 },
    { k: 'new_built_in_flood_km2', h: '…on flood-prone land km²', f: f1 },
    { k: 'share_1990_in_flood', h: '1990 city in flood zone', f: pct },
    { k: 'share_new_in_flood', h: 'New building in flood zone', f: pct },
    { k: 'exposure_ratio', h: 'Flood-risk trend', f: function (x, d) { return x == null ? '<span class="sub">n/a</span>' :
      d && d.e_capped ? '<span class="chip" title="' + esc(trend(d).text) + ': E cannot rise much above 1" style="background:' + v('--sat') + '">' + f2(x) + '× ●</span>' :
      d && d.e_reliable === false ? '<span class="sub" title="Under ' + MIN_BASE + ' km² in the flood zone in 1990: E not reliable">' + f2(x) + ' †</span>' :
      '<span class="chip" title="' + esc(trend(d || {}).text) + '" style="background:' + colorE(x) + ';color:' + (x > 0.95 && x < 1.25 ? v('--text-primary') : '#fff') + '">' + f2(x) + '×</span>'; } }
  ];
  var table = d3.select('#table');
  var thead = table.append('thead').append('tr');
  var tbody = table.append('tbody');
  thead.selectAll('th').data(COLS).enter().append('th').text(function (c) { return c.h; })
    .on('click', function (evt, c) {
      if (state.sortKey === c.k) state.sortDir *= -1;
      else { state.sortKey = c.k; state.sortDir = (c.k === 'rank' || c.k === 'name' || c.k === 'country') ? 1 : -1; }
      if (METRICS[state.sortKey]) rankSel.value = state.sortKey;
      else if (state.sortKey === 'rank') rankSel.value = 'new_built_in_flood_km2';
      drawTable(); drawDetail();
    });
  function sorted() {
    var k = state.sortKey, dir = state.sortDir;
    return visible().slice().sort(function (a, b) {
      var col = COLS.find(function (c) { return c.k === k; });
      var x = col && col.get ? col.get(a) : a[k], y = col && col.get ? col.get(b) : b[k];
      if (k === 'exposure_ratio') {   // a tiny 1990 base gives wild ratios: rank those last
        if (a.e_reliable === false) x = null;
        if (b.e_reliable === false) y = null;
      }
      if (x == null) return 1; if (y == null) return -1;
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
    });
  }
  function drawTable() {
    thead.selectAll('th').attr('aria-sort', function (c) { return c.k === state.sortKey ? (state.sortDir > 0 ? 'ascending' : 'descending') : null; })
      .text(function (c) { return c.h + (c.k === state.sortKey ? (state.sortDir > 0 ? ' ▲' : ' ▼') : ''); });
    var rows = sorted();
    var shown = rows.slice(0, state.shown);
    var tr = tbody.selectAll('tr').data(shown, function (d) { return d.city_id; });
    tr.exit().remove();
    var all = tr.enter().append('tr').on('click', function (evt, d) { select(d.city_id, true); }).merge(tr);
    all.order().classed('sel', function (d) { return d.city_id === state.selected; })
      .html(function (d) { return COLS.map(function (c) {
        var val = c.get ? c.get(d) : d[c.k];
        return '<td>' + (c.k === 'name' && !d.fast ? c.f(val) + ' <span class="sub" title="Below the ' + MIN_G + '× growth filter">·&lt;' + MIN_G + '×</span>' : c.f(val, d)) + '</td>';
      }).join(''); });
    var more = document.getElementById('more');
    more.hidden = rows.length <= state.shown;
    more.textContent = 'Show more (' + (rows.length - state.shown) + ' left)';
  }
  document.getElementById('more').addEventListener('click', function () { state.shown += 50; drawTable(); });

  document.getElementById('download').addEventListener('click', function () {
    var keys = ['rank', 'rank_all', 'fast', 'city_id', 'name', 'country', 'world_region', 'region', 'lat', 'lon', 'pop2020', 'built1990_km2',
      'built2020_km2', 'growth_ratio', 'new_built_km2', 'new_built_in_flood_km2', 'share_new_in_flood',
      'share_1990_in_flood', 'share_land_in_flood', 'exposure_ratio', 'selection_ratio'].concat(hasPeople ?
      ['pop_start', 'pop_end', 'pop_start_in_flood', 'pop_end_in_flood', 'pop_exposure_ratio'] : []);
    var q = function (s) { s = s == null ? '' : String(s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var csv = keys.join(',') + '\n' + sorted().map(function (c) { return keys.map(function (k) { return q(c[k]); }).join(','); }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'floodplain_cities' + (state.fastOnly ? '' : '_all300k') + (D.meta.sample ? '_SAMPLE' : '') + (state.region ? '_' + state.region.replace(/\W+/g, '_') : '') + '.csv';
    a.click();
  });

  // ---------------------------------------------------------------- time-lapse 1975–2025
  var timelapse = (function () {
    var T = D.timeseries, FR = D.frames;
    if (!T) return { show: function () {} };
    document.getElementById('timelapse-card').hidden = false;
    var E = T.epochs, n = E.length, idx = E.indexOf(1990), timer = null;
    var slider = document.getElementById('tl-year'), label = document.getElementById('tl-label');
    var playBtn = document.getElementById('tl-play');
    slider.max = n - 1; slider.value = idx;

    // Global chart: km² built inside the flood zone, fast-growing cities.
    var W = 600, H = 300, m = { t: 14, r: 20, b: 30, l: 52 };
    var svg = d3.select('#tl-chart').append('svg').attr('viewBox', [0, 0, W, H]);
    var x = d3.scaleLinear().domain([E[0], E[n - 1]]).range([m.l, W - m.r]);
    var y = d3.scaleLinear().domain([0, d3.max(T.flood) * 1.1]).nice().range([H - m.b, m.t]);
    svg.append('g').attr('class', 'grid').attr('transform', 'translate(' + m.l + ',0)')
      .call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat('')).select('.domain').remove();
    svg.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + (H - m.b) + ')')
      .call(d3.axisBottom(x).tickValues(E.filter(function (e) { return e % 10 === 5 || e === 2025; })).tickFormat(d3.format('d')));
    svg.append('g').attr('class', 'axis').attr('transform', 'translate(' + m.l + ',0)')
      .call(d3.axisLeft(y).ticks(5).tickFormat(function (v) { return f0(v); }));
    svg.append('text').attr('x', m.l).attr('y', 9).text('km² built inside the flood zone (' + T.n_cities + ' fast-growing cities)');
    var obs = E.map(function (e, i) { return [e, T.flood[i]]; }).filter(function (d) { return d[0] < T.projected_from; });
    var proj = E.map(function (e, i) { return [e, T.flood[i]]; }).filter(function (d) { return d[0] >= T.projected_from - 5; });
    var area = d3.area().x(function (d) { return x(d[0]); }).y0(y(0)).y1(function (d) { return y(d[1]); });
    var line = d3.line().x(function (d) { return x(d[0]); }).y(function (d) { return y(d[1]); });
    svg.append('path').attr('d', area(obs)).attr('fill', v('--pos-2')).attr('opacity', 0.12);
    svg.append('path').attr('d', line(obs)).attr('fill', 'none').attr('stroke', v('--pos-2')).attr('stroke-width', 2);
    svg.append('path').attr('d', line(proj)).attr('fill', 'none').attr('stroke', v('--pos-2')).attr('stroke-width', 2).attr('opacity', 0.4);
    svg.append('text').attr('x', x(E[n - 1])).attr('y', y(T.flood[n - 1]) - 8).attr('text-anchor', 'end').text('projected');
    var cursor = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).attr('stroke', v('--text-primary')).attr('stroke-width', 1);
    var dot = svg.append('circle').attr('r', 5).attr('fill', v('--pos-2')).attr('stroke', v('--surface-1')).attr('stroke-width', 2);
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b)
      .attr('fill', 'transparent').style('cursor', 'pointer')
      .on('click', function (evt) { var yr = x.invert(d3.pointer(evt)[0]); setYear(d3.minIndex(E, function (e) { return Math.abs(e - yr); })); });

    // City frames
    var sel = document.getElementById('tl-city'), img = document.getElementById('tl-img'), cap = document.getElementById('tl-cap');
    var frameIds = FR ? Object.keys(FR.cities) : [];
    var frameCities = frameIds.map(function (id) { return byId[id]; }).filter(Boolean)
      .sort(function (a, b) { return b.new_built_in_flood_km2 - a.new_built_in_flood_km2; });
    sel.innerHTML = frameCities.map(function (c) {
      return '<option value="' + esc(c.city_id) + '">' + esc(c.name) + ', ' + esc(c.country) + (c.fast ? '' : ' (grew < ' + MIN_G + '×)') + '</option>';
    }).join('');
    if (!frameCities.length) sel.parentNode.parentNode.innerHTML = '<p class="sub">City time-lapse images appear here once analysis/frames.py has been run.</p>';
    var cache = {};
    function preload(id) {
      if (cache[id]) return; cache[id] = E.map(function (e) { var im = new Image(); im.src = 'timelapse/' + id + '_' + e + '.jpg'; return im; });
    }
    sel.addEventListener('change', function () { preload(sel.value); draw(); });

    function draw() {
      var i = idx, e = E[i];
      label.textContent = e + (e >= T.projected_from ? '*' : '');
      slider.value = i;
      cursor.attr('x1', x(e)).attr('x2', x(e)); dot.attr('cx', x(e)).attr('cy', y(T.flood[i]));
      var share = T.flood[i] / T.built[i];
      document.getElementById('tl-stat').innerHTML = '<b>' + f0(T.flood[i]) + ' km²</b> built inside the flood zone in ' + e +
        ' · ' + pct(share) + ' of all built-up' + (i > 0 ? ' · <span class="sub">' + (T.flood[i] >= T.flood[0] ? '+' : '') + f0(T.flood[i] - T.flood[0]) + ' km² since ' + E[0] + '</span>' : '');
      var c = byId[sel.value];
      if (c && c.ts) {
        img.src = 'timelapse/' + c.city_id + '_' + e + '.jpg';
        img.alt = c.name + ' in ' + e + ': flood zone and built-up';
        cap.innerHTML = '<b>' + esc(c.name) + ', ' + e + '</b> · ' + f1(c.ts.flood[i]) + ' km² built inside the flood zone (' +
          pct(c.ts.built[i] ? c.ts.flood[i] / c.ts.built[i] : 0) + ' of its built-up) · ' + FR.cities[c.city_id].width_km + ' km across';
      }
    }
    function setYear(i) { idx = Math.max(0, Math.min(n - 1, i)); draw(); }
    function stop() { clearInterval(timer); timer = null; playBtn.textContent = '▶ Play'; }
    playBtn.addEventListener('click', function () {
      if (timer) return stop();
      if (idx >= n - 1) idx = 0;
      playBtn.textContent = '❚❚ Pause';
      draw();
      timer = setInterval(function () { if (idx >= n - 1) return stop(); setYear(idx + 1); }, 900);
    });
    slider.addEventListener('input', function () { stop(); setYear(+slider.value); });
    if (frameCities.length) { preload(frameCities[0].city_id); }
    draw();
    return {
      has: function (id) { return frameIds.indexOf(id) >= 0; },
      show: function (id) {
        if (frameIds.indexOf(id) < 0) return;
        sel.value = id; preload(id); stop(); setYear(0);
        document.getElementById('timelapse-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
        setTimeout(function () { playBtn.click(); }, 700);
      }
    };
  })();

  // Sparkline of a city's built-up inside the flood zone, 1975–2025.
  function sparkline(c) {
    if (!c.ts || !D.timeseries) return '';
    var E = D.timeseries.epochs, W = 280, H = 70, m = { t: 8, r: 8, b: 16, l: 8 };
    var x = d3.scaleLinear().domain([E[0], E[E.length - 1]]).range([m.l, W - m.r]);
    var y = d3.scaleLinear().domain([0, d3.max(c.ts.flood) || 1]).range([H - m.b, m.t]);
    var pts = E.map(function (e, i) { return x(e).toFixed(1) + ',' + y(c.ts.flood[i]).toFixed(1); });
    var i90 = E.indexOf(1990), i20 = E.indexOf(2020);
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" width="100%"><polyline fill="none" stroke="' + v('--pos-2') +
      '" stroke-width="2" points="' + pts.join(' ') + '"/>' +
      [i90, i20].map(function (i) { return '<circle cx="' + x(E[i]) + '" cy="' + y(c.ts.flood[i]) + '" r="3.5" fill="' + v('--pos-2') + '"/>' +
        '<text x="' + x(E[i]) + '" y="' + (H - 3) + '" text-anchor="middle">' + E[i] + '</text>'; }).join('') +
      '<text x="' + (W - m.r) + '" y="' + (y(c.ts.flood[E.length - 1]) - 6) + '" text-anchor="end">' + f0(c.ts.flood[E.length - 1]) + ' km²</text></svg>';
  }

  // ---------------------------------------------------------------- selection and render
  function select(id, fly) {
    state.selected = id;
    var c = byId[id];
    if (c && fly) map.flyTo([c.lat, c.lon], Math.max(map.getZoom(), 6), { duration: 0.8 });
    if (c && state.sortKey === 'rank' && rankOf(c) > state.shown && visible().indexOf(c) >= 0) state.shown = Math.ceil(rankOf(c) / 25) * 25;
    highlightMarker(); scatter.mark(); drawDetail(); drawTable();
  }
  function renderAll(fit) {
    drawMap(fit); scatter.draw(); drawDetail(); drawTable(); window.__regionBars();
  }
  fillCountries();
  renderAll(false);
})();
