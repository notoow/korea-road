/* The background tiles are drawn from local vectors so the atlas also works from file://. */
const map = L.map("map", {
  zoomControl: false, attributionControl: false, preferCanvas: true, zoomSnap: 0.25,
  zoomDelta: 0.75, minZoom: 5, maxZoom: 14, maxBounds: [[29.5, 120], [43.5, 136]],
  maxBoundsViscosity: 0.9, zoomAnimation: false
});
const unpackLatLng = (x, y) => L.latLng(33 + y / 10000, 126 + x / 10000);
const groundOrder = ["neighbor", "land", "park", "water", "stream", "street"];
const palette = {
  neighbor: "#ecece3", land: "#eae7df", park: "#d2e0cb",
  water: "#c1dce9", street: "#fcfbf6", stream: "#b8d3df"
};

function prepareGround(features) {
  const cells = new Map();
  const broad = [];
  const cellSize = 0.5; // At zoom zero each cell spans one tile at zoom nine.
  const ordered = [...features].sort((a, b) => groundOrder.indexOf(a[0]) - groundOrder.indexOf(b[0]));
  ordered.forEach(([kind, rings], order) => {
    const bounds = L.bounds([]);
    const paths = rings.map(ring => {
      const path = [];
      for (let i = 0; i < ring.length; i += 2) {
        const p = map.project(unpackLatLng(ring[i], ring[i + 1]), 0);
        bounds.extend(p);
        path.push(p.x, p.y);
      }
      return path;
    });
    const feature = { kind, paths, order, bounds };
    const x0 = Math.floor(bounds.min.x / cellSize), x1 = Math.floor(bounds.max.x / cellSize);
    const y0 = Math.floor(bounds.min.y / cellSize), y1 = Math.floor(bounds.max.y / cellSize);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 80) { broad.push(feature); return; }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = x + "/" + y;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(feature);
      }
    }
  });
  return { cells, broad, cellSize };
}
const ground = prepareGround(BASE_ATLAS.features);
const AtlasTiles = L.GridLayer.extend({
  createTile(coords) {
    const tile = document.createElement("canvas");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    tile.width = tile.height = 256 * dpr;
    const ctx = tile.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#cbe0eb";
    ctx.fillRect(0, 0, 256, 256);
    const scale = 2 ** coords.z;
    const originX = coords.x * 256, originY = coords.y * 256;
    const bounds = L.bounds([(originX - 2) / scale, (originY - 2) / scale],
                            [(originX + 258) / scale, (originY + 258) / scale]);
    const found = new Set(ground.broad);
    for (let x = Math.floor(bounds.min.x / ground.cellSize); x <= Math.floor(bounds.max.x / ground.cellSize); x++) {
      for (let y = Math.floor(bounds.min.y / ground.cellSize); y <= Math.floor(bounds.max.y / ground.cellSize); y++) {
        for (const f of ground.cells.get(x + "/" + y) || []) found.add(f);
      }
    }
    for (const f of [...found].sort((a, b) => a.order - b.order)) {
      if (!bounds.intersects(f.bounds)) continue;
      if (coords.z < 9 && ["park", "stream", "street"].includes(f.kind)) continue;
      const linear = f.kind === "street" || f.kind === "stream";
      ctx.beginPath();
      for (const path of f.paths) {
        ctx.moveTo(path[0] * scale - originX, path[1] * scale - originY);
        for (let i = 2; i < path.length; i += 2) ctx.lineTo(path[i] * scale - originX, path[i + 1] * scale - originY);
        if (!linear) ctx.closePath();
      }
      if (linear) {
        ctx.strokeStyle = palette[f.kind];
        ctx.lineWidth = f.kind === "street" ? Math.max(.65, (coords.z - 9) * .65) : 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = palette[f.kind];
        ctx.fill("evenodd");
        if (f.kind === "land") { ctx.strokeStyle = "#d1d1c5"; ctx.lineWidth = .8; ctx.stroke(); }
      }
    }
    return tile;
  }
});
new AtlasTiles({ noWrap: true, keepBuffer: 1 }).addTo(map);
const attribution = L.control.attribution({ prefix: false, position: "bottomright" }).addTo(map);
attribution.addAttribution('<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> · Natural Earth');
L.control.scale({ imperial: false, position: "bottomright", maxWidth: 95 }).addTo(map);

const mapLabels = map.createPane("atlasLabels");
mapLabels.style.zIndex = "440";
mapLabels.style.pointerEvents = "none";
const cityNames = new Set(["서울특별시", "부산광역시", "인천광역시", "대구광역시", "대전광역시", "광주광역시", "울산광역시", "제주시"]);
const places = BASE_ATLAS.labels.map(([type, name, x, y]) => ({
  type, name, location: unpackLatLng(x, y),
  priority: name === "서울특별시" ? 5 : cityNames.has(name) ? 4 : type === "city" ? 3 : type === "borough" ? 2 : 1
})).sort((a, b) => b.priority - a.priority);
const riverSpots = [[37.530,126.932], [37.529,127.043], [37.561,127.129]];

function drawAtlasLabels(roads, enabled, selected) {
  mapLabels.replaceChildren();
  const zoom = map.getZoom(), size = map.getSize();
  const reserved = [];
  function add(text, ll, style, width, height = 21) {
    const p = map.latLngToContainerPoint(ll);
    if (p.x < 10 || p.x > size.x - 10 || p.y < 12 || p.y > size.y - 12) return false;
    const rect = L.bounds([p.x - width / 2, p.y - height / 2], [p.x + width / 2, p.y + height / 2]);
    if (reserved.some(other => other.intersects(rect))) return false;
    reserved.push(rect);
    const node = document.createElement("span");
    node.className = "atlas-label " + style;
    node.textContent = text;
    const pos = map.latLngToLayerPoint(ll);
    node.style.left = pos.x + "px"; node.style.top = pos.y + "px";
    mapLabels.append(node);
    return true;
  }
  function place(p) {
    const capital = p.priority === 5, major = p.priority >= 4;
    const name = major ? p.name.replace(/특별자치시|특별시|광역시/, "") : p.name;
    add(name, p.location, capital ? "capital" : major ? "major" : "", name.length * (capital ? 35 : major ? 23 : 15) + 14, capital ? 47 : 25);
  }
  places.filter(p => p.priority >= 4).forEach(place);
  if (zoom >= 10) for (const spot of riverSpots) { if (add("한강",spot,"river",66)) break; }
  const center = map.getCenter(), viewport = map.getBounds().pad(-0.04);
  const ranked = [...roads].filter(r => enabled.has(r.group)).sort((a,b) =>
    Number(b.id === selected) - Number(a.id === selected) || a.rank - b.rank);
  let roadLabels = 0;
  for (const road of ranked) {
    if (roadLabels >= (zoom < 9 ? 5 : 13) || !viewport.intersects(road.line.getBounds())) continue;
    const candidates = road.anchors.filter(p => viewport.contains(p));
    candidates.sort((a,b) => map.distance(a,center) - map.distance(b,center));
    const useName = road.id === selected || (zoom >= 10 && road.rank < 5);
    const label = useName ? road.name : road.ref;
    if (!label) continue;
    for (const p of candidates) {
      if (add(label, p, "route-label " + road.group, (useName ? label.length * 12 : 22) + 22, 29)) {
        roadLabels++; break;
      }
    }
  }
  for (const p of places) {
    if (p.priority >= 4 || (p.priority === 1 && zoom < 11.75) || (p.priority === 2 && zoom < 10.25) || (p.priority === 3 && zoom < 7.75)) continue;
    place(p);
  }
}
