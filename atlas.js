"use strict";
const groupInfo = {
  urban: { name: "서울 간선도로", sample: "강변북로 · 올림픽대로", color: "#444444", dashArray: "7 4", icon: "route" },
  express: { name: "전국 고속도로", sample: "수도권제1순환 · 경부고속도로", color: "#141414", dashArray: null, icon: "map" },
  national: { name: "일반국도", sample: "국도 1호선 · 7호선 등", color: "#626262", dashArray: "1 4", icon: "layer" }
};
const featuredNames = ["강변북로", "올림픽대로", "수도권제1순환고속도로", "경부고속도로", "국도 1호선"];
const enabled = new Set(Object.keys(groupInfo));
const byId = id => document.getElementById(id);
const icon = name => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
function make(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
let selected = null, isolated = false, fullList = false, view = "metro";
const roads = ROAD_ATLAS.map(data => {
  const points = data.paths.map(path => {
    const line = [];
    for (let i = 0; i < path.length; i += 2) line.push(unpackLatLng(path[i], path[i + 1]));
    return line;
  });
  const index = featuredNames.indexOf(data.name);
  const rank = index >= 0 ? index : 10 + (data.group === "urban" ? 0 : data.group === "express" ? 100 : 200) + Number(data.ref || 0) / 1000;
  const line = L.polyline(points, { smoothFactor: .7, bubblingMouseEvents: false });
  const anchors = points.flatMap(part => part.filter((p, i) => i % Math.max(1, Math.ceil(part.length / 30)) === 0));
  const road = { ...data, rank, line, anchors };
  line.on("click", () => selectRoad(road, false));
  line.bindTooltip(make("span", "", data.name), { sticky: true, direction: "top" });
  return road;
}).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, "ko"));
const roadById = new Map(roads.map(r => [r.id, r]));
const layerRows = new Map();
const clean = value => value.toLowerCase().replace(/[\s·~・-]/g,"");

function visibleRoads() { return isolated && selected ? [roadById.get(selected)] : roads; }
function updateMap() {
  const zoom = map.getZoom(), focusing = Boolean(selected);
  const groups = ["national", "express", "urban"];
  for (const group of groups) {
    for (const road of roads.filter(r => r.group === group)) {
      const active = road.id === selected;
      const visible = enabled.has(group) && (!isolated || active);
      if (!visible) { road.line.remove(); continue; }
      const widths = zoom < 9 ? { urban: 1.8, express: 1.65, national: .8 } : { urban: 3.1, express: 3.3, national: 1.65 };
      const width = widths[group] + Math.max(0, zoom - 11) * .45;
      road.line.setStyle({ color: groupInfo[group].color, dashArray: groupInfo[group].dashArray, weight: active ? Math.max(4.5, width + 2) : width,
        opacity: active ? 1 : focusing ? .21 : group === "national" ? .64 : .9 });
      if (!map.hasLayer(road.line)) road.line.addTo(map);
      road.line.bringToFront();
    }
  }
  if (selected) roadById.get(selected).line.bringToFront();
  refreshLabels();
  byId("zoom-in").disabled = zoom >= map.getMaxZoom();
  byId("zoom-out").disabled = zoom <= map.getMinZoom();
}
function refreshLabels() { drawAtlasLabels(visibleRoads(), enabled, selected); }

