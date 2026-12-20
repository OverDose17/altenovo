// Checks web/src/lib/city/map.json and draws it. Run from the repo root:
//   node designs/festival-city/draw-map.mjs
// Writes layout-plan.svg (labelled drawing). Exits with an error if the map breaks a rule.
import { readFileSync, writeFileSync } from "node:fs";
import { createLayout } from "../../web/src/lib/city/layout.js";

const here = new URL(".", import.meta.url);
const map = JSON.parse(readFileSync(new URL("../../web/src/lib/city/map.json", here), "utf8"));
const L = createLayout(map);
const problems = [];
const need = (ok, msg) => ok || problems.push(msg);

// ---------- rules ----------
for (const n of L.nodes)
	need(!L.inWater(n.x, n.y) || L.bridgeAt(n.x, n.y, 0.3), `path in water without a bridge at ${n.x.toFixed(1)},${n.y.toFixed(1)}`);
const seen = new Set([0]), todo = [0];
while (todo.length) for (const { i } of L.nodes[todo.pop()].to) if (!seen.has(i)) seen.add(i), todo.push(i);
need(seen.size === L.nodes.length, `walking network is split: ${seen.size} of ${L.nodes.length} points reachable`);
for (const b of map.bridges) {
	const mid = (b.from + b.to) / 2, at = (t) => (b.axis === "y" ? [b.at, t] : [t, b.at]);
	need(L.inWater(...at(mid)), `${b.id} does not cross water`);
	need(!L.inWater(...at(b.from)) && !L.inWater(...at(b.to)), `${b.id} does not reach land at both ends`);
}
const boxes = [
	...map.houses.map((h, i) => { const [w, d] = h.face === "x" ? [...h.size].reverse() : h.size; return { id: `house ${i}`, at: h.at, w, d }; }),
	...map.stalls.map((s, i) => ({ id: `${s.kind} ${i}`, at: s.at, w: 2, d: 1.3 })),
	...map.landmarks.filter((l) => l.size).map((l) => ({ id: l.id, at: l.at, w: l.size[0], d: l.size[1] })),
];
for (const a of boxes) {
	for (const sx of [-0.5, 0, 0.5]) for (const sy of [-0.5, 0, 0.5])
		need(!L.inWater(a.at[0] + sx * a.w, a.at[1] + sy * a.d), `${a.id} at ${a.at} stands in water`);
	for (const n of L.nodes)
		need(Math.abs(n.x - a.at[0]) > a.w / 2 + 0.1 || Math.abs(n.y - a.at[1]) > a.d / 2 + 0.1, `${a.id} at ${a.at} blocks a path at ${n.x.toFixed(1)},${n.y.toFixed(1)}`);
	for (const b of boxes) if (a.id < b.id)
		need(Math.abs(a.at[0] - b.at[0]) > (a.w + b.w) / 2 || Math.abs(a.at[1] - b.at[1]) > (a.d + b.d) / 2, `${a.id} ${a.at} overlaps ${b.id} ${b.at}`);
}
for (const t of map.trees) {
	for (const n of L.nodes) need(Math.hypot(n.x - t.at[0], n.y - t.at[1]) > 0.55, `${t.kind} at ${t.at} stands on a path`);
	for (const b of boxes) need(Math.abs(t.at[0] - b.at[0]) > b.w / 2 + 0.2 || Math.abs(t.at[1] - b.at[1]) > b.d / 2 + 0.2, `${t.kind} at ${t.at} is inside ${b.id}`);
}
for (const p of map.lampPosts) for (const b of boxes) need(Math.abs(p[0] - b.at[0]) > b.w / 2 || Math.abs(p[1] - b.at[1]) > b.d / 2, `lamp post at ${p} is inside ${b.id}`);
for (const s of map.lanternSpots) need(!L.inWater(...s.stand) && L.inWater(...s.water), `lantern spot ${s.stand} is not at the water's edge`);
const styles = new Set(["machiya", "gable", "izakaya", "ryokan", "kura", "thatch", "estate", "bathhouse", "brewery", "workshop"]);
for (const h of map.houses) need(styles.has(h.style), `unknown house style ${h.style}`);
for (const l of [...map.lawns, ...map.props.map((p) => ({ at: p.at, radius: 0.5 }))]) {
	for (const b of boxes) need(Math.abs(l.at[0] - b.at[0]) > b.w / 2 + l.radius * 0.8 || Math.abs(l.at[1] - b.at[1]) > b.d / 2 + l.radius * 0.8, `lawn or prop ${l.at} touches ${b.id}`);
	for (const n of L.nodes) need(Math.hypot(n.x - l.at[0], n.y - l.at[1]) > l.radius * 0.8, `lawn or prop ${l.at} is on a path`);
}
for (const a of map.activities) {
	need(!L.inWater(...a.at), `${a.pose} spot ${a.at} is in water`);
	for (const b of boxes) need(Math.abs(a.at[0] - b.at[0]) > b.w / 2 || Math.abs(a.at[1] - b.at[1]) > b.d / 2, `${a.pose} spot ${a.at} is inside ${b.id}`);
	const n = L.nodes[L.nearest(...a.at)];
	for (let k = 0; k <= 4; k++) {
		const x = n.x + ((a.at[0] - n.x) * k) / 4, y = n.y + ((a.at[1] - n.y) * k) / 4;
		need(!L.inWater(x, y) || L.bridgeAt(x, y), `walk to ${a.pose} spot ${a.at} crosses water`);
		for (const b of boxes) need(Math.abs(x - b.at[0]) > b.w / 2 - 0.05 || Math.abs(y - b.at[1]) > b.d / 2 - 0.05, `walk to ${a.pose} spot ${a.at} goes through ${b.id}`);
	}
}
for (let i = 1; i < map.parade.length; i++) need(L.route(map.parade[i - 1], map.parade[i]), `parade is cut at ${map.parade[i]}`);
for (const s of map.stalls) for (const d of map.districts) need(L.route(s.at, d.focus), `no walk from ${s.at} to ${d.id}`);

