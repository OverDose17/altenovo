// @ts-nocheck
// Geometry helpers shared by the 3D scene (engine.js) and the map checker (designs/festival-city/draw-map.mjs).
// Everything here works in map tiles; nothing depends on three.js or the DOM.

const hyp = Math.hypot;

export function inPolygon(poly, x, y) {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i],
			[xj, yj] = poly[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
			inside = !inside;
	}
	return inside;
}

/** point at distance `step` apart along a polyline, both ends included */
export function resample(points, step) {
	const out = [points[0]];
	for (let i = 1; i < points.length; i++) {
		const [ax, ay] = points[i - 1],
			[bx, by] = points[i],
			n = Math.max(1, Math.round(hyp(bx - ax, by - ay) / step));
		for (let k = 1; k <= n; k++)
			out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
	}
	return out;
}

export function createLayout(map) {
	const { land, pond, hill, bridges, docks } = map;

	const bridgeAt = (x, y, pad = 0.1) =>
		bridges.find((b) => {
			const along = b.axis === "y" ? y : x,
				across = b.axis === "y" ? x : y;
			return (
				along >= b.from &&
				along <= b.to &&
				Math.abs(across - b.at) <= b.width / 2 + pad
			);
		});
	const onDock = (x, y) =>
		docks.some(
			({ rect: [x0, y0, x1, y1] }) =>
				x >= x0 && x <= x1 && y >= y0 && y <= y1,
		);
	const inPond = (x, y) =>
		hyp(x - pond.center[0], y - pond.center[1]) < pond.radius &&
		![pond.island, pond.platform].some(
			(p) => hyp(x - p.center[0], y - p.center[1]) < p.radius,
		);
	const inMap = (x, y) =>
		x >= 0 &&
		y >= 0 &&
		x <= map.dimensions.width &&
		y <= map.dimensions.height;
	const inWater = (x, y) =>
		inMap(x, y) &&
		(inPond(x, y) || (!inPolygon(land.outline, x, y) && !onDock(x, y)));

	/** deck height of a bridge at `t` tiles along its axis */
	const deck = (b, t) =>
		t <= b.from || t >= b.to
			? 0
			: b.rise * Math.sin((Math.PI * (t - b.from)) / (b.to - b.from));

	/** walking height: bridge decks, the shrine stairs, the hilltop, or 0 */
	function heightAt(x, y) {
		const b = bridgeAt(x, y, 0.25);
		if (b) return deck(b, b.axis === "y" ? y : x) + 0.08;
		const s = hill.stairs;
		if (Math.abs(x - s.x) <= s.width / 2 + 0.2 && y < s.from && y > s.to)
			return (hill.height * (s.from - y)) / (s.from - s.to);
		const k = hyp(
			(x - hill.center[0]) / hill.radius[0],
			(y - hill.center[1]) / hill.radius[1],
		);
		return k < 0.86 ? hill.height : 0;
	}

	// ---------- walking network: every road, path and ring cut into short steps ----------
	const STEP = 0.8,
		JOIN = 0.95;
	const nodes = [];
	const link = (a, b) => {
		if (a === b || nodes[a].to.some((l) => l.i === b)) return;
		const d = hyp(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
		nodes[a].to.push({ i: b, d });
		nodes[b].to.push({ i: a, d });
	};
	const lines = [
		...map.roads.map((r) => r.points),
		...map.paths.map((r) => r.points),
		...map.rings.map((r) => {
			const n = Math.round((2 * Math.PI * r.radius) / STEP);
			return Array.from({ length: n + 1 }, (_, i) => {
				const a = (i / n) * 2 * Math.PI;
				return [
					r.center[0] + Math.cos(a) * r.radius,
					r.center[1] + Math.sin(a) * r.radius,
				];
			});
		}),
	];
	lines.forEach((pts, line) => {
		resample(pts, STEP).forEach(([x, y], k) => {
			nodes.push({ x, y, line, h: heightAt(x, y), to: [] });
			if (k) link(nodes.length - 2, nodes.length - 1);
		});
	});
	const bad = (x, y) => inWater(x, y) && !bridgeAt(x, y, 0.3);
	for (let a = 0; a < nodes.length; a++)
		for (let b = a + 1; b < nodes.length; b++) {
			const A = nodes[a],
				B = nodes[b];
			if (
				A.line !== B.line &&
				hyp(A.x - B.x, A.y - B.y) < JOIN &&
				Math.abs(A.h - B.h) < 0.5 &&
				!bad((A.x + B.x) / 2, (A.y + B.y) / 2)
			)
				link(a, b);
		}
	// ring start and end are the same spot on one line
	lines.forEach((_, line) => {
		const own = nodes
				.map((n, i) => i)
				.filter((i) => nodes[i].line === line),
			a = own[0],
			b = own[own.length - 1];
		if (hyp(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y) < 0.1)
			link(a, b);
	});

	function nearest(x, y) {
		let best = 0,
			bd = Infinity;
		for (let i = 0; i < nodes.length; i++) {
			const d = (nodes[i].x - x) ** 2 + (nodes[i].y - y) ** 2;
			if (d < bd) {
				bd = d;
				best = i;
			}
		}
		return best;
	}

	/** shortest walk between two map points, as [x, y, height] steps along the network (A*) */
	function route(from, to) {
		const s = nearest(...from),
			g = nearest(...to),
			goal = nodes[g],
			cost = new Map([[s, 0]]),
			prev = new Map(),
			done = new Set(),
			open = [[0, s]];
		while (open.length) {
			let k = 0;
			for (let i = 1; i < open.length; i++)
				if (open[i][0] < open[k][0]) k = i;
			const [, c] = open.splice(k, 1)[0];
			if (c === g) break;
			if (done.has(c)) continue;
			done.add(c);
			for (const { i, d } of nodes[c].to) {
				const t = cost.get(c) + d;
				if (t < (cost.get(i) ?? Infinity)) {
					cost.set(i, t);
					prev.set(i, c);
					open.push([
						t + hyp(nodes[i].x - goal.x, nodes[i].y - goal.y),
						i,
					]);
				}
			}
		}
		if (!cost.has(g)) return null;
		const out = [];
		for (let c = g; c !== undefined; c = prev.get(c))
			out.push([nodes[c].x, nodes[c].y, nodes[c].h]);
		return out.reverse();
	}

	return {
		nodes,
		bridgeAt,
		onDock,
		inPond,
		inWater,
		inMap,
		deck,
		heightAt,
		nearest,
		route,
	};
}