function setPanel(open) {
  document.body.classList.toggle("panel-open", open);
  byId("open-panel").setAttribute("aria-expanded", String(open));
  if (open) byId("query").focus({ preventScroll: true });
}
function fitView() {
  const bounds = view === "metro" ? [[37.33,126.72],[37.735,127.22]] : [[33.16,125.95],[38.62,129.65]];
  map.fitBounds(bounds, { padding: [15, 18], animate: false });
}
function setView(nextView) {
  view = nextView;
  selected = null; isolated = false;
  document.querySelectorAll("[data-view]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === view)));
  byId("area-label").textContent = view === "metro" ? "수도권" : "전국";
  setPanel(false); fitView(); render();
}
function resetDetail() { selected = null; isolated = false; render(); }
function selectRoad(road, fit) {
  const alreadySelected = road.id === selected;
  selected = road.id;
  if (!alreadySelected) isolated = false;
  enabled.add(road.group);
  if (fit) map.fitBounds(road.line.getBounds(), { padding: [35, 52], maxZoom: 12.5, animate: false });
  setPanel(false);
  render();
  byId("status").textContent = road.name + " 선택됨";
}
function switchLayer(group) {
  if (enabled.has(group)) enabled.delete(group); else enabled.add(group);
  if (selected && (!enabled.has(roadById.get(selected).group) || isolated)) { selected = null; isolated = false; }
  render();
}
function makeLayers() {
  for (const [group, info] of Object.entries(groupInfo)) {
    const button = make("button", "layer " + group);
    button.type = "button"; button.setAttribute("role", "switch");
    button.setAttribute("aria-label", info.name);
    button.innerHTML = '<span class="line-icon">' + icon(info.icon) + '</span><span class="labels"><strong>' + info.name + '</strong><small>' + info.sample + '</small></span><span aria-hidden="true" class="switch"></span>';
    button.onclick = () => switchLayer(group);
    byId("layer-list").append(button);
    layerRows.set(group, button);
  }
}
function routeSubtitle(road) {
  if (road.group === "express" && road.ref === "100") return "옛 서울외곽순환고속도로";
  return groupInfo[road.group].name + (road.group === "national" ? "" : " · " + road.ref + "호선");
}
function renderList() {
  const query = clean(byId("query").value);
  const list = byId("routes");
  const filtered = query ? roads.filter(r =>
    [r.name, r.ref, ...r.aliases, groupInfo[r.group].name + r.ref + "호선",
     (r.group === "express" ? "고속도로" : r.group === "national" ? "국도" : "서울시도") + r.ref + "호선"]
      .some(term => clean(term).includes(query))) : fullList ? roads : roads.filter(r => r.rank < 5);
  byId("list-title").textContent = query ? "검색 결과 " + filtered.length : fullList ? "전체 노선 " + roads.length : "주요 노선";
  byId("show-all").textContent = query ? "검색 해제" : fullList ? "주요 노선 보기" : "전체 보기";
  const fragment = document.createDocumentFragment();
  for (const road of filtered) {
    const btn = make("button", "route-row " + road.group + (selected === road.id ? " active" : ""));
    btn.setAttribute("aria-pressed", String(road.id === selected));
    btn.append(make("span","shield",road.ref || "—"));
    const labels = make("span","labels");
    labels.append(make("strong","",road.name), make("small","",routeSubtitle(road)));
    btn.append(labels); btn.insertAdjacentHTML("beforeend", icon("chevron"));
    btn.onclick = () => selectRoad(road, true);
    fragment.append(btn);
  }
  if (!filtered.length) fragment.append(make("p","empty","검색 결과가 없습니다. 다른 도로명이나 번호를 입력하세요."));
  list.replaceChildren(fragment);
}
function renderDetail() {
  const box = byId("detail"), road = roadById.get(selected);
  box.hidden = !road;
  box.replaceChildren();
  if (!road) return;
  box.className = road.group;
  const head = make("header","");
  const close = make("button", "icon");
  close.innerHTML = icon("close"); close.setAttribute("aria-label","노선 선택 해제"); close.onclick = resetDetail;
  head.append(make("span","shield",road.ref || "—"), make("h3","",road.name), close);
  box.append(head, make("p","",routeSubtitle(road)));
  if (road.start && road.end) {
    const section = road.start === road.end ? road.start + " 기점 순환 노선" : road.start + " ↔ " + road.end;
    box.append(make("p","",section));
  }
  const isolate = make("button", "isolate", isolated ? "다른 노선도 표시" : "이 노선만 보기");
  isolate.setAttribute("aria-pressed", String(isolated));
  isolate.onclick = () => { isolated = !isolated; render(); };
  box.append(isolate);
}
function render() {
  const legend = byId("legend");
  legend.replaceChildren();
  for (const [group, button] of layerRows) {
    button.setAttribute("aria-checked", String(enabled.has(group)));
    if (enabled.has(group) && (!isolated || roadById.get(selected)?.group === group)) {
      const item = make("span",group);
      item.append(make("i",""),document.createTextNode(groupInfo[group].name));
      legend.append(item);
    }
  }
  if (!enabled.size) legend.textContent = "표시할 도로 레이어를 켜세요";
  renderList(); renderDetail(); updateMap();
}
byId("query").addEventListener("input", renderList);
byId("query").addEventListener("keydown", e => { if (e.key === "Enter") byId("routes").querySelector("button")?.click(); });
byId("show-all").onclick = () => {
  if (byId("query").value) byId("query").value = ""; else fullList = !fullList;
  renderList();
};
byId("open-panel").onclick = () => setPanel(true);
byId("close-panel").onclick = () => { setPanel(false); byId("open-panel").focus(); };
byId("open-panel").setAttribute("aria-controls", "sidebar");
byId("open-panel").setAttribute("aria-expanded", "false");
document.querySelectorAll("[data-view]").forEach(b => b.onclick = () => setView(b.dataset.view));
byId("zoom-in").onclick = () => map.zoomIn();
byId("zoom-out").onclick = () => map.zoomOut();
byId("fit").onclick = () => selected ? selectRoad(roadById.get(selected), true) : fitView();
byId("coverage").textContent = Object.entries(groupInfo).map(([key, group]) => group.name + " " + roads.filter(r => r.group === key).length + "개").join(" · ") + " 노선을 수록했습니다.";
byId("data-info").onclick = () => byId("sources").showModal();
byId("close-info").onclick = () => byId("sources").close();
document.addEventListener("keydown", e => {
  if (byId("sources").open || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "/" && document.activeElement !== byId("query")) { e.preventDefault(); setPanel(true); }
  if (e.key === "Escape") {
    if (byId("query").value) { byId("query").value = ""; renderList(); }
    else if (document.body.classList.contains("panel-open")) setPanel(false);
    else resetDetail();
  }
});
makeLayers(); fitView(); render();
map.on("zoomend", updateMap);
map.on("moveend resize", refreshLabels);