// ---------- drawing ----------
const { origin: o, halfTileWidth: hw, halfTileHeight: hh } = map.projection;
const P = (x, y, e = 0) => `${(o.x + (x - y) * hw).toFixed(1)},${(o.y + (x + y) * hh - e).toFixed(1)}`;
const poly = (pts, a) => `<polygon points="${pts.map((p) => P(...p)).join(" ")}" ${a}/>`;
const line = (pts, w, c) => `<polyline points="${pts.map((p) => P(...p)).join(" ")}" fill="none" stroke="${c}" stroke-width="${w * 27}" stroke-linejoin="round" stroke-linecap="round"/>`;
const circ = ([x, y], r) => Array.from({ length: 48 }, (_, i) => [x + Math.cos(i / 24 * Math.PI) * r, y + Math.sin(i / 24 * Math.PI) * r]);
const rect = ([x, y], w, d) => [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]];
const text = (x, y, t, s = 13, c = "#ebdbb2") => { const [a, b] = P(x, y).split(","); return `<text x="${a}" y="${b}" font-size="${s}" fill="${c}" text-anchor="middle" stroke="#111" stroke-width="3" paint-order="stroke">${t}</text>`; };
const W = map.dimensions.width, H = map.dimensions.height, out = [];
out.push(poly([[0, 0], [W, 0], [W, H], [0, H]], 'fill="#1d4a58"'), poly(map.land.outline, 'fill="#39402c"'));
for (const r of map.paths) out.push(line(r.points, r.width, "#7a6e60"));
for (const r of map.rings) out.push(line([...circ(r.center, r.radius), circ(r.center, r.radius)[0]], r.width, "#7a6e60"));
for (const r of map.roads) out.push(line(r.points, r.width, "#4b4e57"));
out.push(poly(circ(map.pond.center, map.pond.radius), 'fill="#1d4a58"'), poly(circ(map.pond.island.center, map.pond.island.radius), 'fill="#39402c"'), poly(circ(map.pond.platform.center, map.pond.platform.radius), 'fill="#7a6e60"'));
out.push(poly(circ([0, 0], 1).map(([x, y]) => [map.hill.center[0] + x * map.hill.radius[0], map.hill.center[1] + y * map.hill.radius[1]]), 'fill="#5d5a52"'));
for (const g of map.gardens) out.push(poly(rect([(g[0] + g[2]) / 2, (g[1] + g[3]) / 2], g[2] - g[0], g[3] - g[1]), 'fill="#5a5a22"'));
for (const g of map.bamboo) out.push(poly(rect([(g[0] + g[2]) / 2, (g[1] + g[3]) / 2], g[2] - g[0], g[3] - g[1]), 'fill="#4d7a2a"'));
for (const { rect: r } of map.docks) out.push(poly(rect([(r[0] + r[2]) / 2, (r[1] + r[3]) / 2], r[2] - r[0], r[3] - r[1]), 'fill="#6b4a30"'));
for (const b of map.bridges) { const m = (b.from + b.to) / 2, l = b.to - b.from; out.push(poly(b.axis === "y" ? rect([b.at, m], b.width, l) : rect([m, b.at], l, b.width), 'fill="#c0392b"')); }
for (const b of boxes) out.push(poly(rect(b.at, b.w, b.d), `fill="${/house/.test(b.id) ? "#23262e" : /stall|cart|booth/.test(b.id) ? "#d98a8a" : "#8a7a9a"}" stroke="#ffcf8a" stroke-width="1"`));
const col = { cherry: "#e79ac0", maple: "#d0552a", pine: "#2f5a38", green: "#6a8a3a", willow: "#7a9a50" };
for (const t of map.trees) { const [a, b] = P(...t.at).split(","); out.push(`<circle cx="${a}" cy="${b}" r="${(t.kind === "cherry" ? 20 : 11) * t.scale}" fill="${col[t.kind]}" fill-opacity=".85"/>`); }
for (const p of map.lampPosts) { const [a, b] = P(...p).split(","); out.push(`<circle cx="${a}" cy="${b}" r="3.5" fill="#ffc43d"/>`); }
for (const l of map.lawns) out.push(poly(circ(l.at, l.radius), 'fill="#8a9a4a"'));
for (const a of map.activities) { const [x, y] = P(...a.at).split(","); out.push(`<circle cx="${x}" cy="${y}" r="3" fill="${a.when === "day" ? "#83a598" : a.when === "night" ? "#d3869b" : "#b8bb26"}"/>`); }
const names = { castle: "Castle", pagoda: "Pagoda", teahouse: "Teahouse", festival_tower: "Festival tower", dance_stage: "Dance circle", shrine: "Shrine", corner_shop: "Corner teahouse" };
for (const l of map.landmarks) out.push(text(...l.at, names[l.id]));
for (const d of map.districts) out.push(text(d.focus[0] + 0.7, d.focus[1] + 0.7, `→ ${d.label}`, 12, "#8ec07c"));
const X0 = o.x - H * hw - 20, Y0 = o.y - 30, VW = (W + H) * hw + 40, VH = (W + H) * hh + 60;
const body = `<g font-family="ui-monospace, monospace" font-weight="bold">${out.join("\n")}</g>`;
writeFileSync(new URL("layout-plan.svg", here), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${X0} ${Y0} ${VW} ${VH}" width="${VW}" height="${VH}"><rect x="${X0}" y="${Y0}" width="100%" height="100%" fill="#0d0f10"/>${body}</svg>\n`);

const list = [...new Set(problems)];
console.log(`${map.houses.length} houses, ${map.stalls.length} stalls, ${map.trees.length} trees, ${map.bridges.length} bridges, ${L.nodes.length} path points`);
if (list.length) { console.error(`${list.length} problems:\n- ${list.join("\n- ")}`); process.exit(1); }
console.log("map OK");
