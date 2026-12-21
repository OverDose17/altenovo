// @ts-nocheck
/**
 * Altenovo Festival City: a live 3D town that plays itself behind the GUI hero.
 * The layout comes from map.json (checked and drawn by designs/festival-city/draw-map.mjs).
 * Everything runs inside createCityScene(), scoped to the component root; destroy() stops the
 * loop, removes listeners and timers and releases the WebGL context.
 *
 * Debug/preview URL flags: ?lineup (character sheet), ?ff=SECONDS (fast-forward the sim).
 */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import map from "./map.json";
import { createLayout } from "./layout.js";

/**
 * @param {HTMLElement} czRoot element holding the #cz-* nodes rendered by CityHero.svelte
 * @returns {{ destroy(): void }}
 */
export function createCityScene(czRoot) {
	const czCleanup = [],
		czTimers = new Set();
	const czLater = (fn, ms) => {
		const id = setTimeout(() => {
			czTimers.delete(id);
			fn();
		}, ms);
		czTimers.add(id);
		return id;
	};
	// three.js floors point-light falloff at 1/0.01, so a spirit brushing past a lamp gets ~100x the light
	// and bloom turns it into a white blob; cap that boost at 4x
	THREE.ShaderChunk.lights_pars_begin =
		THREE.ShaderChunk.lights_pars_begin.replace(
			"max( pow( lightDistance, decayExponent ), 0.01 )",
			"max( pow( lightDistance, decayExponent ), 0.25 )",
		);

	const $ = (id) => czRoot.querySelector("#cz-" + id);
	const host = $("sim"),
		hero = $("hero");
	const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const rand = (a, b) => a + Math.random() * (b - a);
	const pick = (a) => a[Math.floor(Math.random() * a.length)];
	const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
	const lerp = (a, b, t) => a + (b - a) * t;
	const smooth = (a, b, v) => {
		const t = clamp((v - a) / (b - a), 0, 1);
		return t * t * (3 - 2 * t);
	};
	const easeBack = (t) => {
		const c = 1.9;
		return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
	};
	const V = (x, y, z) => new THREE.Vector3(x, y, z);
	const shuffle = (a) => {
		for (let i = a.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[a[i], a[j]] = [a[j], a[i]];
		}
		return a;
	};

	let renderer;
	try {
		renderer = new THREE.WebGLRenderer({
			antialias: true,
			powerPreference: "high-performance",
		});
	} catch (e) {
		$("msg").textContent = "WebGL is not available in this browser.";
		throw e;
	}
	let PR = Math.min(devicePixelRatio || 1, 1.5);
	renderer.setPixelRatio(PR);
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.1;
	host.appendChild(renderer.domElement);

	const BG_NIGHT = new THREE.Color(0x0a0c0f),
		BG_DAY = new THREE.Color(0x1f2629);
	const FOV = 20, // narrow lens: close to the flat isometric look of the design
		GLOW_K = Math.tan((14 * Math.PI) / 180); // glow sizes were tuned for a 28 degree lens
	const scene = new THREE.Scene();
	scene.background = BG_NIGHT.clone();
	scene.fog = new THREE.Fog(BG_NIGHT.clone(), 52, 115);
	const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 400);

	const composer = new EffectComposer(
		renderer,
		new THREE.WebGLRenderTarget(256, 256, {
			type: THREE.HalfFloatType,
			samples: PR > 1 ? 2 : 4,
		}),
	);
	composer.addPass(new RenderPass(scene, camera));
	const bloom = new UnrealBloomPass(
		new THREE.Vector2(256, 256),
		0.8,
		0.5,
		0.8,
	);
	composer.addPass(bloom);
	composer.addPass(new OutputPass());
	let useBloom = true;

	const hemi = new THREE.HemisphereLight(0x5f6b78, 0x1d2021, 0.75);
	const moon = new THREE.DirectionalLight(0xbfc8d8, 0.9);
	moon.position.set(-7, 15, 12);
	scene.add(hemi, moon);
	const MOON_C = new THREE.Color(0xb0bfdc),
		SUN_C = new THREE.Color(0xffd8a8);
	const HEMI_N = new THREE.Color(0x707a90),
		HEMI_D = new THREE.Color(0x9fb0b8);
	// warm fill lights over the busiest spots: [map x, map y, height]
	const warmLights = [
		[25, 22.8, 3.4],
		[36, 24.2, 3.2],
		[14, 11, 2.6],
		[28.5, 11, 2.6],
		[33, 38.6, 2.8],
		[12.6, 23.4, 2.6],
	].map(([x, y, h]) => {
		const l = new THREE.PointLight(0xff9a40, 0, 12, 1.4);
		l.position.set(
			x - map.dimensions.width / 2,
			h,
			y - map.dimensions.height / 2,
		);
		scene.add(l);
		return l;
	});
	const flash = new THREE.PointLight(0xffffff, 0, 45, 1.2);
	scene.add(flash);

	function canvasTex(w, h, draw, srgb = true) {
		const c = document.createElement("canvas");
		c.width = w;
		c.height = h;
		draw(c.getContext("2d"), w, h);
		const t = new THREE.CanvasTexture(c);
		if (srgb) t.colorSpace = THREE.SRGBColorSpace;
		t.anisotropy = 4;
		return t;
	}
	const radial = (stops) =>
		canvasTex(128, 128, (g) => {
			const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
			stops.forEach(([o, c]) => gr.addColorStop(o, c));
			g.fillStyle = gr;
			g.fillRect(0, 0, 128, 128);
		});
	const T_WARM = radial([
		[0, "rgba(255,214,150,1)"],
		[0.18, "rgba(254,128,25,.55)"],
		[0.5, "rgba(214,93,14,.13)"],
		[1, "rgba(214,93,14,0)"],
	]);
	const T_SOFT = radial([
		[0, "rgba(255,255,255,1)"],
		[0.22, "rgba(255,255,255,.5)"],
		[0.55, "rgba(255,255,255,.1)"],
		[1, "rgba(255,255,255,0)"],
	]);
	const T_SHADOW = radial([
		[0, "rgba(0,0,0,.6)"],
		[0.55, "rgba(0,0,0,.28)"],
		[1, "rgba(0,0,0,0)"],
	]);
	const T_RING = canvasTex(128, 128, (g) => {
		g.strokeStyle = "rgba(255,255,255,.9)";
		g.lineWidth = 6;
		g.beginPath();
		g.arc(64, 64, 56, 0, 7);
		g.stroke();
	});

	const ICON = {};
	function icon(name, draw) {
		ICON[name] = canvasTex(96, 96, (g) => {
			g.fillStyle = "rgba(29,32,33,.94)";
			g.beginPath();
			g.arc(48, 48, 44, 0, 7);
			g.fill();
			g.lineWidth = 3;
			g.strokeStyle = "rgba(235,219,178,.4)";
			g.stroke();
			g.lineCap = "round";
			g.lineJoin = "round";
			draw(g);
		});
	}
	const steam = (g, xs) => {
		g.strokeStyle = "#a89984";
		g.lineWidth = 3;
		xs.forEach((x) => {
			g.beginPath();
			g.moveTo(x, 38);
			g.bezierCurveTo(x - 5, 32, x + 5, 28, x, 21);
			g.stroke();
		});
	};
	const dot = (g, c, x, y, r) => {
		g.fillStyle = c;
		g.beginPath();
		g.arc(x, y, r, 0, 7);
		g.fill();
	};
	icon("tea", (g) => {
		g.fillStyle = "#ebdbb2";
		g.beginPath();
		g.moveTo(27, 45);
		g.lineTo(69, 45);
		g.lineTo(62, 71);
		g.quadraticCurveTo(48, 77, 34, 71);
		g.closePath();
		g.fill();
		g.fillStyle = "#98971a";
		g.fillRect(29, 45, 38, 5);
		steam(g, [38, 48, 58]);
	});
	icon("ramen", (g) => {
		g.fillStyle = "#cc241d";
		g.beginPath();
		g.moveTo(21, 47);
		g.lineTo(75, 47);
		g.quadraticCurveTo(73, 75, 48, 75);
		g.quadraticCurveTo(23, 75, 21, 47);
		g.fill();
		g.fillStyle = "#fbf1c7";
		g.fillRect(21, 44, 54, 5);
		g.strokeStyle = "#d5c4a1";
		g.lineWidth = 3;
		g.beginPath();
		g.moveTo(54, 41);
		g.lineTo(76, 18);
		g.moveTo(61, 43);
		g.lineTo(81, 24);
		g.stroke();
		steam(g, [33, 43]);
	});
	icon("dango", (g) => {
		g.strokeStyle = "#a89984";
		g.lineWidth = 3.5;
		g.beginPath();
		g.moveTo(29, 75);
		g.lineTo(68, 20);
		g.stroke();
		[
			["#d3869b", 59, 33],
			["#fbf1c7", 49, 47],
			["#8ec07c", 39, 61],
		].forEach(([c, x, y]) => dot(g, c, x, y, 10));
	});
	icon("taiyaki", (g) => {
		g.fillStyle = "#d79921";
		g.beginPath();
		g.ellipse(43, 50, 21, 14, 0, 0, 7);
		g.fill();
		g.beginPath();
		g.moveTo(58, 50);
		g.lineTo(77, 36);
		g.lineTo(77, 64);
		g.closePath();
		g.fill();
		dot(g, "#1d2021", 32, 46, 2.8);
		g.strokeStyle = "#9d5a0b";
		g.lineWidth = 2.5;
		[42, 51].forEach((x) => {
			g.beginPath();
			g.arc(x, 52, 5, Math.PI * 1.15, Math.PI * 1.85);
			g.stroke();
		});
	});
	icon("lantern", (g) => {
		g.fillStyle = "#fb4934";
		g.beginPath();
		g.ellipse(48, 50, 17, 22, 0, 0, 7);
		g.fill();
		g.fillStyle = "#ebdbb2";
		g.fillRect(40, 25, 16, 6);
		g.fillRect(40, 69, 16, 6);
		g.strokeStyle = "rgba(29,32,33,.4)";
		g.lineWidth = 2;
		[42, 50, 58].forEach((y) => {
			g.beginPath();
			g.moveTo(34, y);
			g.lineTo(62, y);
			g.stroke();
		});
	});
	icon("goldfish", (g) => {
		dot(g, "#458588", 48, 52, 26);
		g.fillStyle = "#fe8019";
		g.beginPath();
		g.ellipse(45, 50, 13, 8, -0.3, 0, 7);
		g.fill();
		g.beginPath();
		g.moveTo(55, 45);
		g.lineTo(68, 36);
		g.lineTo(66, 54);
		g.closePath();
		g.fill();
		dot(g, "#1d2021", 38, 47, 2);
		dot(g, "rgba(235,219,178,.6)", 60, 66, 3);
		dot(g, "rgba(235,219,178,.6)", 66, 60, 2);
	});
	icon("mask", (g) => {
		g.fillStyle = "#fbf1c7";
		g.beginPath();
		g.moveTo(26, 30);
		g.lineTo(36, 44);
		g.lineTo(60, 44);
		g.lineTo(70, 30);
		g.lineTo(70, 56);
		g.quadraticCurveTo(48, 82, 26, 56);
		g.closePath();
		g.fill();
		g.strokeStyle = "#cc241d";
		g.lineWidth = 3;
		g.beginPath();
		g.moveTo(35, 52);
		g.lineTo(43, 55);
		g.moveTo(61, 52);
		g.lineTo(53, 55);
		g.stroke();
		dot(g, "#cc241d", 48, 66, 3);
	});
	icon("candy", (g) => {
		g.strokeStyle = "#a89984";
		g.lineWidth = 3;
		g.beginPath();
		g.moveTo(48, 50);
		g.lineTo(48, 80);
		g.stroke();
		[
			[48, 38, 18],
			[36, 44, 12],
			[60, 44, 12],
			[48, 28, 11],
		].forEach(([x, y, r]) => dot(g, "#f5b8c8", x, y, r));
		dot(g, "#fbe3ea", 44, 32, 6);
	});
	icon("dance", (g) => {
		g.fillStyle = "#d3869b";
		g.beginPath();
		g.moveTo(48, 70);
		g.arc(48, 70, 34, Math.PI * 1.2, Math.PI * 1.8);
		g.closePath();
		g.fill();
		g.strokeStyle = "rgba(29,32,33,.5)";
		g.lineWidth = 2;
		for (let a = 1.25; a < 1.8; a += 0.1) {
			g.beginPath();
			g.moveTo(48, 70);
			g.lineTo(
				48 + Math.cos(Math.PI * a) * 34,
				70 + Math.sin(Math.PI * a) * 34,
			);
			g.stroke();
		}
		dot(g, "#fabd2f", 48, 70, 4);
	});
	icon("float", (g) => {
		g.fillStyle = "#458588";
		g.fillRect(16, 62, 64, 10);
		g.fillStyle = "#3c3836";
		g.fillRect(32, 58, 32, 6);
		g.fillStyle = "#fabd2f";
		g.fillRect(36, 34, 24, 24);
		g.fillStyle = "#fbf1c7";
		g.fillRect(40, 38, 16, 16);
	});
	icon("note", (g) => {
		g.fillStyle = "#8ec07c";
		g.strokeStyle = "#8ec07c";
		g.lineWidth = 6;
		for (const x of [34, 62]) {
			g.beginPath();
			g.ellipse(x - 6, 66, 9, 7, -0.4, 0, 7);
			g.fill();
			g.beginPath();
			g.moveTo(x, 64);
			g.lineTo(x, 28);
			g.stroke();
		}
		g.lineWidth = 9;
		g.beginPath();
		g.moveTo(34, 30);
		g.lineTo(62, 28);
		g.stroke();
	});
	icon("coin", (g) => {
		dot(g, "#fabd2f", 48, 48, 24);
		dot(g, "#b57614", 48, 48, 15);
		g.fillStyle = "#fabd2f";
		g.fillRect(43, 43, 10, 10);
	});
	icon("heart", (g) => {
		g.fillStyle = "#d3869b";
		g.beginPath();
		g.moveTo(48, 72);
		g.bezierCurveTo(14, 50, 26, 22, 48, 38);
		g.bezierCurveTo(70, 22, 82, 50, 48, 72);
		g.fill();
	});
	icon("sad", (g) => {
		[
			[36, 52, 14],
			[52, 44, 17],
			[64, 54, 12],
		].forEach(([x, y, r]) => dot(g, "#7c6f64", x, y, r));
		g.strokeStyle = "#83a598";
		g.lineWidth = 3;
		[
			[38, 68],
			[50, 72],
			[62, 68],
		].forEach(([x, y]) => {
			g.beginPath();
			g.moveTo(x, y);
			g.lineTo(x - 3, y + 8);
			g.stroke();
		});
	});

	const labelCache = new Map();
	function labelTex(text, color) {
		const k = text + color;
		if (!labelCache.has(k))
			labelCache.set(
				k,
				canvasTex(160, 64, (g) => {
					g.font =
						'bold 38px "Cascadia Code", ui-monospace, monospace';
					g.textAlign = "center";
					g.textBaseline = "middle";
					g.lineWidth = 7;
					g.strokeStyle = "rgba(29,32,33,.95)";
					g.strokeText(text, 80, 34);
					g.fillStyle = color;
					g.fillText(text, 80, 34);
				}),
			);
		return labelCache.get(k);
	}
	const additive = (map, color = 0xffffff, opacity = 1) =>
		new THREE.SpriteMaterial({
			map,
			color,
			opacity,
			transparent: true,
			depthWrite: false,
			blending: THREE.AdditiveBlending,
		});
	const std = (color, o = {}) =>
		new THREE.MeshStandardMaterial({
			color,
			roughness: 0.85,
			flatShading: true,
			...o,
		});
	const tileTex = canvasTex(64, 64, (g) => {
		const gr = g.createLinearGradient(0, 0, 0, 64);
		gr.addColorStop(0, "#5a5f66");
		gr.addColorStop(0.75, "#41454b");
		gr.addColorStop(1, "#25282c");
		g.fillStyle = gr;
		g.fillRect(0, 0, 64, 64);
	});
	tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping;
	tileTex.repeat.set(3, 9);
	const M = {
		wood: std(0x5a4232),
		woodD: std(0x3a2a20),
		woodL: std(0x8a6a4a),
		roof: std(0x23262e),
		roofE: std(0x45403b),
		stone: std(0x6b625a),
		stoneD: std(0x4a4440),
		stoneL: std(0x8a8178),
		red: std(0xc4301c, { emissive: 0x7a1408, emissiveIntensity: 0.35 }),
		redW: std(0x6e2116),
		dark: std(0x1d2021),
		plaster: std(0xcdbb98),
		gold: std(0xb8892e, { metalness: 0.4, roughness: 0.5 }),
		straw: std(0xb89a6a),
		hat: std(0xe0c890, { emissive: 0x6b5a3a, emissiveIntensity: 0.5 }),
		tile: std(0x9298a8, { map: tileTex }),
		bamboo: std(0x5d6a2e),
		leaf: std(0x3f5a2c, { side: THREE.DoubleSide }),
		willow: std(0x55703a, { side: THREE.DoubleSide }),
		pine: std(0x2f4a32),
		green: std(0x4a6a34),
		tileB: std(0x6f9ae0, { map: tileTex }),
		tileR: std(0xd08a62, { map: tileTex }),
		thatch: std(0x8a744a),
		thatchD: std(0x5e4d30),
		shingle: std(0x6e5a48),
		ochre: std(0xc49a5c),
		clay: std(0x9c7a58),
		brick: std(0x8a4a38),
		noren: std(0x2c4a6e, { emissive: 0x16304e, emissiveIntensity: 0.4 }),
		namako: std(0xffffff, {
			map: canvasTex(96, 96, (g) => {
				g.fillStyle = "#2c3038";
				g.fillRect(0, 0, 96, 96);
				g.strokeStyle = "#cfcabd";
				g.lineWidth = 5;
				for (let i = -96; i <= 96; i += 32) {
					g.beginPath();
					g.moveTo(i, 0);
					g.lineTo(i + 96, 96);
					g.moveTo(i + 96, 0);
					g.lineTo(i, 96);
					g.stroke();
				}
			}),
		}),
		snow: std(0xe8eef8, {
			flatShading: false,
			emissive: 0x8090a8,
			emissiveIntensity: 0.15,
		}),
		leafRed: std(0xb8481c),
		leafGold: std(0xd09030),
		rice: std(0xc9a23c),
		leafy: std(0x5f7a34),
		crop: std(0x9a8a2e),
		soil: std(0x2e2218),
		forest: std(0x15211a),
		grass: std(0x3d4a2a),
		rock: std(0x57544e),
		lily: std(0x4f7a3a),
		cherry: std(0xe58fb8, { emissive: 0xd0608f, emissiveIntensity: 0.3 }),
		cherry2: std(0xf4b4d0, { emissive: 0xd87aa4, emissiveIntensity: 0.3 }),
		maple: std(0xb2461a),
		maple2: std(0xd0651e),
		white: std(0xebe0c8),
		tub: std(0x2c5a66, { roughness: 0.3 }),
		fish: std(0xfe8019, { emissive: 0xfe5a00, emissiveIntensity: 0.4 }),
		pink: std(0xf5b8c8, { emissive: 0xd3869b, emissiveIntensity: 0.25 }),
		paper: new THREE.MeshStandardMaterial({
			color: 0xfbf1c7,
			emissive: 0xffb35c,
			emissiveIntensity: 0,
			roughness: 0.9,
		}),
	};
	const M_GLOW = new THREE.MeshBasicMaterial({ color: 0x000000 }); // lit rooms seen through open walls
	const M_FLAG = std(0xffffff, {
		side: THREE.DoubleSide,
		emissive: 0x8a1a10,
		emissiveIntensity: 0.35,
		map: canvasTex(48, 160, (g) => {
			g.fillStyle = "#a8261c";
			g.fillRect(0, 0, 48, 160);
			g.fillStyle = "#f2dcc0";
			for (let i = 0; i < 5; i++) {
				g.beginPath();
				const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
				g.arc(24 + Math.cos(a) * 8, 34 + Math.sin(a) * 8, 5.4, 0, 7);
				g.fill();
			}
			for (const y of [70, 92, 114]) g.fillRect(17, y, 14, 12);
		}),
	});
	const LANTERN_COLS = [
		new THREE.Color(0xff7018),
		new THREE.Color(0xffa02e),
		new THREE.Color(0xff4a30),
	];

	const HALF = Math.PI / 2;
	// a small round flake with a soft edge: petals, leaves and snow
	const T_FLAKE = radial([
		[0, "rgba(255,255,255,1)"],
		[0.5, "rgba(255,255,255,.95)"],
		[0.8, "rgba(255,255,255,.25)"],
		[1, "rgba(255,255,255,0)"],
	]);
	// snow settles on every upward-facing surface of the outdoor materials; one uniform drives them all
	const SNOW = {
		amount: { value: 0 },
		tint: { value: new THREE.Color(1, 1, 1) },
		mask: { value: null },
	};
	for (const m of [
		M.tile,
		M.tileB,
		M.tileR,
		M.roof,
		M.roofE,
		M.thatch,
		M.thatchD,
		M.shingle,
		M.pine,
		M.forest,
		M.green,
		M.leafy,
		M.maple,
		M.maple2,
		M.cherry,
		M.cherry2,
		M.stone,
		M.stoneD,
		M.stoneL,
		M.rock,
		M.grass,
		M.soil,
		M.crop,
		M.straw,
		M.gold,
	])
		m.onBeforeCompile = (sh) => {
			sh.uniforms.uSnow = SNOW.amount;
			sh.fragmentShader =
				"uniform float uSnow;\n" +
				sh.fragmentShader.replace(
					"#include <normal_fragment_maps>",
					`#include <normal_fragment_maps>
					float up = dot(normal, normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz));
					diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.74, .8, .9), uSnow * .9 * smoothstep(.35, .75, up));`,
				);
		};

	// sway for bamboo, leaves and willow, driven by world position (geometry is baked in world space)
	const windU = { value: 0 };
	[M.bamboo, M.leaf, M.willow].forEach((m) => {
		m.onBeforeCompile = (sh) => {
			sh.uniforms.uWind = windU;
			sh.vertexShader =
				"uniform float uWind;\n" +
				sh.vertexShader.replace(
					"#include <begin_vertex>",
					`#include <begin_vertex>
      float sw = sin(uWind * .7 + position.x * .35 + position.z * .2) * .04 + sin(uWind * 1.9 + position.x * 1.3) * .012;
      float hy = max(position.y, 0.0); transformed.x += sw * hy; transformed.z += sw * .5 * hy;`,
				);
		};
	});

	// additive glow points with per-point size and colour: one draw call for hundreds of lights
	const glowVS = `attribute float aSize; attribute vec3 aCol; varying vec3 vC; uniform float uScale;
void main(){ vC = aCol; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / -mv.z; gl_Position = projectionMatrix * mv; }`;
	const glowFS = `uniform sampler2D map; varying vec3 vC; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * t.rgb * t.a, 1.0); }`;
	const glowMats = [];
	function glowPoints(max, map) {
		const geo = new THREE.BufferGeometry(),
			pos = new Float32Array(max * 3),
			col = new Float32Array(max * 3),
			size = new Float32Array(max);
		geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
		geo.setAttribute("aCol", new THREE.BufferAttribute(col, 3));
		geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
		geo.setDrawRange(0, 0);
		const mat = new THREE.ShaderMaterial({
			uniforms: { map: { value: map }, uScale: { value: 400 } },
			vertexShader: glowVS,
			fragmentShader: glowFS,
			transparent: true,
			depthWrite: false,
			blending: THREE.AdditiveBlending,
		});
		const pts = new THREE.Points(geo, mat);
		pts.frustumCulled = false;
		scene.add(pts);
		glowMats.push(mat);
		const dirty = () => {
			geo.attributes.position.needsUpdate = true;
			geo.attributes.aCol.needsUpdate = true;
			geo.attributes.aSize.needsUpdate = true;
		};
		return { pts, geo, pos, col, size, mat, dirty };
	}

	// every paper lantern in the world: one instanced mesh for bodies + one glow layer
	const LAMP_MAX = 1500,
		lampGeo = new THREE.SphereGeometry(0.105, 10, 8);
	lampGeo.scale(1, 1.25, 1);
	const lampMesh = new THREE.InstancedMesh(
		lampGeo,
		new THREE.MeshBasicMaterial({ color: 0xffffff }),
		LAMP_MAX,
	);
	lampMesh.instanceColor = new THREE.InstancedBufferAttribute(
		new Float32Array(LAMP_MAX * 3),
		3,
	);
	lampMesh.count = 0;
	lampMesh.frustumCulled = false;
	scene.add(lampMesh);
	const LG = glowPoints(LAMP_MAX, T_WARM),
		lamps = [];
	const tmpM = new THREE.Matrix4(),
		tmpC = new THREE.Color(),
		tmpV = new THREE.Vector3();
	function placeLamp(L) {
		const s = L.dead || L.hidden ? 0 : L.size,
			b = L.body === false ? 0 : s;
		tmpM.makeScale(b, b, b).setPosition(L.p);
		lampMesh.setMatrixAt(L.i, tmpM);
		lampMesh.instanceMatrix.needsUpdate = true;
		LG.pos[L.i * 3] = L.p.x;
		LG.pos[L.i * 3 + 1] = L.p.y;
		LG.pos[L.i * 3 + 2] = L.p.z;
		LG.size[L.i] = s * 1.8 * (L.glow || 1);
	}
	function addLamp(
		p,
		col = pick(LANTERN_COLS),
		size = 1,
		th = Math.random() * 0.8,
		o = {},
	) {
		let i = lamps.findIndex((l) => l.dead);
		if (i < 0) i = lamps.length;
		const L = {
			i,
			p: p.clone(),
			col,
			size,
			th,
			ph: Math.random() * 9,
			...o,
		};
		lamps[i] = L;
		lampMesh.count = lamps.length;
		LG.geo.setDrawRange(0, lamps.length);
		placeLamp(L);
		return L;
	}
	function killLamp(L) {
		L.dead = true;
		placeLamp(L);
		LG.col[L.i * 3] = LG.col[L.i * 3 + 1] = LG.col[L.i * 3 + 2] = 0;
	}

	// ---------- layout: map.json in tiles, the scene in the same units centred on the origin ----------
	const layout = createLayout(map);
	const CX = map.dimensions.width / 2,
		CZ = map.dimensions.height / 2;
	const X = (x) => x - CX,
		Z = (y) => y - CZ;
	const at = ([x, y], h = 0) => V(x - CX, h, y - CZ);
	const inWater = (x, z) => layout.inWater(x + CX, z + CZ);
	const inMap = (x, z) => layout.inMap(x + CX, z + CZ);
	const MX0 = -CX,
		MX1 = CX,
		MZ0 = -CZ,
		MZ1 = CZ,
		PX = 36,
		LX = MX1 - MX0,
		LZ = MZ1 - MZ0;
	const landmark = (id) => at(map.landmarks.find((l) => l.id === id).at);
	const PC = landmark("dance_stage"),
		PLAZA = landmark("festival_tower"),
		POND = at(map.pond.center);

	// a smooth line through map points, sampled evenly: the river current and the ferry's course
	function course(points) {
		const c = new THREE.CatmullRomCurve3(
				points.map((p) => at(p)),
				false,
				"catmullrom",
				0.25,
			),
			len = c.getLength(),
			N = 160,
			ps = c.getSpacedPoints(N);
		return {
			len,
			// position and unit direction s units downstream
			at(s) {
				const k = clamp((s / len) * N, 0, N - 0.001),
					i = Math.floor(k),
					a = ps[i],
					b = ps[i + 1],
					t = k - i,
					l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
				return {
					x: lerp(a.x, b.x, t),
					z: lerp(a.z, b.z, t),
					dx: (b.x - a.x) / l,
					dz: (b.z - a.z) / l,
				};
			},
			nearest(x, z) {
				let best = 0,
					bd = 1e9;
				ps.forEach((p, i) => {
					const d = (p.x - x) ** 2 + (p.z - z) ** 2;
					if (d < bd) {
						bd = d;
						best = i;
					}
				});
				return (best / N) * len;
			},
		};
	}
	const flow = course(map.river.flow);

	const plots = map.stalls.map((s, id) => {
		const p = {
			id,
			x: X(s.at[0]),
			z: Z(s.at[1]),
			face: s.face,
			kind: s.kind,
		};
		p.stall = null;
		p.front = V(p.x, 0, p.z + p.face * (p.kind === "cart" ? 0.95 : 1.15));
		return p;
	});

	const stat = new THREE.Group();
	const geoCache = new Map();
	const boxG = (w, h, d) => {
		const k = `b${w},${h},${d}`;
		if (!geoCache.has(k)) geoCache.set(k, new THREE.BoxGeometry(w, h, d));
		return geoCache.get(k);
	};
	const cylG = (r1, r2, h, s = 8) => {
		const k = `c${r1},${r2},${h},${s}`;
		if (!geoCache.has(k))
			geoCache.set(k, new THREE.CylinderGeometry(r1, r2, h, s));
		return geoCache.get(k);
	};
	function add(parent, geo, mat, x = 0, y = 0, z = 0) {
		const m = new THREE.Mesh(geo, mat);
		m.position.set(x, y, z);
		parent.add(m);
		return m;
	}
	const glowSprite = (
		scale,
		map = T_WARM,
		color = 0xffffff,
		opacity = 0.9,
	) => {
		const s = new THREE.Sprite(additive(map, color, opacity));
		s.scale.setScalar(scale);
		return s;
	};
	function beam(parent, a, b, t, mat) {
		// thin box from point a to point b
		const d = b.clone().sub(a),
			m = add(
				parent,
				boxG(t, t, 1),
				mat,
				(a.x + b.x) / 2,
				(a.y + b.y) / 2,
				(a.z + b.z) / 2,
			);
		m.scale.z = d.length();
		m.lookAt(m.position.clone().add(d));
		return m;
	}

	// ---------- ground: one painted texture, plus a second one with the warm light pools ----------
	const gx = (x) => x * PX,
		gz = (y) => y * PX; // map tiles -> texture pixels
	const pools = []; // [x, y, radius, strength] in map tiles, filled while the town is built
	const pool = (x, z, r, a = 0.5) => pools.push([x + CX, z + CZ, r, a]);
	const stonePattern = (g, base, spread, grout, size) => {
		const c = document.createElement("canvas");
		c.width = c.height = 256;
		const q = c.getContext("2d");
		q.fillStyle = grout;
		q.fillRect(0, 0, 256, 256);
		const rows = Math.round(256 / size),
			rh = 256 / rows;
		for (let r = 0; r < rows; r++) {
			let x = -Math.random() * size;
			const x0 = x;
			while (x < 256 + x0 + size) {
				const w = size * rand(0.8, 1.7),
					k = rand(-spread, spread);
				q.fillStyle = `rgb(${base.map((v) => Math.round(v + k)).join(",")})`;
				for (const o of [0, -256]) {
					q.beginPath();
					q.roundRect(x + o + 1, r * rh + 1, w - 2, rh - 2, 3);
					q.fill();
				}
				x += w;
			}
		}
		return g.createPattern(c, "repeat");
	};
	const groundTex = canvasTex(LX * PX, LZ * PX, (g, w, h) => {
		const flag = stonePattern(g, [112, 101, 90], 13, "#38322d", 17),
			plazaP = stonePattern(g, [124, 108, 92], 15, "#3c332c", 20),
			kerb = stonePattern(g, [134, 126, 116], 10, "#4a443e", 12);
		const trace = (pts) => {
			g.beginPath();
			pts.forEach(([x, y], i) =>
				i ? g.lineTo(gx(x), gz(y)) : g.moveTo(gx(x), gz(y)),
			);
		};
		const stroke = (pts, width, style) => {
			trace(pts);
			g.lineWidth = width * PX;
			g.strokeStyle = style;
			g.stroke();
		};
		const disc = ([x, y], r, style) => {
			g.fillStyle = style;
			g.beginPath();
			g.arc(gx(x), gz(y), r * PX, 0, 7);
			g.fill();
		};
		g.lineCap = "butt";
		g.lineJoin = "round";
		g.fillStyle = "#333a24";
		g.fillRect(0, 0, w, h);
		for (let i = 0; i < 420; i++) {
			const x = Math.random() * w,
				y = Math.random() * h,
				r = 20 + Math.random() * 70,
				gr = g.createRadialGradient(x, y, 0, x, y, r);
			gr.addColorStop(
				0,
				pick([
					"rgba(80,98,48,.42)",
					"rgba(58,50,38,.5)",
					"rgba(34,44,26,.5)",
				]),
			);
			gr.addColorStop(1, "rgba(0,0,0,0)");
			g.fillStyle = gr;
			g.fillRect(x - r, y - r, r * 2, r * 2);
		}
		for (let i = 0; i < 16000; i++) {
			g.fillStyle = `rgba(${pick(["126,140,84", "14,16,10", "92,80,60"])},${Math.random() * 0.35})`;
			g.fillRect(
				Math.random() * w,
				Math.random() * h,
				1 + Math.random() * 2,
				1 + Math.random() * 3,
			);
		}
		for (const [x0, y0, x1, y1] of map.gardens) {
			g.fillStyle = "#3d2f20";
			g.fillRect(gx(x0), gz(y0), (x1 - x0) * PX, (y1 - y0) * PX);
		}
		// paving: kerb first, flagstones on top
		const ringPts = (r) =>
			Array.from({ length: 73 }, (_, i) => [
				r.center[0] + Math.cos((i * Math.PI) / 36) * r.radius,
				r.center[1] + Math.sin((i * Math.PI) / 36) * r.radius,
			]);
		const pave = [
			...map.roads.map((r) => [r.points, r.width + 1.5]),
			...map.paths.map((r) => [r.points, r.width]),
			...map.rings.map((r) => [ringPts(r), r.width]),
		];
		pave.forEach(([p, wd]) => stroke(p, wd + 0.22, kerb));
		pave.forEach(([p, wd]) => stroke(p, wd, flag));
		// stone yard in front of every house and stall
		for (const b of map.houses) {
			const [bw, bd] = b.face === "x" ? [...b.size].reverse() : b.size;
			g.fillStyle = flag;
			g.fillRect(
				gx(b.at[0] - bw / 2 - 0.2),
				gz(b.at[1] - bd / 2 - 0.2),
				(bw + (b.face === "x" ? 1.1 : 0.4)) * PX,
				(bd + (b.face === "x" ? 0.4 : 1.1)) * PX,
			);
		}
		for (const s of map.stalls) {
			g.fillStyle = flag;
			g.fillRect(
				gx(s.at[0] - 1.3),
				gz(s.at[1] - 1.0),
				2.6 * PX,
				2.2 * PX,
			);
		}
		// asphalt with a dashed centre line
		for (const r of map.roads) stroke(r.points, r.width + 0.16, "#8b8378");
		for (const r of map.roads) stroke(r.points, r.width, "#41434b");
		g.setLineDash([0.55 * PX, 0.5 * PX]);
		for (const r of map.roads)
			stroke(r.points, 0.07, "rgba(206,196,170,.5)");
		g.setLineDash([]);
		// festival plaza: rings of paving around the tower
		const [plaza, dance] = map.rings;
		disc(plaza.center, plaza.radius + 0.95, kerb);
		disc(plaza.center, plaza.radius + 0.8, plazaP);
		for (const r of [4.0, 3.1, 2.3]) {
			g.lineWidth = 5;
			g.strokeStyle = "rgba(40,32,26,.75)";
			g.beginPath();
			g.arc(gx(plaza.center[0]), gz(plaza.center[1]), r * PX, 0, 7);
			g.stroke();
		}
		disc(dance.center, dance.radius + 0.62, kerb);
		disc(dance.center, dance.radius + 0.5, flag);
		disc(dance.center, dance.radius - 0.45, "#5a4433");
		for (let i = 0; i < 900; i++) {
			const a = Math.random() * 7,
				r = Math.sqrt(Math.random()) * 3.3;
			g.fillStyle = `rgba(${pick(["150,118,88", "30,20,14"])},${Math.random() * 0.3})`;
			g.fillRect(
				gx(dance.center[0] + Math.cos(a) * r),
				gz(dance.center[1] + Math.sin(a) * r),
				3,
				2,
			);
		}
		// pond edge
		g.lineWidth = 0.4 * PX;
		g.strokeStyle = kerb;
		g.beginPath();
		g.arc(
			gx(map.pond.center[0]),
			gz(map.pond.center[1]),
			(map.pond.radius + 0.15) * PX,
			0,
			7,
		);
		g.stroke();
		stroke(map.land.outline.slice(2, -2), 0.7, kerb);
		// soft dark contact under buildings
		g.save();
		g.shadowColor = "rgba(0,0,0,.85)";
		g.shadowBlur = 22;
		g.fillStyle = "#15120f";
		for (const b of [
			...map.houses,
			...map.landmarks.filter((l) => l.size),
		]) {
			const [bw, bd] = b.face === "x" ? [...b.size].reverse() : b.size;
			g.fillRect(
				gx(b.at[0] - bw / 2),
				gz(b.at[1] - bd / 2),
				bw * PX,
				bd * PX,
			);
		}
		g.restore();
		// fallen petals under the cherries
		for (const t of map.trees)
			if (t.kind === "cherry")
				for (let i = 0; i < 160; i++) {
					const a = Math.random() * 7,
						r = Math.sqrt(Math.random()) * 1.9 * t.scale;
					g.fillStyle = `rgba(240,170,205,${rand(0.25, 0.8)})`;
					g.fillRect(
						gx(t.at[0] + Math.cos(a) * r),
						gz(t.at[1] + Math.sin(a) * r),
						3,
						3,
					);
				}
	});
	// where grass grows (white) and where it is paved (dark): drives the seasonal tint and the snow depth
	const maskTex = canvasTex(
		(LX * PX) / 4,
		(LZ * PX) / 4,
		(g, w, h) => {
			const k = PX / 4,
				line = (pts, wd, c) => {
					g.beginPath();
					pts.forEach(([x, y], i) =>
						i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k),
					);
					g.lineWidth = wd * k;
					g.strokeStyle = c;
					g.stroke();
				},
				disc = ([x, y], r, c) => {
					g.fillStyle = c;
					g.beginPath();
					g.arc(x * k, y * k, r * k, 0, 7);
					g.fill();
				};
			g.fillStyle = "#fff";
			g.fillRect(0, 0, w, h);
			g.lineJoin = "round";
			g.filter = "blur(1.5px)";
			for (const r of map.roads) line(r.points, r.width + 1.5, "#5a5a5a");
			for (const r of map.paths) line(r.points, r.width, "#4a4a4a");
			const [plaza, dance, pondR] = map.rings;
			g.lineWidth = pondR.width * k;
			g.strokeStyle = "#4a4a4a";
			g.beginPath();
			g.arc(
				pondR.center[0] * k,
				pondR.center[1] * k,
				pondR.radius * k,
				0,
				7,
			);
			g.stroke();
			disc(plaza.center, plaza.radius + 0.9, "#3c3c3c");
			disc(dance.center, dance.radius + 0.6, "#3c3c3c");
			for (const r of map.roads)
				line(r.points, r.width * 0.85, "#1c1c1c");
			for (let i = 0; i < 900; i++) {
				const v = Math.random() < 0.5 ? 255 : 120;
				g.fillStyle = `rgba(${v},${v},${v},.12)`;
				g.fillRect(Math.random() * w, Math.random() * h, 5, 4);
			}
		},
		false,
	);
	const placeGround = (t) => {
		t.repeat.set(1 / LX, 1 / LZ);
		t.offset.set(-MX0 / LX, MZ1 / LZ);
		return t;
	};
	placeGround(groundTex);
	SNOW.mask.value = maskTex;
	const sideTex = canvasTex(256, 64, (g, w) => {
		g.fillStyle = "#1e1b19";
		g.fillRect(0, 0, w, 64);
		for (let r = 0; r < 2; r++)
			for (let x = r ? -20 : 0; x < w; x += 40) {
				const c = 70 + Math.random() * 26;
				g.fillStyle = `rgb(${c},${c - 4},${c - 8})`;
				g.beginPath();
				g.roundRect(x + 2, r * 32 + 2, 36, 28, 5);
				g.fill();
			}
	});
	sideTex.wrapS = sideTex.wrapT = THREE.RepeatWrapping;
	sideTex.repeat.set(0.5, 1.1);
	const groundMat = new THREE.MeshStandardMaterial({
		map: groundTex,
		roughness: 0.95,
		emissive: 0xffffff,
		emissiveIntensity: 0,
	});
	groundMat.onBeforeCompile = (sh) => {
		sh.uniforms.uSnow = SNOW.amount;
		sh.uniforms.uTint = SNOW.tint;
		sh.uniforms.uMask = SNOW.mask;
		sh.fragmentShader =
			"uniform float uSnow; uniform vec3 uTint; uniform sampler2D uMask;\n" +
			sh.fragmentShader
				.replace(
					"#include <map_fragment>",
					`#include <map_fragment>
					float mk = texture2D(uMask, vMapUv).r;
					diffuseColor.rgb *= mix(vec3(1.), uTint, mk);
					diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.6, .67, .78), uSnow * clamp(mk * .95, 0., .92));`,
				)
				.replace(
					"#include <emissivemap_fragment>",
					`#include <emissivemap_fragment>
					totalEmissiveRadiance *= 1. + uSnow * mk * 2.2;`,
				);
	};
	const sideMat = new THREE.MeshStandardMaterial({
		map: sideTex,
		roughness: 0.9,
	});
	// earcut can leave zero-area slivers in extruded caps; their normals come out (0,0,0) and normalize() of
	// that is NaN in the shader, which bloom smears into a square blob if rounding lets a sliver cover a pixel
	function fixZeroNormals(geo) {
		const n = geo.attributes.normal;
		for (let i = 0; i < n.count; i++)
			if (n.getX(i) ** 2 + n.getY(i) ** 2 + n.getZ(i) ** 2 < 1e-12)
				n.setXYZ(i, 0, 1, 0);
		return geo;
	}
	{
		const shape = new THREE.Shape(
			map.land.outline.map(([x, y]) => new THREE.Vector2(X(x), -Z(y))),
		);
		const hole = new THREE.Path();
		hole.absarc(POND.x, -POND.z, map.pond.radius, 0, Math.PI * 2, true);
		shape.holes.push(hole);
		const geo = new THREE.ExtrudeGeometry(shape, {
			depth: 0.9,
			bevelEnabled: false,
			curveSegments: 40,
		});
		geo.rotateX(-Math.PI / 2);
		geo.translate(0, -0.9, 0);
		scene.add(new THREE.Mesh(fixZeroNormals(geo), [groundMat, sideMat]));
		// the block the city stands on: closes the open water at the edge of the map
		add(
			scene,
			new THREE.BoxGeometry(LX - 0.04, 0.9, LZ - 0.04),
			std(0x10191d),
			0,
			-0.98,
			0,
		);
		add(
			scene,
			new THREE.BoxGeometry(LX + 0.5, 0.5, LZ + 0.5),
			M.stoneD,
			0,
			-1.6,
			0,
		);
		add(
			stat,
			boxG(0.3, 0.5, 45 - 16.2),
			M.stoneD,
			MX1 + 0.05,
			-0.62,
			Z((45 + 16.2) / 2),
		);
		add(stat, boxG(5, 0.5, 0.3), M.stoneD, X(46.5), -0.62, MZ1 + 0.05);
	}

	const waterNormal = (() => {
		const S = 256,
			c = document.createElement("canvas");
		c.width = c.height = S;
		const g = c.getContext("2d"),
			img = g.createImageData(S, S),
			w = (Math.PI * 2) / S;
		const hgt = (x, y) =>
			0.5 * Math.sin(4 * w * x) +
			0.3 * Math.sin(3 * w * (x + y)) +
			0.25 * Math.sin(5 * w * (y - 2 * x)) +
			0.4 * Math.sin(6 * w * y) +
			0.2 * Math.sin(7 * w * (2 * y + x));
		for (let y = 0; y < S; y++)
			for (let x = 0; x < S; x++) {
				const nx = hgt(x - 1, y) - hgt(x + 1, y),
					ny = hgt(x, y - 1) - hgt(x, y + 1),
					nz = 0.35,
					l = Math.hypot(nx, ny, nz),
					i = (y * S + x) * 4;
				img.data[i] = ((nx / l) * 0.5 + 0.5) * 255;
				img.data[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
				img.data[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
				img.data[i + 3] = 255;
			}
		g.putImageData(img, 0, 0);
		const t = new THREE.CanvasTexture(c);
		t.wrapS = t.wrapT = THREE.RepeatWrapping;
		t.repeat.set(9, 8);
		return t;
	})();
	const water = new THREE.Mesh(
		new THREE.PlaneGeometry(LX - 0.05, LZ - 0.05),
		new THREE.MeshStandardMaterial({
			color: 0x24575a,
			roughness: 0.8,
			metalness: 0,
			normalMap: waterNormal,
			normalScale: new THREE.Vector2(0.07, 0.07),
			emissive: 0x0a2430,
			emissiveIntensity: 0.55,
		}),
	);
	water.rotation.x = -Math.PI / 2;
	water.position.y = -0.5;
	scene.add(water);
	const flowTex = canvasTex(256, 64, (g, w, h) => {
		for (let i = 0; i < 46; i++) {
			const y = Math.random() * h,
				x = Math.random() * w,
				l = 20 + Math.random() * 70;
			g.strokeStyle = `rgba(205,222,215,${0.15 + Math.random() * 0.4})`;
			g.lineWidth = 1 + Math.random();
			for (const o of [0, -w]) {
				g.beginPath();
				g.moveTo(x + o, y);
				g.lineTo(x + o + l, y);
				g.stroke();
			}
		}
	});
	flowTex.wrapS = flowTex.wrapT = THREE.RepeatWrapping;
	const flowMat = new THREE.MeshBasicMaterial({
		map: flowTex,
		transparent: true,
		opacity: 0.16,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
	});
	{
		// streaks that drift along the current
		const N = 90,
			pos = [],
			uv = [],
			idx = [];
		for (let i = 0; i <= N; i++) {
			const s = (flow.len * i) / N,
				p = flow.at(s),
				hw = 1.5 + 0.7 * smooth(14, 22, s);
			pos.push(
				p.x + p.dz * hw,
				-0.46,
				p.z - p.dx * hw,
				p.x - p.dz * hw,
				-0.46,
				p.z + p.dx * hw,
			);
			uv.push(-s / 6, 0, -s / 6, 1);
			if (i < N) {
				const a = i * 2;
				idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
			}
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
		g.setIndex(idx);
		flowMat.side = THREE.DoubleSide;
		scene.add(new THREE.Mesh(g, flowMat));
	}
	// lily pads
	for (const [x, y, n] of [
		[9, 25.6, 9],
		[12.4, 26.3, 6],
		[13.6, 20.6, 5],
		[46.4, 21, 8],
		[45.2, 29.4, 7],
		[46.2, 41.6, 9],
		[34.6, 18.5, 5],
	])
		for (let i = 0; i < n; i++) {
			const r = rand(0.12, 0.24),
				lx = x + rand(-0.9, 0.9),
				ly = y + rand(-0.6, 0.6);
			if (layout.inWater(lx, ly))
				add(
					stat,
					cylG(1, 1, 0.02, 10),
					M.lily,
					X(lx),
					-0.46,
					Z(ly),
				).scale.set(r, 1, r);
		}

	// street poles with zig-zag lantern strings
	const strLines = [];
	function lanternString(a, b, n, sag, size = 0.85, hang = 0.2) {
		for (let k = 0; k < 20; k++) {
			const f = (t) =>
				V(
					lerp(a.x, b.x, t),
					lerp(a.y, b.y, t) - sag * 4 * t * (1 - t),
					lerp(a.z, b.z, t),
				);
			strLines.push(f(k / 20), f((k + 1) / 20));
		}
		for (let k = 0; k < n; k++) {
			const t = (k + 0.5) / n;
			addLamp(
				V(
					lerp(a.x, b.x, t),
					lerp(a.y, b.y, t) - sag * 4 * t * (1 - t) - hang,
					lerp(a.z, b.z, t),
				),
				undefined,
				size,
				clamp((a.x - MX0) / LX, 0, 1) * 0.8,
			);
		}
	}
	const poleTop = (x, z, h = 2.4) => {
		add(stat, cylG(0.05, 0.065, h, 6), M.woodD, x, h / 2, z);
		add(stat, boxG(0.16, 0.06, 0.16), M.dark, x, h + 0.02, z);
		return V(x, h - 0.05, z);
	};
	// lamp post with two hanging lanterns, as on the roads
	function lampPost(x, z) {
		add(stat, cylG(0.04, 0.06, 2.1, 6), M.dark, x, 1.05, z);
		add(stat, boxG(0.16, 0.12, 0.16), M.dark, x, 0.06, z);
		add(stat, boxG(0.62, 0.04, 0.04), M.dark, x, 2.02, z);
		for (const s of [-0.26, 0.26])
			addLamp(V(x + s, 1.84, z), LANTERN_COLS[1], 0.95, rand(0.1, 0.5), {
				glow: 0.8,
			});
		pool(x, z, 2.1, 0.55);
	}
	map.lampPosts.forEach(([x, y]) => lampPost(X(x), Z(y)));

	// lantern strings over Market Street and the south walk
	{
		const zig = (xs, y, w, h) => {
			const ps = xs.map((x, i) =>
				poleTop(X(x), Z(y + (i % 2 ? w : -w)), h),
			);
			for (let i = 0; i < ps.length - 1; i++)
				lanternString(ps[i], ps[i + 1], 7, 0.45);
		};
		zig([9.6, 12.9, 16.2, 19.5], 11, 1.25, 2.5);
		zig([24.2, 27.4, 30.9, 34.2, 37.6], 11, 1.25, 2.5);
		zig([27.8, 31.2, 34.4, 38.6], 42.8, 0.95, 2.3);
		for (let x = 9; x < 39; x += 2.6) pool(X(x), Z(11), 2.4, 0.32);
	}

	// ---------- bridges ----------
	function bridge(b) {
		const L = b.to - b.from,
			w = b.width,
			g = new THREE.Group(),
			deckG = new THREE.Group();
		// built along local z from 0 to L, then turned onto the map axis
		if (b.axis === "y") g.position.set(X(b.at), 0, Z(b.from));
		else {
			g.position.set(X(b.from), 0, Z(b.at));
			g.rotation.y = Math.PI / 2;
		}
		deckG.position.copy(g.position);
		deckG.rotation.copy(g.rotation);
		stat.add(g);
		scene.add(deckG);
		g.updateMatrixWorld(true);
		const y = (z) => layout.deck(b, b.from + z),
			top = [],
			bot = [],
			sh = new THREE.Shape();
		for (let z = -0.3; z <= L + 0.3 + 1e-6; z += 0.15) {
			top.push([-z, y(z) + 0.08]);
			bot.push([-z, y(z) - 0.16]);
		}
		sh.moveTo(...top[0]);
		top.slice(1).forEach((p) => sh.lineTo(...p));
		bot.reverse().forEach((p) => sh.lineTo(...p));
		sh.closePath();
		const geo = new THREE.ExtrudeGeometry(sh, {
			depth: w,
			bevelEnabled: false,
		});
		geo.rotateY(Math.PI / 2);
		geo.translate(-w / 2, 0, 0);
		deckG.add(new THREE.Mesh(fixZeroNormals(geo), [M.red, M.woodL]));
		for (const sx of [-1, 1]) {
			const x = sx * (w / 2 - 0.05),
				posts = [],
				n = Math.max(4, Math.round((L + 0.5) / 0.46));
			for (let i = 0; i <= n; i++) {
				const z = -0.25 + ((L + 0.5) * i) / n,
					py = y(z) + 0.08;
				add(g, boxG(0.09, 0.56, 0.09), M.red, x, py + 0.28, z);
				posts.push(V(x, py + 0.56, z));
			}
			for (let i = 0; i < n; i++) {
				const p = posts[i],
					q = posts[i + 1];
				for (const [dy, t] of [
					[0, 0.09],
					[-0.24, 0.05],
				]) {
					// local-space beam: the group is rotated, so lookAt can't be used here
					const d = q.clone().sub(p),
						m = add(
							g,
							boxG(t, t, 1),
							M.red,
							x,
							(p.y + q.y) / 2 + dy,
							(p.z + q.z) / 2,
						);
					m.scale.z = d.length() + 0.02;
					m.rotation.x = -Math.atan2(d.y, d.z);
				}
			}
			for (const p of [posts[0], posts[n]]) {
				add(g, boxG(0.16, 0.72, 0.16), M.red, p.x, p.y - 0.2, p.z);
				add(
					g,
					new THREE.SphereGeometry(0.1, 8, 6),
					M.gold,
					p.x,
					p.y + 0.22,
					p.z,
				);
				const l = g.localToWorld(V(p.x + sx * 0.28, p.y - 0.12, p.z));
				add(
					g,
					boxG(0.2, 0.5, 0.2),
					M.stoneD,
					p.x + sx * 0.28,
					0.25,
					p.z,
				);
				addLamp(l.setY(0.66), LANTERN_COLS[1], 1.05, 0.2);
				pool(l.x, l.z, 1.8, 0.6);
			}
		}
		for (const z of [L * 0.3, L * 0.7])
			for (const sx of [-1, 1])
				add(g, cylG(0.09, 0.09, 1.1, 8), M.redW, sx * w * 0.4, -0.3, z);
	}
	map.bridges.forEach(bridge);

	// ---------- docks ----------
	for (const {
		rect: [x0, y0, x1, y1],
	} of map.docks) {
		const w = x1 - x0,
			d = y1 - y0,
			n = Math.round(w / 0.3);
		for (let i = 0; i < n; i++)
			add(
				stat,
				boxG(w / n - 0.03, 0.08, d),
				i % 3 ? M.wood : M.woodL,
				X(x0 + (w / n) * (i + 0.5)),
				-0.045,
				Z((y0 + y1) / 2),
			);
		for (const x of [x0 + 0.9, x1 - 0.1])
			for (const y of [y0 + 0.1, (y0 + y1) / 2, y1 - 0.1])
				add(stat, cylG(0.08, 0.08, 1.1, 6), M.woodD, X(x), -0.4, Z(y));
		for (const y of [y0 + 0.15, y1 - 0.15]) {
			add(
				stat,
				cylG(0.045, 0.05, 1.5, 6),
				M.woodD,
				X(x1 - 0.12),
				0.7,
				Z(y),
			);
			addLamp(V(X(x1 - 0.12), 1.56, Z(y)), LANTERN_COLS[1], 1.15, 0.1);
			pool(X(x1 - 0.5), Z(y), 1.8, 0.5);
		}
	}

	// ---------- buildings, shrine, festival grounds, nature ----------
	function facadeTex(kind, noren) {
		const W = 256,
			H = kind === 1 ? 120 : 88;
		const draw = (g, glow) => {
			const c = (base, lit) => (glow ? lit || "#000" : base);
			g.fillStyle = c("#2a1d15");
			g.fillRect(0, 0, W, H);
			if (kind === 1) {
				g.fillStyle = c("#d9b77a", "#ffcf8a");
				g.fillRect(14, 18, 132, 84);
				g.fillRect(168, 18, 74, 84);
				g.fillStyle = c("#2a1d15");
				for (let x = 14; x < 146; x += 6) g.fillRect(x, 18, 3, 84);
				g.fillRect(14, 56, 132, 3);
				g.fillStyle = c(noren);
				for (let i = 0; i < 3; i++)
					g.fillRect(170 + i * 24, 18, 22, 42);
				g.fillStyle = c("rgba(235,219,178,.85)");
				g.beginPath();
				g.arc(205, 36, 7, 0, 7);
				g.fill();
				g.fillStyle = c("#1a120d");
				g.fillRect(0, 102, W, 18);
				g.fillRect(0, 0, 10, H);
				g.fillRect(W - 10, 0, 10, H);
				g.fillRect(150, 0, 14, H);
			} else if (kind === 3) {
				// paper screens and a wooden door
				g.fillStyle = c(noren || "#3a2a20");
				g.fillRect(0, 0, W, H);
				for (const [x, w] of [
					[14, 70],
					[172, 70],
				]) {
					g.fillStyle = c("#d8c8a0", "#ffc680");
					g.fillRect(x, 16, w, 56);
					g.fillStyle = c("#2a1d15");
					for (let q = x; q <= x + w; q += 17.5)
						g.fillRect(q - 1, 16, 2.5, 56);
					for (let q = 16; q <= 72; q += 14)
						g.fillRect(x, q - 1, w, 2.5);
				}
				g.fillStyle = c("#6a4a30", "#5a2c0c");
				g.fillRect(100, 12, 56, 76);
				g.fillStyle = c("#2a1d15");
				g.fillRect(127, 12, 3, 76);
			} else {
				g.fillStyle = c("#cdbb98");
				g.fillRect(0, 0, W, H);
				g.fillStyle = c("#caa068", "#ffb860");
				g.fillRect(40, 20, 176, 46);
				g.fillStyle = c("#e8dcc0");
				for (let x = 40; x < 216; x += 11) g.fillRect(x, 20, 5, 46);
				g.fillStyle = c("#2a1d15");
				g.fillRect(0, 0, W, 6);
				g.fillRect(0, 0, 8, H);
				g.fillRect(W - 8, 0, 8, H);
			}
		};
		const map = canvasTex(W, H, (g) => draw(g, false)),
			em = canvasTex(W, H, (g) => draw(g, true));
		return new THREE.MeshStandardMaterial({
			map,
			emissiveMap: em,
			emissive: 0xffd095,
			emissiveIntensity: 0,
			roughness: 0.9,
		});
	}
	const FAC1 = ["#2c4a5a", "#8a2a1c", "#3f5a3a", "#5a3a6a", "#b07a2a"].map(
			(n) => facadeTex(1, n),
		),
		FAC2 = [facadeTex(2), facadeTex(2)];
	const FAC3 = [facadeTex(3), facadeTex(3, "#6a3a2a")];
	const facades = [...FAC1, ...FAC2, ...FAC3];
	const kohaku = std(0xffffff, {
		map: canvasTex(128, 32, (g) => {
			for (let i = 0; i < 8; i++) {
				g.fillStyle = i % 2 ? "#ebe0c8" : "#b3261e";
				g.fillRect(i * 16, 0, 16, 32);
			}
		}),
	});
	function prismRoof(len, depth, h) {
		const g = new THREE.CylinderGeometry(1, 1, len, 3, 1);
		g.rotateZ(Math.PI / 2);
		g.rotateX(-Math.PI / 2);
		g.scale(1, h / 1.5, depth / 1.732);
		return g;
	}

	// four-sided hipped roof with a flared eave
	function hipRoof(g, w, d, h, y, over = 0.5, top = 0.28, mat = M.tile) {
		for (const [k, hh, yy] of [
			[1, h * 0.34, y],
			[0.74, h * 0.66, y + h * 0.34],
		]) {
			const rTop = k === 1 ? 0.74 : top * 0.74,
				geo = new THREE.CylinderGeometry(
					rTop * Math.SQRT1_2,
					k * Math.SQRT1_2,
					1,
					4,
					1,
				);
			geo.rotateY(Math.PI / 4);
			geo.scale(w + over * 2, hh, d + over * 2);
			add(g, geo, mat, 0, yy + hh / 2, 0);
		}
		add(
			g,
			boxG(w + over * 2 + 0.06, 0.07, d + over * 2 + 0.06),
			M.roof,
			0,
			y,
			0,
		);
	}

	// ---------- houses: ten styles that share walls, windows and roofs ----------
	const smokes = []; // chimneys and fires: [world position, strength, season or null]
	function house(
		{ at: p, size: [w, d], face, style = "machiya" },
		v,
		grand = false,
	) {
		const g = new THREE.Group();
		g.position.copy(at(p));
		if (face === "x") g.rotation.y = Math.PI / 2;
		stat.add(g);
		g.updateMatrixWorld(true);
		const side = face === "x" ? -1 : 1, // the gable end the camera sees
			front = d / 2,
			tile = [M.tile, M.tileB, M.tile, M.tileR][v % 4],
			plaster = [M.plaster, M.ochre, M.plaster, M.white, M.clay][v % 5];
		const win = (mat, ww, hh, x, y, z, ry = 0) => {
			add(g, new THREE.PlaneGeometry(ww, hh), mat, x, y, z).rotation.y =
				ry;
		};
		const sideWin = (mat, ww, hh, x, y, z = 0) =>
			win(mat, ww, hh, side * x, y, z, (side * Math.PI) / 2);
		const gableRoof = (ww, dd, h, y, mat = tile, z = 0, turned = false) => {
			const len = turned ? dd : ww,
				dep = turned ? ww : dd,
				r = add(g, prismRoof(len, dep, h), mat, 0, y + h / 3, z),
				top = add(
					g,
					boxG(len + 0.1, 0.11, 0.18),
					M.roof,
					0,
					y + h + 0.02,
					z,
				);
			if (turned) r.rotation.y = top.rotation.y = Math.PI / 2;
		};
		const eave = (y, out = 1.0, mat = tile) => {
			add(
				g,
				boxG(w + 0.7, 0.08, out),
				mat,
				0,
				y,
				front + out * 0.28,
			).rotation.x = 0.4;
			add(
				g,
				boxG(0.8, 0.08, d + 0.5),
				mat,
				side * (w / 2 + 0.22),
				y,
				0.05,
			).rotation.z = -side * 0.4;
		};
		const eaveLamps = (
			n,
			y = 1.32,
			z = front + 0.5,
			col = null,
			size = 0.72,
		) => {
			for (let i = 0; i < n; i++)
				addLamp(
					g.localToWorld(V(-w / 2 + (w * (i + 0.5)) / n, y, z)),
					col || LANTERN_COLS[i % 4 === 1 ? v % 3 : 1],
					size,
					0.15 + Math.random() * 0.5,
					{ glow: 0.75 },
				);
		};
		const barrel = (x, y, z, s = 1) => {
			add(
				g,
				cylG(0.2 * s, 0.18 * s, 0.36 * s, 10),
				M.straw,
				x,
				y + 0.18 * s,
				z,
			);
			add(
				g,
				cylG(0.21 * s, 0.21 * s, 0.05 * s, 10),
				M.woodD,
				x,
				y + 0.27 * s,
				z,
			);
		};
		const potted = () => {
			add(
				g,
				cylG(0.15, 0.11, 0.24, 8),
				M.stoneD,
				-w / 2 + 0.2,
				0.26,
				front + 0.28,
			);
			add(
				g,
				new THREE.IcosahedronGeometry(0.22, 0),
				M.green,
				-w / 2 + 0.2,
				0.54,
				front + 0.28,
			);
		};
		const seat = () => {
			add(g, boxG(0.8, 0.05, 0.22), M.woodL, w * 0.22, 0.4, front + 0.3);
			add(g, boxG(0.7, 0.24, 0.1), M.woodD, w * 0.22, 0.26, front + 0.3);
		};
		const spill = (r = 3, a = 0.9) => {
			const q = g.localToWorld(V(0, 0, front + 0.7)),
				e = g.localToWorld(V(side * (w / 2 + 0.5), 0, 0));
			pool(q.x, q.z, r, a);
			pool(e.x, e.z, 1.7, a * 0.5);
		};
		const groundFloor = (H1, f = FAC1[v % FAC1.length], wall = M.woodD) => {
			add(g, boxG(w, H1, d), wall, 0, 0.14 + H1 / 2, 0);
			win(f, w - 0.1, H1 - 0.08, 0, 0.14 + H1 / 2, front + 0.01);
			sideWin(
				grand ? FAC1[(v + 1) % FAC1.length] : FAC2[v % 2],
				d - 0.3,
				H1 * (grand ? 0.94 : 0.62),
				w / 2 + 0.01,
				0.2 + H1 / 2,
			);
		};
		add(g, boxG(w + 0.3, 0.14, d + 0.5), M.stone, 0, 0.07, 0.1);

		if (style === "kura") {
			// fireproof storehouse: thick white walls, dark lattice base, small shuttered windows
			const ww = w - 0.5,
				dd = d - 0.2;
			add(g, boxG(ww + 0.06, 0.95, dd + 0.06), M.namako, 0, 0.6, 0);
			add(g, boxG(ww, 1.5, dd), M.white, 0, 1.8, 0);
			add(g, boxG(ww + 0.16, 0.16, dd + 0.16), M.white, 0, 2.5, 0);
			add(g, boxG(0.8, 1.15, 0.1), M.dark, 0, 0.7, dd / 2 + 0.06);
			win(M_GLOW, 0.46, 0.9, 0, 0.66, dd / 2 + 0.12);
			for (const x of [-ww * 0.28, ww * 0.28]) {
				add(g, boxG(0.5, 0.46, 0.06), M.dark, x, 1.9, dd / 2 + 0.03);
				win(FAC2[0], 0.34, 0.3, x, 1.9, dd / 2 + 0.07);
			}
			add(
				g,
				boxG(0.06, 0.46, 0.5),
				M.dark,
				side * (ww / 2 + 0.03),
				1.9,
				0,
			);
			sideWin(FAC2[1], 0.34, 0.3, ww / 2 + 0.07, 1.9);
			gableRoof(ww + 0.5, dd + 0.6, 0.95, 2.62, M.tile);
			barrel(ww / 2 - 0.25, 0.14, dd / 2 + 0.35);
			eaveLamps(1, 1.55, dd / 2 + 0.36, LANTERN_COLS[1], 0.95);
			spill(2, 0.55);
		} else if (style === "thatch") {
			// farmhouse: low walls under a steep thatched roof with crossed ridge logs
			groundFloor(1.15, FAC3[v % 2], M.clay);
			const h = 1.9;
			const r = add(
				g,
				prismRoof(w + 0.6, d + 1.3, h),
				M.thatch,
				0,
				1.2 + h / 3,
				0,
			);
			r.scale.y = 1.02;
			add(g, boxG(w + 0.75, 0.16, 0.3), M.thatchD, 0, 1.2 + h, 0);
			for (let x = -w / 2; x <= w / 2 + 0.01; x += w / 4)
				for (const a of [-0.7, 0.7])
					add(
						g,
						boxG(0.07, 0.62, 0.07),
						M.woodD,
						x,
						1.3 + h,
						0,
					).rotation.x = a;
			add(g, boxG(w - 0.2, 0.1, 0.5), M.woodL, 0, 0.3, front + 0.22);
			for (let i = 0; i < 4; i++)
				add(
					g,
					cylG(0.07, 0.07, 0.6, 6),
					M.wood,
					side * (w / 2 + 0.12),
					0.22 + (i >> 1) * 0.14,
					-0.3 + (i % 2) * 0.15,
				).rotation.x = HALF;
			eaveLamps(2, 1.12, front + 0.62, LANTERN_COLS[1], 0.7);
			smokes.push([g.localToWorld(V(w * 0.2, 1.25 + h, 0)), 0.7, null]);
			spill(2.3, 0.6);
		} else if (style === "estate") {
			// single-storey residence: wide veranda, paper screens, hipped roof
			groundFloor(1.3, FAC3[v % 2], plaster);
			add(g, boxG(w + 0.2, 0.1, 0.6), M.woodL, 0, 0.34, front + 0.3);
			for (let i = 0; i <= 4; i++)
				add(
					g,
					boxG(0.08, 1.25, 0.08),
					M.woodD,
					-w / 2 + (w * i) / 4,
					0.78,
					front + 0.52,
				);
			hipRoof(
				g,
				w,
				d + 0.5,
				1.15,
				1.46,
				0.5,
				0.5,
				v % 2 ? M.tileB : M.tile,
			);
			add(g, boxG(w * 0.62, 0.12, 0.2), M.roof, 0, 2.66, 0);
			eaveLamps(2, 1.2, front + 0.7);
			potted();
			spill(2.6, 0.8);
		} else if (style === "ryokan") {
			// inn: three storeys, red balcony rails, a lantern on every floor
			groundFloor(1.45);
			eave(1.72);
			let y = 1.75;
			for (const [k, ww, dd] of [
				[0, w - 0.2, d - 0.4],
				[1, w - 0.6, d - 0.8],
			]) {
				add(g, boxG(ww, 1.05, dd), plaster, 0, y + 0.52, -0.1);
				win(FAC2[k], ww - 0.3, 0.84, 0, y + 0.52, dd / 2 - 0.09);
				sideWin(
					FAC2[1 - k],
					dd - 0.4,
					0.8,
					ww / 2 + 0.01,
					y + 0.52,
					-0.1,
				);
				add(
					g,
					boxG(ww + 0.3, 0.06, 0.34),
					M.woodL,
					0,
					y + 0.06,
					dd / 2 + 0.06,
				);
				add(
					g,
					boxG(ww + 0.3, 0.05, 0.05),
					M.red,
					0,
					y + 0.38,
					dd / 2 + 0.21,
				);
				for (let i = 0; i <= 6; i++)
					add(
						g,
						boxG(0.04, 0.32, 0.04),
						M.red,
						-ww / 2 - 0.12 + ((ww + 0.24) * i) / 6,
						y + 0.22,
						dd / 2 + 0.21,
					);
				for (const x of [-ww * 0.3, ww * 0.3])
					addLamp(
						g.localToWorld(V(x, y + 0.82, dd / 2 + 0.28)),
						LANTERN_COLS[k ? 2 : 0],
						0.7,
						0.2 + k * 0.1,
						{ glow: 0.7 },
					);
				y += 1.05;
				if (!k) {
					hipRoof(g, ww, dd, 0.34, y, 0.42, 0.95, tile);
					y += 0.24;
				}
			}
			hipRoof(g, w - 0.6, d - 0.8, 1.0, y, 0.5, 0.45, tile);
			eaveLamps(4);
			seat();
			spill();
		} else if (style === "bathhouse") {
			// sento: curved gable over the door, blue noren, tall brick chimney
			groundFloor(1.5, FAC1[0], M.woodD);
			add(g, boxG(w - 0.3, 0.7, d - 0.3), M.white, 0, 1.95, -0.1);
			win(FAC2[0], w - 0.9, 0.46, 0, 2.0, d / 2 - 0.24);
			eave(1.66, 0.9, M.tileB);
			gableRoof(w + 0.7, d + 0.5, 1.25, 2.3, M.tileB, -0.1);
			const arch = new THREE.TorusGeometry(0.62, 0.12, 6, 16, Math.PI);
			arch.scale(1.25, 0.7, 2.4);
			add(g, arch, M.tileB, 0, 1.62, front + 0.5);
			add(g, boxG(1.3, 0.1, 0.5), M.woodL, 0, 1.6, front + 0.45);
			for (const x of [-0.7, 0.7])
				add(g, boxG(0.1, 1.5, 0.1), M.woodD, x, 0.8, front + 0.62);
			add(g, cylG(0.17, 0.24, 3.4, 10), M.brick, -w * 0.3, 3.3, -d * 0.3);
			add(g, cylG(0.22, 0.2, 0.14, 10), M.dark, -w * 0.3, 5.0, -d * 0.3);
			smokes.push([
				g.localToWorld(V(-w * 0.3, 5.1, -d * 0.3)),
				1.5,
				null,
			]);
			eaveLamps(2, 1.3, front + 0.78, LANTERN_COLS[1], 1);
			spill();
		} else if (style === "brewery") {
			// sake brewery: board walls, stones holding a shingle roof, cedar ball and barrels
			groundFloor(1.45, FAC1[2], M.wood);
			for (let i = 0; i < 7; i++)
				add(
					g,
					boxG(0.05, 1.4, 0.04),
					M.woodD,
					side * (w / 2 + 0.02),
					0.85,
					-d / 2 + (d * (i + 0.5)) / 7,
				);
			const h = 0.8;
			gableRoof(w + 0.9, d + 1.0, h, 1.55, M.shingle);
			for (let i = 0; i < 6; i++)
				for (const k of [0.3, 0.7])
					add(
						g,
						new THREE.IcosahedronGeometry(0.1, 0),
						M.stoneL,
						-w / 2 + (w * (i + 0.5)) / 6,
						1.62 + h * k,
						(d / 2 + 0.5) * (1 - k) + 0.04,
					);
			add(
				g,
				new THREE.IcosahedronGeometry(0.24, 1),
				M.leafy,
				0,
				1.34,
				front + 0.5,
			);
			for (const [x, y, z] of [
				[w / 2 - 0.1, 0.14, 0.5],
				[w / 2 - 0.55, 0.14, 0.5],
				[w / 2 - 0.32, 0.5, 0.5],
				[-w / 2 + 0.2, 0.14, 0.45],
			])
				barrel(x, y, front + z, 1);
			eaveLamps(2, 1.3, front + 0.55, LANTERN_COLS[0], 0.95);
			spill(2.6, 0.75);
		} else if (style === "workshop") {
			// open-front workshop: glowing forge inside, tools on the wall
			add(g, boxG(w, 1.4, 0.12), M.woodD, 0, 0.84, -d / 2 + 0.06);
			for (const s of [-1, 1])
				add(
					g,
					boxG(0.12, 1.4, d),
					M.woodD,
					s * (w / 2 - 0.06),
					0.84,
					0,
				);
			win(M_GLOW, w - 0.3, 1.2, 0, 0.8, -d / 2 + 0.14);
			for (const x of [-w / 2 + 0.08, 0, w / 2 - 0.08])
				add(g, boxG(0.12, 1.4, 0.12), M.wood, x, 0.84, front - 0.06);
			add(g, boxG(0.9, 0.5, 0.5), M.brick, -w * 0.22, 0.4, -0.2);
			add(g, boxG(0.6, 0.06, 0.3), M_GLOW, -w * 0.22, 0.67, -0.2);
			add(g, boxG(1.0, 0.07, 0.44), M.woodL, w * 0.22, 0.6, front - 0.5);
			add(g, boxG(w * 0.94, 0.34, 0.04), M.noren, 0, 1.36, front + 0.02);
			gableRoof(w + 0.6, d + 0.8, 0.95, 1.55, M.tileR, 0, true);
			add(g, boxG(0.34, 0.6, 0.34), M.brick, -w * 0.22, 2.35, -0.3);
			smokes.push([g.localToWorld(V(-w * 0.22, 2.7, -0.3)), 1, null]);
			eaveLamps(2, 1.2, front + 0.4, LANTERN_COLS[0], 0.8);
			spill(2.6, 0.9);
		} else {
			// townhouses: the plain one, one with its gable to the street, and the red-lantern pub
			const pub = style === "izakaya",
				turned = style === "gable";
			groundFloor(1.5, pub ? FAC1[1] : undefined);
			eave(1.78, 1.0, pub ? M.tileR : tile);
			add(
				g,
				boxG(w - 0.2, 1.05, d - 0.4),
				pub ? M.woodD : plaster,
				0,
				2.24,
				-0.15,
			);
			for (const x of [-w / 2 + 0.14, 0, w / 2 - 0.14])
				add(g, boxG(0.1, 1.05, 0.06), M.woodD, x, 2.24, d / 2 - 0.33);
			win(FAC2[v % 2], w - 0.5, 0.86, 0, 2.24, d / 2 - 0.34);
			sideWin(FAC2[(v + 1) % 2], d - 0.9, 0.8, w / 2 - 0.09, 2.24, -0.15);
			gableRoof(
				w + (turned ? 0.6 : 0.8),
				d + (turned ? 0.5 : 0.6),
				turned ? 1.3 : 1.15,
				2.76,
				pub ? M.tileR : tile,
				-0.15,
				turned,
			);
			if (turned) {
				// plaster triangle and beam in the street-side gable
				const s = new THREE.Shape();
				s.moveTo(-w / 2 + 0.15, 0);
				s.lineTo(w / 2 - 0.15, 0);
				s.lineTo(0, 0.95);
				add(
					g,
					new THREE.ShapeGeometry(s),
					plaster,
					0,
					2.82,
					d / 2 + 0.12,
				);
				add(g, boxG(0.09, 0.9, 0.05), M.woodD, 0, 3.24, d / 2 + 0.15);
				add(
					g,
					boxG(w * 0.6, 0.08, 0.05),
					M.woodD,
					0,
					3.1,
					d / 2 + 0.15,
				);
			} else
				for (const s of [-1, 1])
					add(
						g,
						boxG(0.1, 0.26, 0.26),
						M.roofE,
						s * (w / 2 + 0.42),
						3.9,
						-0.15,
					);
			if (pub) {
				// a row of big red lanterns, a hanging sign and barrels outside
				eaveLamps(5, 1.28, front + 0.52, LANTERN_COLS[2], 1.15);
				add(
					g,
					boxG(0.08, 1.0, 0.42),
					M.woodL,
					side * (w / 2 + 0.36),
					2.3,
					front - 0.1,
				);
				add(
					g,
					boxG(0.1, 0.7, 0.26),
					M.red,
					side * (w / 2 + 0.36),
					2.3,
					front - 0.1,
				);
				barrel(w / 2 - 0.2, 0.14, front + 0.36);
				barrel(w / 2 - 0.62, 0.14, front + 0.36);
			} else {
				eaveLamps(grand ? 6 : 4);
				potted();
				seat();
			}
			spill();
		}
	}
	map.houses.forEach((h, i) => house(h, i));

	// ---------- landmarks ----------
	const wall = (x0, y0, x1, y1) => {
		const l = Math.hypot(x1 - x0, y1 - y0),
			g = new THREE.Group();
		g.position.copy(at([(x0 + x1) / 2, (y0 + y1) / 2]));
		g.rotation.y = -Math.atan2(y1 - y0, x1 - x0);
		stat.add(g);
		add(g, boxG(l, 0.4, 0.4), M.stone, 0, 0.2, 0);
		add(g, boxG(l, 0.6, 0.26), M.plaster, 0, 0.7, 0);
		add(g, prismRoof(l + 0.1, 0.62, 0.3), M.tile, 0, 1.08, 0);
	};
	{
		// castle: battered stone base, three white storeys, each with its own roof
		const g = new THREE.Group(),
			c = landmark("castle");
		g.position.copy(c);
		stat.add(g);
		const base = new THREE.CylinderGeometry(
			2.05 * Math.SQRT2,
			2.7 * Math.SQRT2,
			2.1,
			4,
			4,
		);
		base.rotateY(Math.PI / 4);
		add(g, base, sideMat, 0, 1.05, 0);
		let y = 2.1;
		for (const [s, h, o] of [
			[3.7, 1.25, 0.55],
			[2.8, 1.1, 0.5],
			[1.9, 1.0, 0.5],
		]) {
			add(g, boxG(s, h, s), M.white, 0, y + h / 2, 0);
			for (const [x, z, r] of [
				[0, s / 2 + 0.01, 0],
				[s / 2 + 0.01, 0, Math.PI / 2],
			])
				add(
					g,
					new THREE.PlaneGeometry(s * 0.82, h * 0.62),
					FAC2[0],
					x,
					y + h * 0.46,
					z,
				).rotation.y = r;
			hipRoof(
				g,
				s,
				s,
				s === 1.9 ? 1.25 : 0.7,
				y + h,
				o,
				s === 1.9 ? 0.3 : 0.9,
			);
			y += h + (s === 1.9 ? 1.25 : 0.42);
		}
		for (const s of [-0.5, 0.5])
			add(g, boxG(0.12, 0.34, 0.16), M.gold, s, y + 0.1, 0);
		// gate on the street side
		add(g, boxG(0.5, 1.7, 1.5), M.woodD, 2.45, 0.85, 0.2);
		add(
			g,
			new THREE.PlaneGeometry(1.3, 1.4),
			FAC1[1],
			2.71,
			0.8,
			0.2,
		).rotation.y = Math.PI / 2;
		add(g, boxG(0.9, 0.12, 2.0), M.tile, 2.5, 1.76, 0.2);
		for (const dz of [-0.75, 1.15])
			addLamp(V(c.x + 2.95, 1.3, c.z + dz), LANTERN_COLS[0], 1.2, 0.1);
		pool(c.x + 3.4, c.z + 0.2, 2.6, 0.9);
		wall(1.1, 15.5, 5, 15.5);
		wall(1.1, 8.6, 6.5, 8.6);
		wall(1.1, 8.6, 1.1, 15.5);
	}
	const hillY = map.hill.height;
	{
		// shrine hill: rocky sides, grass top, stone stairs
		const { center, radius, stairs } = map.hill,
			g = new THREE.Group();
		g.position.copy(at(center));
		stat.add(g);
		const rock = new THREE.CylinderGeometry(0.93, 1.05, hillY, 30, 3, true),
			p = rock.attributes.position;
		for (let i = 0; i < p.count; i++) {
			const a = Math.atan2(p.getZ(i), p.getX(i)),
				k =
					1 +
					0.035 * Math.sin(a * 7 + p.getY(i) * 3) +
					0.025 * Math.sin(a * 13 + p.getY(i) * 5);
			p.setX(i, p.getX(i) * k);
			p.setZ(i, p.getZ(i) * k);
		}
		rock.computeVertexNormals();
		rock.scale(radius[0], 1, radius[1]);
		add(g, rock, M.rock, 0, hillY / 2, 0);
		const cap = new THREE.CylinderGeometry(0.965, 0.99, 0.14, 30);
		cap.scale(radius[0], 1, radius[1]);
		add(g, cap, M.grass, 0, hillY - 0.068, 0);
		const n = 9;
		for (let i = 0; i < n; i++) {
			const h = (hillY * (i + 1)) / n,
				l = (stairs.from - stairs.to) / n;
			add(
				stat,
				boxG(stairs.width, h, l + 0.02),
				i % 2 ? M.stone : M.stoneL,
				X(stairs.x),
				h / 2,
				Z(stairs.from - l * (i + 0.5)),
			);
		}
		for (const s of [-1, 1])
			for (const k of [0.1, 0.9]) {
				const x = X(stairs.x + s * (stairs.width / 2 + 0.22)),
					z = Z(lerp(stairs.from, stairs.to, k)),
					y = hillY * k;
				add(stat, boxG(0.2, 0.7, 0.2), M.stone, x, y + 0.2, z);
				addLamp(V(x, y + 0.72, z), LANTERN_COLS[1], 1, 0.2);
			}
		pool(X(22), Z(8.4), 2, 0.6);
	}
	{
		// pagoda
		const c = landmark("pagoda"),
			g = new THREE.Group();
		g.position.set(c.x, hillY, c.z);
		stat.add(g);
		add(g, boxG(2.9, 0.3, 2.9), M.stoneL, 0, 0.15, 0);
		let y = 0.3;
		for (let k = 0; k < 5; k++) {
			const s = 1.9 - k * 0.24,
				h = 0.82 - k * 0.05;
			add(g, boxG(s, h, s), M.redW, 0, y + h / 2, 0);
			for (const [x, z, r] of [
				[0, s / 2 + 0.01, 0],
				[s / 2 + 0.01, 0, Math.PI / 2],
			])
				add(
					g,
					new THREE.PlaneGeometry(s * 0.8, h * 0.66),
					FAC2[1],
					x,
					y + h * 0.46,
					z,
				).rotation.y = r;
			hipRoof(
				g,
				s,
				s,
				k === 4 ? 0.7 : 0.42,
				y + h,
				0.5,
				k === 4 ? 0.12 : 0.85,
			);
			for (const [cx, cz] of [
				[1, 1],
				[1, -1],
				[-1, 1],
			])
				addLamp(
					V(
						c.x + cx * (s / 2 + 0.42),
						hillY + y + h - 0.16,
						c.z + cz * (s / 2 + 0.42),
					),
					LANTERN_COLS[k % 3],
					0.65,
					0.05 + k * 0.1,
				);
			y += h + 0.34;
		}
		add(g, cylG(0.04, 0.07, 1.7, 6), M.gold, 0, y + 1.0, 0);
		for (let i = 0; i < 5; i++)
			add(
				g,
				new THREE.TorusGeometry(0.14 - i * 0.014, 0.026, 5, 10),
				M.gold,
				0,
				y + 0.6 + i * 0.2,
				0,
			).rotation.x = Math.PI / 2;
		add(g, new THREE.SphereGeometry(0.08, 8, 6), M.gold, 0, y + 1.88, 0);
	}
	{
		// pond: cherry island, teahouse on its platform, rocks along the edge
		const rockAt = (x, z, r, y = -0.3) => {
			const m = add(
				stat,
				new THREE.IcosahedronGeometry(r, 0),
				pick([M.stone, M.stoneD, M.stoneL]),
				x,
				y,
				z,
			);
			m.rotation.set(rand(0, 3), rand(0, 3), 0);
			m.scale.y = 0.7;
		};
		const isl = map.pond.island,
			ic = at(isl.center),
			plat = map.pond.platform,
			pc = at(plat.center);
		add(
			stat,
			new THREE.CylinderGeometry(isl.radius, isl.radius * 1.15, 0.9, 14),
			M.grass,
			ic.x,
			-0.45,
			ic.z,
		);
		for (let a = 0; a < 6.2; a += 0.52)
			rockAt(
				ic.x + Math.cos(a) * isl.radius * 1.08,
				ic.z + Math.sin(a) * isl.radius * 1.08,
				rand(0.2, 0.34),
			);
		for (let a = 0; a < 6.28; a += 0.17) {
			const r = map.pond.radius - 0.06;
			if (Math.abs(Math.sin(a)) < 0.2 && Math.cos(a) > 0) continue;
			rockAt(
				POND.x + Math.cos(a) * r,
				POND.z + Math.sin(a) * r,
				rand(0.16, 0.36),
				rand(-0.3, -0.05),
			);
		}
		add(
			stat,
			new THREE.CylinderGeometry(
				plat.radius,
				plat.radius * 1.06,
				0.9,
				20,
			),
			M.stone,
			pc.x,
			-0.44,
			pc.z,
		);
		const g = new THREE.Group();
		g.position.copy(pc);
		stat.add(g);
		for (const sx of [-0.78, 0.78])
			for (const sz of [-0.78, 0.78]) {
				add(g, boxG(0.11, 1.5, 0.11), M.woodD, sx, 0.75, sz);
				addLamp(
					V(pc.x + sx * 1.15, 1.22, pc.z + sz * 1.15),
					LANTERN_COLS[1],
					0.95,
					0.15,
				);
			}
		for (const [x, z, w, d] of [
			[0, -0.78, 1.56, 0.05],
			[-0.78, 0, 0.05, 1.56],
		])
			add(g, boxG(w, 0.4, d), M.wood, x, 0.28, z);
		hipRoof(g, 1.6, 1.6, 0.95, 1.5, 0.42, 0.14);
		add(g, new THREE.SphereGeometry(0.08, 8, 6), M.gold, 0, 2.5, 0);
		add(g, boxG(0.6, 0.24, 0.4), M.woodL, -0.35, 0.14, -0.3);
		pool(pc.x, pc.z, 2, 0.8);
	}
	function banner(x, z, h = 1.9) {
		add(stat, cylG(0.025, 0.035, h, 5), M.dark, x, h / 2, z);
		add(stat, boxG(0.42, 0.03, 0.03), M.dark, x + 0.18, h - 0.06, z);
		const m = add(
			stat,
			new THREE.PlaneGeometry(0.36, 1.3),
			M_FLAG,
			x + 0.2,
			h - 0.74,
			z,
		);
		m.rotation.y = 0.5;
	}
	{
		// festival tower on the central plaza
		const c = PLAZA,
			g = new THREE.Group();
		g.position.copy(c);
		stat.add(g);
		add(g, cylG(1.9, 2.0, 0.16, 36), M.stoneL, 0, 0.08, 0);
		add(g, cylG(1.6, 1.7, 0.16, 36), M.stone, 0, 0.22, 0);
		const legs = [
			[1, 1],
			[1, -1],
			[-1, -1],
			[-1, 1],
		];
		const lvl = (s, y) =>
			legs.map(([a, b]) => V(c.x + a * s, y, c.z + b * s));
		const b0 = lvl(1.15, 0.3),
			b1 = lvl(0.78, 2.1);
		const wb = (p, q, t, m) => beam(stat, p, q, t, m);
		for (let i = 0; i < 4; i++) {
			const j = (i + 1) % 4;
			wb(b0[i], b1[i], 0.17, M.woodD);
			wb(b0[i], b1[j], 0.08, M.wood);
			wb(b0[j], b1[i], 0.08, M.wood);
			for (const k of [0.15, 0.5, 0.85])
				wb(
					b0[i].clone().lerp(b1[i], k),
					b0[j].clone().lerp(b1[j], k),
					0.09,
					M.wood,
				);
		}
		// two lantern-walled rooms with balconies
		let y = 2.1;
		for (const [s, h] of [
			[1.5, 1.15],
			[1.2, 1.0],
		]) {
			add(g, boxG(s + 0.7, 0.12, s + 0.7), M.woodL, 0, y, 0);
			add(g, boxG(s * 0.82, h, s * 0.82), M_GLOW, 0, y + h / 2, 0);
			for (const [a, b] of legs) {
				add(
					g,
					boxG(0.12, h, 0.12),
					M.woodD,
					(a * s) / 2,
					y + h / 2,
					(b * s) / 2,
				);
				add(
					g,
					boxG(0.06, 0.32, 0.06),
					M.red,
					a * (s / 2 + 0.3),
					y + 0.2,
					b * (s / 2 + 0.3),
				);
			}
			for (const q of [-1, 1]) {
				add(
					g,
					boxG(s + 0.66, 0.05, 0.05),
					M.red,
					0,
					y + 0.36,
					q * (s / 2 + 0.3),
				);
				add(
					g,
					boxG(0.05, 0.05, s + 0.66),
					M.red,
					q * (s / 2 + 0.3),
					y + 0.36,
					0,
				);
			}
			for (let r = 0; r < 2; r++)
				for (let i = 0; i < 4; i++) {
					const u = (i - 1.5) * s * 0.25,
						ly = c.y + y + 0.38 + r * 0.42,
						o = s * 0.5 + 0.04;
					addLamp(
						V(c.x + u, ly, c.z + o),
						LANTERN_COLS[1],
						1,
						0.08 * i,
						{ glow: 0.55 },
					);
					addLamp(
						V(c.x + o, ly, c.z + u),
						LANTERN_COLS[1],
						1,
						0.08 * i,
						{ glow: 0.55 },
					);
				}
			y += h;
			if (s === 1.5) {
				hipRoof(g, s, s, 0.34, y, 0.42, 0.95);
				y += 0.34;
			}
		}
		hipRoof(g, 1.2, 1.2, 0.95, y, 0.55, 0.1);
		add(g, cylG(0.03, 0.06, 0.5, 6), M.gold, 0, y + 1.15, 0);
		add(g, new THREE.SphereGeometry(0.1, 8, 6), M.gold, 0, y + 1.0, 0);
		for (const s of [-0.5, 0.5]) {
			add(
				g,
				new THREE.PlaneGeometry(0.46, 1.1),
				M_FLAG,
				s,
				1.45,
				1.06,
			).rotation.x = -0.2;
			const m = add(
				g,
				new THREE.PlaneGeometry(0.46, 1.1),
				M_FLAG,
				1.06,
				1.45,
				s,
			);
			m.rotation.y = Math.PI / 2;
		}
		for (let i = 0; i < 10; i++) {
			const a = ((i + 0.5) / 10) * Math.PI * 2,
				x = c.x + Math.cos(a) * 4.75,
				z = c.z + Math.sin(a) * 4.75;
			lanternString(
				V(c.x, 4.1, c.z),
				poleTop(x, z, 2.5),
				8,
				0.5,
				0.75,
				0.15,
			);
			const a2 = (i / 10) * Math.PI * 2;
			if (i % 5)
				banner(c.x + Math.cos(a2) * 2.75, c.z + Math.sin(a2) * 2.75);
		}
		pool(c.x, c.z, 5.4, 1);
		pool(c.x, c.z, 2.8, 0.8);
	}
	for (const [x, y] of [
		[28.9, 15.6],
		[31.5, 15.6],
		[28.9, 20.3],
		[40, 20.6],
		[43.3, 15.5],
		[43.2, 26.6],
		[40, 31.9],
		[34.2, 9.6],
		[37.3, 9.6],
		[17.3, 22.2],
		[23.4, 14.6],
	])
		banner(X(x), Z(y));

	{
		// shrine at the end of Market Street
		const c = landmark("shrine"),
			g = new THREE.Group();
		g.position.copy(c);
		stat.add(g);
		add(g, boxG(4.2, 0.5, 2.9), M.stoneL, 0, 0.25, 0);
		add(g, boxG(1.4, 0.25, 0.5), M.stoneL, 0, 0.125, 1.65);
		add(g, boxG(3.2, 1.5, 2.0), M.woodD, 0, 1.25, -0.2);
		add(g, new THREE.PlaneGeometry(3.1, 1.4), FAC1[1], 0, 1.22, 0.81);
		add(
			g,
			new THREE.PlaneGeometry(1.7, 1.0),
			FAC2[0],
			1.61,
			1.25,
			-0.2,
		).rotation.y = Math.PI / 2;
		for (const sx of [-1.7, 1.7])
			for (const sz of [-1.2, 1.05])
				add(g, cylG(0.09, 0.09, 1.6, 8), M.red, sx, 1.3, sz);
		add(g, prismRoof(4.5, 3.5, 1.4), M.tile, 0, 2.05 + 1.4 / 3, -0.1);
		add(g, boxG(4.4, 0.14, 0.2), M.dark, 0, 3.47, -0.1);
		for (const sx of [-2.05, 2.05])
			for (const a of [-0.5, 0.5])
				add(
					g,
					boxG(0.08, 0.9, 0.12),
					M.gold,
					sx,
					3.6,
					-0.1,
				).rotation.x = a;
		add(g, cylG(0.07, 0.07, 2.8, 8), M.straw, 0, 1.95, 1.15).rotation.z =
			Math.PI / 2;
		for (const sx of [-0.9, 0, 0.9])
			add(g, boxG(0.1, 0.32, 0.02), M.white, sx, 1.74, 1.18);
		for (const sx of [-1.7, 1.7])
			addLamp(V(c.x + sx, 1.7, c.z + 1.3), LANTERN_COLS[2], 1.2, 0.15);
		pool(c.x, c.z + 2, 2.8, 0.9);
	}
	function torii(x, z, w, h) {
		const g = new THREE.Group();
		g.position.set(x, 0, z);
		stat.add(g);
		for (const sx of [-w / 2, w / 2]) {
			add(g, cylG(0.11, 0.13, h, 10), M.red, sx, h / 2, 0);
			add(g, cylG(0.17, 0.17, 0.22, 10), M.dark, sx, 0.11, 0);
		}
		add(g, boxG(w + 1.0, 0.16, 0.32), M.dark, 0, h + 0.12, 0);
		add(g, boxG(w + 0.7, 0.18, 0.26), M.red, 0, h - 0.06, 0);
		add(g, boxG(w + 0.3, 0.14, 0.16), M.red, 0, h - 0.55, 0);
		add(g, boxG(0.14, 0.42, 0.1), M.dark, 0, h - 0.3, 0);
	}
	torii(X(35.8), Z(9.35), 2.0, 2.4);
	{
		const first = stat.children.length;
		torii(X(22), Z(5.2), 1.9, 2.2);
		stat.children[first].position.y = hillY;
	}
	// corner teahouse
	house(
		{
			at: map.landmarks.find((l) => l.id === "corner_shop").at,
			size: [3.8, 3.6],
			face: "y",
			storeys: 2,
		},
		1,
		true,
	);

	function toro(x, z, s = 1) {
		const g = new THREE.Group();
		g.position.set(x, 0, z);
		g.scale.setScalar(s);
		stat.add(g);
		add(g, cylG(0.22, 0.26, 0.12, 6), M.stoneD, 0, 0.06, 0);
		add(g, cylG(0.09, 0.1, 0.55, 6), M.stone, 0, 0.4, 0);
		add(g, boxG(0.36, 0.08, 0.36), M.stone, 0, 0.7, 0);
		add(g, boxG(0.26, 0.24, 0.26), M.paper, 0, 0.86, 0);
		add(
			g,
			new THREE.ConeGeometry(0.34, 0.2, 4),
			M.stoneD,
			0,
			1.08,
			0,
		).rotation.y = Math.PI / 4;
		addLamp(V(x, 0.86 * s, z), LANTERN_COLS[1], 0.9 * s, 0.3, {
			body: false,
			glow: 0.9,
		});
	}
	for (const [x, y] of [
		[20.9, 9.4],
		[23.1, 9.4],
		[33.6, 9.3],
		[38, 9.3],
		[17.4, 24.6],
		[8.3, 17.2],
		[32.2, 29.1],
		[40.2, 28.6],
	])
		toro(X(x), Z(y));

	function bench(x, z, ry = 0) {
		const g = new THREE.Group();
		g.position.set(x, 0, z);
		g.rotation.y = ry;
		stat.add(g);
		add(g, boxG(1.2, 0.07, 0.36), M.woodL, 0, 0.34, 0);
		for (const sx of [-0.5, 0.5])
			add(g, boxG(0.08, 0.32, 0.3), M.woodD, sx, 0.16, 0);
	}
	function maple(x, z, s = 1, mats = [M.maple, M.maple2]) {
		const g = new THREE.Group();
		g.position.set(x, 0, z);
		g.scale.setScalar(s);
		stat.add(g);
		add(g, cylG(0.09, 0.14, 1.5, 6), M.woodD, 0, 0.75, 0);
		[
			[0, 1.95, 0, 0.85, 0],
			[0.5, 1.65, 0.3, 0.6, 1],
			[-0.45, 1.75, -0.2, 0.62, 1],
			[0.1, 2.4, -0.1, 0.55, 1],
		].forEach(([a, b, c, r, m]) =>
			add(g, new THREE.IcosahedronGeometry(r, 0), mats[m], a, b, c),
		);
	}
	function pine(x, z, s = 1) {
		const g = new THREE.Group();
		g.position.set(x, 0, z);
		g.scale.setScalar(s);
		stat.add(g);
		add(g, cylG(0.1, 0.15, 1.2, 6), M.woodD, 0, 0.6, 0);
		[
			[1.3, 0.95],
			[1.9, 0.75],
			[2.45, 0.5],
		].forEach(([y, r]) =>
			add(g, new THREE.ConeGeometry(r, 0.9, 7), M.pine, 0, y, 0),
		);
	}
	function willow(x, z) {
		const g = new THREE.Group();
		g.position.set(x, 0, z);
		stat.add(g);
		add(g, cylG(0.12, 0.19, 2.0, 6), M.woodD, 0, 1.0, 0).rotation.z = 0.08;
		add(
			g,
			new THREE.IcosahedronGeometry(0.9, 0),
			M.willow,
			0.1,
			2.25,
			0,
		).scale.set(1.2, 0.6, 1.2);
		for (let i = 0; i < 34; i++) {
			const a = (i / 34) * Math.PI * 2,
				r = 0.55 + Math.random() * 0.55,
				l = 0.9 + Math.random() * 0.9;
			add(
				g,
				boxG(0.05, 1, 0.05),
				M.willow,
				0.1 + Math.cos(a) * r,
				2.2 - l / 2,
				Math.sin(a) * r,
			).scale.y = l;
		}
	}
	function cherry(x, z, s = 1) {
		const g = new THREE.Group();
		g.position.set(x, 0, z);
		g.scale.setScalar(s);
		g.rotation.y = rand(-0.4, 0.4);
		stat.add(g);
		add(g, cylG(0.14, 0.26, 1.2, 7), M.woodD, 0, 0.6, 0);
		for (const [a, t] of [
			[0.4, 0.75],
			[2.5, 0.8],
			[4.4, 0.7],
		]) {
			const m = add(
				g,
				cylG(0.06, 0.12, 1.2, 5),
				M.woodD,
				Math.cos(a) * 0.36,
				1.45,
				Math.sin(a) * 0.36,
			);
			m.rotation.set(Math.sin(a) * t, 0, -Math.cos(a) * t);
		}
		for (let i = 0; i < 17; i++) {
			const a = i * 2.4,
				r = Math.sqrt(i / 17) * 1.5;
			add(
				g,
				new THREE.IcosahedronGeometry(rand(0.42, 0.66), 1),
				i % 3 ? M.cherry : M.cherry2,
				Math.cos(a) * r,
				2.35 - r * r * 0.22 + rand(-0.12, 0.12),
				Math.sin(a) * r,
			).scale.y = 0.72;
		}
	}
	map.benches.forEach(({ at: p, face }) =>
		bench(X(p[0]), Z(p[1]), face === 1 ? 0 : Math.PI),
	);
	for (const { kind, at: p, scale } of map.trees) {
		const x = X(p[0]),
			z = Z(p[1]);
		if (kind === "cherry") {
			cherry(x, z, scale);
			pool(x, z, 2.2, 0.28);
		} else if (kind === "maple") maple(x, z, scale);
		else if (kind === "pine") pine(x, z, scale);
		else if (kind === "willow") willow(x, z);
		else maple(x, z, scale, [M.green, M.leafy]);
	}
	// low bushes where the grass would look bare
	for (let i = 0, n = 0; i < 1500 && n < 130; i++) {
		const x = rand(0.6, 48.4),
			y = rand(0.6, 44.4);
		if (
			layout.inWater(x, y) ||
			layout.onDock(x, y) ||
			layout.heightAt(x, y) > 0
		)
			continue;
		const q = layout.nodes[layout.nearest(x, y)];
		if (Math.hypot(q.x - x, q.y - y) < 1.9) continue;
		if (
			map.houses.some(
				(h) =>
					Math.abs(h.at[0] - x) < 2.2 && Math.abs(h.at[1] - y) < 2.2,
			)
		)
			continue;
		if (
			map.landmarks.some(
				(l) => Math.hypot(l.at[0] - x, l.at[1] - y) < 4.2,
			)
		)
			continue;
		if (
			[...map.gardens, ...map.bamboo].some(
				([a, b, c, d]) =>
					x > a - 0.3 && x < c + 0.3 && y > b - 0.3 && y < d + 0.3,
			)
		)
			continue;
		if (map.stalls.some((s) => Math.hypot(s.at[0] - x, s.at[1] - y) < 1.9))
			continue;
		n++;
		add(
			stat,
			new THREE.IcosahedronGeometry(rand(0.2, 0.42), 0),
			pick([M.green, M.leafy, M.pine]),
			X(x),
			0.16,
			Z(y),
		).rotation.y = rand(0, 3);
	}
	// dark forest behind the back edges
	for (let i = 0; i < 150; i++) {
		const back = i < 85,
			x = back ? rand(0.4, 48.6) : rand(0.25, 0.8),
			y = back ? rand(0.2, 1.1) : rand(0.4, 44);
		if (back && x > 37.8 && x < 41.4) continue;
		if (!back && y > 33.8 && y < 37.8) continue;
		if (back && Math.abs(x - 22.6) < 5) continue;
		const s = rand(0.9, 1.5);
		for (const [h, r] of [
			[0.8, 0.5],
			[1.5, 0.42],
			[2.2, 0.28],
		])
			add(
				stat,
				new THREE.ConeGeometry(r * s, 1.2 * s, 6),
				M.forest,
				X(x),
				h * s,
				Z(y),
			);
	}
	// washing lines and a shogi table
	for (const { kind, at: p } of map.props) {
		const o = at(p);
		if (kind === "laundry") {
			for (const s of [-0.85, 0.85])
				add(
					stat,
					cylG(0.03, 0.04, 1.3, 6),
					M.woodD,
					o.x + s,
					0.65,
					o.z,
				);
			add(stat, boxG(1.7, 0.02, 0.02), M.woodL, o.x, 1.24, o.z);
			[0xd8d2c2, 0x4a6f9c, 0xb8483a, 0xd8d2c2].forEach((c, i) =>
				add(
					stat,
					boxG(0.3, i % 2 ? 0.5 : 0.62, 0.02),
					std(c),
					o.x - 0.6 + i * 0.4,
					i % 2 ? 0.97 : 0.91,
					o.z,
				),
			);
		} else if (kind === "shogi") {
			add(stat, boxG(0.5, 0.28, 0.5), M.woodL, o.x, 0.14, o.z);
			for (let i = 0; i < 9; i++)
				add(
					stat,
					boxG(0.05, 0.03, 0.06),
					M.white,
					o.x - 0.16 + (i % 3) * 0.16,
					0.3,
					o.z - 0.16 + ((i / 3) | 0) * 0.16,
				);
		}
	}
	// vegetable gardens
	for (const [x0, y0, x1, y1] of map.gardens) {
		for (let y = y0 + 0.4; y < y1 - 0.2; y += 0.55) {
			add(
				stat,
				boxG(x1 - x0 - 0.5, 0.12, 0.26),
				M.soil,
				X((x0 + x1) / 2),
				0.05,
				Z(y),
			);
			for (let x = x0 + 0.45; x < x1 - 0.3; x += 0.42)
				add(
					stat,
					new THREE.IcosahedronGeometry(rand(0.1, 0.17), 0),
					pick([M.leafy, M.green, M.crop]),
					X(x),
					0.2,
					Z(y),
				);
		}
		for (const [a, b, c, d] of [
			[x0, y0, x1, y0],
			[x0, y1, x1, y1],
			[x0, y0, x0, y1],
			[x1, y0, x1, y1],
		]) {
			const p = at([a, b], 0.34),
				q = at([c, d], 0.34),
				n = Math.round(p.distanceTo(q) / 0.8);
			beam(stat, p, q, 0.05, M.wood);
			for (let i = 0; i <= n; i++) {
				const m = p.clone().lerp(q, i / n);
				add(stat, boxG(0.07, 0.44, 0.07), M.woodD, m.x, 0.22, m.z);
			}
		}
	}
	// stone kerb along the two front edges
	add(stat, boxG(44, 0.22, 0.28), M.stoneD, X(22), 0.1, MZ1 - 0.14);
	add(stat, boxG(0.28, 0.22, 16), M.stoneD, MX1 - 0.14, 0.1, Z(8.1));

	// festival drum tower with lantern spokes, plus lamp posts along the south promenade
	{
		const g = new THREE.Group();
		g.position.copy(PC);
		stat.add(g);
		add(g, boxG(1.7, 1.3, 1.7), kohaku, 0, 0.7, 0);
		for (const sx of [-0.85, 0.85])
			for (const sz of [-0.85, 0.85])
				add(g, cylG(0.07, 0.08, 2.3, 6), M.wood, sx, 1.15, sz);
		add(g, boxG(2.0, 0.12, 2.0), M.woodL, 0, 1.4, 0);
		const c = [
			V(-0.95, 1.8, -0.95),
			V(0.95, 1.8, -0.95),
			V(0.95, 1.8, 0.95),
			V(-0.95, 1.8, 0.95),
		];
		for (let i = 0; i < 4; i++) beam(g, c[i], c[(i + 1) % 4], 0.05, M.red);
		add(
			g,
			new THREE.ConeGeometry(1.6, 0.7, 4),
			M.tile,
			0,
			2.62,
			0,
		).rotation.y = Math.PI / 4;
		add(g, cylG(0.3, 0.3, 0.42, 14), M.redW, 0, 1.72, 0.15).rotation.x =
			Math.PI / 2;
		add(g, boxG(0.1, 0.5, 0.1), M.woodD, 0, 1.6, 0.15);
		add(g, boxG(0.56, 0.24, 0.44), M.woodD, 0, 1.58, -0.44);
		for (let i = 0; i < 8; i++) {
			const a = (i / 8) * Math.PI * 2;
			addLamp(
				V(PC.x + Math.cos(a) * 1.0, 1.18, PC.z + Math.sin(a) * 1.0),
				LANTERN_COLS[i % 3],
				0.8,
				0.3,
			);
		}
		for (let i = 0; i < 8; i++) {
			const a = (i / 8) * Math.PI * 2 + Math.PI / 8,
				top = poleTop(
					PC.x + Math.cos(a) * 4.5,
					PC.z + Math.sin(a) * 4.5,
					2.5,
				);
			lanternString(V(PC.x, 2.45, PC.z), top, 6, 0.35, 0.8, 0.18);
		}
	}
	pool(PC.x, PC.z, 4.6, 0.85);
	map.stalls.forEach((s) =>
		pool(X(s.at[0]), Z(s.at[1] + s.face * 0.9), 2.2, 0.65),
	);

	// bamboo grove along the back
	const bambooTemplates = [3.6, 4.4, 5.2, 6].map((h) => {
		const parts = [
			new THREE.CylinderGeometry(0.055, 0.07, h, 6).translate(
				0,
				h / 2,
				0,
			),
		];
		for (let y = 0.5; y < h; y += 0.55)
			parts.push(
				new THREE.CylinderGeometry(0.075, 0.075, 0.04, 6).translate(
					0,
					y,
					0,
				),
			);
		const leaves = [];
		for (let k = 0; k < 16; k++) {
			const l = new THREE.PlaneGeometry(0.55, 0.09);
			l.translate(0.27, 0, 0);
			l.rotateZ(-0.25 - Math.random() * 0.5);
			l.rotateY(Math.random() * Math.PI * 2);
			l.translate(0, h * (0.5 + Math.random() * 0.5), 0);
			leaves.push(l);
		}
		return {
			stalk: mergeGeometries(parts),
			leaves: mergeGeometries(leaves),
		};
	});
	for (const [x0, y0, x1, y1] of map.bamboo)
		for (let i = 0; i < Math.round((x1 - x0) * (y1 - y0) * 4.5); i++) {
			const T = pick(bambooTemplates),
				g = new THREE.Group();
			g.position.set(X(rand(x0, x1)), 0, Z(rand(y0, y1)));
			g.scale.setScalar(0.42 + Math.random() * 0.14);
			g.add(
				new THREE.Mesh(T.stalk, M.bamboo),
				new THREE.Mesh(T.leaves, M.leaf),
			);
			stat.add(g);
		}

	// every pool of light is known now: paint them, tinted by the paving underneath
	groundMat.emissiveMap = placeGround(
		canvasTex((LX * PX) / 2, (LZ * PX) / 2, (g, w, h) => {
			g.fillStyle = "#000";
			g.fillRect(0, 0, w, h);
			g.globalCompositeOperation = "lighter";
			const k = PX / 2;
			for (const [x, y, r, a] of pools) {
				const gr = g.createRadialGradient(
					x * k,
					y * k,
					0,
					x * k,
					y * k,
					r * k,
				);
				gr.addColorStop(0, `rgba(255,176,92,${0.62 * a})`);
				gr.addColorStop(0.45, `rgba(240,140,60,${0.24 * a})`);
				gr.addColorStop(1, "rgba(200,90,30,0)");
				g.fillStyle = gr;
				g.fillRect((x - r) * k, (y - r) * k, r * 2 * k, r * 2 * k);
			}
			g.globalCompositeOperation = "multiply";
			g.drawImage(groundTex.image, 0, 0, w, h);
		}),
	);

	function bake(root) {
		root.updateMatrixWorld(true);
		const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(),
			buckets = new Map(),
			done = [],
			m4 = new THREE.Matrix4();
		root.traverse((o) => {
			if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material))
				return;
			for (let p = o; p && p !== root; p = p.parent)
				if (p.userData.dyn) return;
			const g = o.geometry.index
				? o.geometry.toNonIndexed()
				: o.geometry.clone();
			g.applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld));
			for (const k of Object.keys(g.attributes))
				if (!["position", "normal", "uv"].includes(k))
					g.deleteAttribute(k);
			if (!g.attributes.uv)
				g.setAttribute(
					"uv",
					new THREE.Float32BufferAttribute(
						new Float32Array(g.attributes.position.count * 2),
						2,
					),
				);
			g.clearGroups();
			g.morphAttributes = {};
			if (!buckets.has(o.material)) buckets.set(o.material, []);
			buckets.get(o.material).push(g);
			done.push(o);
		});
		done.forEach((o) => o.parent.remove(o));
		for (const [mat, list] of buckets)
			root.add(new THREE.Mesh(mergeGeometries(list), mat));
	}
	bake(stat);
	scene.add(stat);
	scene.add(
		new THREE.LineSegments(
			new THREE.BufferGeometry().setFromPoints(strLines),
			new THREE.LineBasicMaterial({ color: 0x141414 }),
		),
	);

	const FF = 150,
		ffPos = new Float32Array(FF * 3),
		ffCol = new Float32Array(FF * 3),
		ffSeed = [];
	for (let i = 0; i < FF; i++) {
		ffSeed.push([
			rand(MX0, MX1),
			rand(0.3, 3.2),
			rand(MZ0, MZ1),
			Math.random() * 9,
		]);
		ffCol.set(
			Math.random() < 0.6 ? [0.55, 0.75, 0.48] : [0.98, 0.74, 0.18],
			i * 3,
		);
	}
	const ffGeo = new THREE.BufferGeometry();
	ffGeo.setAttribute("position", new THREE.BufferAttribute(ffPos, 3));
	ffGeo.setAttribute("color", new THREE.BufferAttribute(ffCol, 3));
	const fireflies = new THREE.Points(
		ffGeo,
		new THREE.PointsMaterial({
			map: T_SOFT,
			size: 0.32,
			vertexColors: true,
			transparent: true,
			depthWrite: false,
			blending: THREE.AdditiveBlending,
			opacity: 0,
		}),
	);
	fireflies.frustumCulled = false;
	scene.add(fireflies);

	// ---------- shops and spirits ----------
	const TYPES = {
		tea: {
			name: "Tea house",
			color: 0x427b58,
			price: 3,
			kinds: ["stall", "cart"],
		},
		ramen: {
			name: "Ramen stall",
			color: 0x9d0006,
			price: 6,
			kinds: ["stall"],
		},
		lantern: {
			name: "Lantern shop",
			color: 0xb57614,
			price: 8,
			kinds: ["stall"],
		},
		dango: {
			name: "Dango cart",
			color: 0xb16286,
			price: 4,
			kinds: ["cart"],
		},
		taiyaki: {
			name: "Taiyaki cart",
			color: 0xd65d0e,
			price: 5,
			kinds: ["cart"],
		},
		goldfish: {
			name: "Goldfish scoop",
			color: 0x076678,
			price: 5,
			kinds: ["booth"],
		},
		mask: {
			name: "Mask stand",
			color: 0x8f3f71,
			price: 7,
			kinds: ["booth"],
		},
		candy: {
			name: "Cotton candy",
			color: 0xd3869b,
			price: 4,
			kinds: ["booth"],
		},
	};
	const roofGeo = prismRoof(2.55, 2.25, 0.78);
	const M_INT = new THREE.MeshBasicMaterial({ color: 0x000000 });
	const M_CLOSED = new THREE.MeshStandardMaterial({
		roughness: 0.9,
		map: canvasTex(160, 68, (g) => {
			g.fillStyle = "#c9a56c";
			g.fillRect(0, 0, 160, 68);
			g.strokeStyle = "#4a3220";
			g.lineWidth = 6;
			g.strokeRect(3, 3, 154, 62);
			g.fillStyle = "#3a2416";
			g.font = 'bold 30px "Cascadia Code", ui-monospace, monospace';
			g.textAlign = "center";
			g.textBaseline = "middle";
			g.fillText("CLOSED", 80, 36);
		}),
	});
	const dashTex = canvasTex(128, 96, (g) => {
		g.strokeStyle = "#fff";
		g.lineWidth = 5;
		g.setLineDash([12, 9]);
		g.beginPath();
		g.roundRect(6, 6, 116, 84, 12);
		g.stroke();
		g.globalAlpha = 0.12;
		g.fillStyle = "#fff";
		g.fill();
	});
	plots.forEach((p) => {
		const w = p.kind === "cart" ? 1.8 : 2.2,
			d = p.kind === "cart" ? 1.4 : 1.6;
		p.marker = new THREE.Mesh(
			new THREE.PlaneGeometry(w, d),
			new THREE.MeshBasicMaterial({
				map: dashTex,
				color: 0xebdbb2,
				transparent: true,
				opacity: 0.2,
				depthWrite: false,
			}),
		);
		p.marker.rotation.x = -Math.PI / 2;
		p.marker.position.set(p.x, 0.02, p.z);
		scene.add(p.marker);
	});
	const toWorld = (p, x, y, z) => V(p.x + x * p.face, y, p.z + z * p.face);

	const maskGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.03, 10);
	// who runs each kind of shop: [species, palette, accessory]
	const VENDOR = {
		tea: ["neko", 0, "band"],
		ramen: ["tanuki", 0, "band"],
		lantern: ["chochin", 1, null],
		dango: ["daruma", 0, null],
		taiyaki: ["neko", 2, "band"],
		goldfish: ["kappa", 0, "band"],
		mask: ["fox", 1, "mask"],
		candy: ["wisp", 1, "flower"],
	};

	function buildShop(type, plot) {
		const T = TYPES[type],
			kind = plot.kind,
			g = new THREE.Group(),
			lampAt = [];
		const nMat = std(T.color, { emissive: T.color, emissiveIntensity: 0 });
		let iconY;
		if (kind === "stall") {
			add(g, boxG(2.0, 0.12, 1.4), M.woodD, 0, 0.06, 0);
			add(g, boxG(1.9, 1.2, 0.08), M.woodD, 0, 0.66, -0.62);
			add(g, new THREE.PlaneGeometry(1.7, 0.7), M_INT, 0, 0.95, -0.575);
			add(g, boxG(1.8, 0.55, 0.34), M.wood, 0, 0.39, 0.5);
			add(g, boxG(1.92, 0.06, 0.44), M.woodL, 0, 0.69, 0.5);
			for (const sx of [-0.93, 0.93])
				for (const sz of [-0.63, 0.63])
					add(g, boxG(0.09, 1.62, 0.09), M.woodD, sx, 0.81, sz);
			add(g, roofGeo, M.tile, 0, 1.62 + 0.26, 0);
			add(g, boxG(2.66, 0.07, 0.07), M.roofE, 0, 1.64, 1.05);
			add(g, boxG(2.66, 0.07, 0.07), M.roofE, 0, 1.64, -1.05);
			add(g, boxG(2.4, 0.09, 0.12), M.roofE, 0, 2.42, 0);
			for (let i = 0; i < 4; i++)
				add(
					g,
					boxG(0.43, 0.42, 0.025),
					nMat,
					-0.69 + 0.46 * i,
					1.36,
					0.68,
				);
			for (let i = 0; i < 4; i++)
				add(
					g,
					i % 2 ? cylG(0.09, 0.07, 0.07, 8) : boxG(0.14, 0.1, 0.14),
					i % 2 ? M.paper : M.woodL,
					-0.6 + 0.4 * i,
					0.77,
					0.45,
				);
			lampAt.push([-1.05, 1.42, 0.8], [1.05, 1.42, 0.8]);
			iconY = 2.95;
		} else if (kind === "cart") {
			for (const sx of [-0.73, 0.73])
				add(
					g,
					cylG(0.3, 0.3, 0.07, 12),
					M.woodD,
					sx,
					0.3,
					-0.05,
				).rotation.z = Math.PI / 2;
			add(g, boxG(1.4, 0.5, 0.8), M.wood, 0, 0.58, 0);
			add(g, boxG(1.5, 0.06, 0.9), M.woodL, 0, 0.86, 0);
			add(g, boxG(1.3, 0.32, 0.03), nMat, 0, 0.62, 0.41);
			add(g, cylG(0.03, 0.03, 1.85, 6), M.woodD, -0.1, 1.75, -0.25);
			add(
				g,
				new THREE.ConeGeometry(1.1, 0.42, 12),
				nMat,
				-0.1,
				2.72,
				-0.25,
			);
			add(
				g,
				new THREE.SphereGeometry(0.05, 6, 4),
				M.dark,
				-0.1,
				2.95,
				-0.25,
			);
			for (let i = 0; i < 3; i++)
				add(
					g,
					cylG(0.08, 0.06, 0.07, 8),
					M.paper,
					-0.4 + 0.4 * i,
					0.92,
					0.15,
				);
			lampAt.push([0.7, 2.2, 0.35]);
			iconY = 3.35;
		} else {
			add(g, boxG(2.0, 0.1, 1.3), M.woodD, 0, 0.05, 0);
			add(g, boxG(1.9, 1.05, 0.06), M.woodD, 0, 0.62, -0.6);
			for (const sx of [-0.95, 0.95])
				for (const sz of [-0.6, 0.6])
					add(g, boxG(0.07, 1.75, 0.07), M.woodD, sx, 0.87, sz);
			add(g, boxG(2.3, 0.05, 1.6), kohaku, 0, 1.78, 0).rotation.x = 0.22;
			add(g, boxG(2.3, 0.24, 0.03), kohaku, 0, 1.52, 0.8);
			add(g, boxG(1.6, 0.12, 0.03), nMat, 0, 1.36, 0.8);
			if (type === "goldfish") {
				add(g, cylG(0.62, 0.55, 0.3, 16), M.tub, 0, 0.2, 0.2);
				for (let i = 0; i < 7; i++)
					add(
						g,
						boxG(0.12, 0.04, 0.05),
						M.fish,
						rand(-0.4, 0.4),
						0.36,
						0.2 + rand(-0.3, 0.3),
					).rotation.y = Math.random() * 6;
			} else {
				add(g, boxG(1.8, 0.5, 0.3), M.wood, 0, 0.3, 0.5);
				add(g, boxG(1.9, 0.05, 0.4), M.woodL, 0, 0.57, 0.5);
				if (type === "mask")
					for (let i = 0; i < 8; i++) {
						const m = add(
							g,
							maskGeo,
							i % 3 ? M.white : M.red,
							-0.66 + (i % 4) * 0.44,
							i < 4 ? 1.0 : 0.62,
							-0.55,
						);
						m.rotation.x = Math.PI / 2;
					}
				else
					for (let i = 0; i < 5; i++) {
						add(
							g,
							cylG(0.012, 0.012, 0.34, 4),
							M.woodL,
							-0.6 + i * 0.3,
							0.76,
							0.5,
						);
						add(
							g,
							new THREE.IcosahedronGeometry(0.15, 1),
							M.pink,
							-0.6 + i * 0.3,
							1.0,
							0.5,
						);
					}
			}
			lampAt.push([-1.0, 1.35, 0.82], [1.0, 1.35, 0.82]);
			iconY = 2.8;
		}
		const [vk, vp, va] = VENDOR[type],
			vendor = makeChar(vk, {
				kind: "vendor",
				pal: vp,
				acc: va ? [va] : [],
				accCol: va === "band" ? 0xf4ede0 : undefined,
			});
		vendor.root.userData.dyn = true;
		// keep every shopkeeper's face above the counter: short ones stand on a step, cart keepers stand beside their cart
		const fh =
			(vendor.sp.rig.neck + vendor.sp.rig.hc[1]) * vendor.root.scale.x;
		if (kind === "cart") {
			vendor.root.position.set(-1.12, 0, -0.12);
			vendor.root.rotation.y = 0.42;
		} else
			vendor.root.position.set(
				0,
				kind === "stall"
					? 0.12 + Math.max(0, 0.72 - fh)
					: type === "goldfish"
						? 0
						: Math.max(0, 0.72 - fh),
				kind === "stall" ? -0.2 : -0.3,
			);
		g.add(vendor.root);
		const hit = new THREE.Mesh(
			boxG(2.3, 3.2, 1.8),
			new THREE.MeshBasicMaterial(),
		);
		hit.visible = false;
		hit.position.y = 1.5;
		hit.userData.dyn = true;
		g.add(hit);
		bake(g);
		const iconS = new THREE.Sprite(
			new THREE.SpriteMaterial({
				map: ICON[type],
				depthWrite: false,
				transparent: true,
			}),
		);
		iconS.scale.setScalar(0.62);
		iconS.position.y = iconY;
		g.add(iconS);
		const badge = new THREE.Sprite(
			new THREE.SpriteMaterial({
				map: ICON.coin,
				depthWrite: false,
				transparent: true,
			}),
		);
		badge.scale.setScalar(0);
		badge.position.set(0.42, iconY + 0.26, 0);
		g.add(badge);
		const sign = new THREE.Mesh(
			new THREE.PlaneGeometry(0.62, 0.26),
			M_CLOSED,
		);
		sign.position.set(
			0,
			kind === "cart" ? 0.62 : 1.0,
			kind === "stall" ? 0.74 : kind === "cart" ? 0.45 : 0.86,
		);
		sign.visible = false;
		g.add(sign);
		return { g, lampAt, nMat, vendor, iconS, badge, hit, iconY, sign };
	}

	const ringGeo = new THREE.RingGeometry(0.15, 0.21, 32, 1);
	function makeRing() {
		const back = new THREE.Mesh(
			ringGeo,
			new THREE.MeshBasicMaterial({
				color: 0x1d2021,
				transparent: true,
				opacity: 0.8,
				depthTest: false,
			}),
		);
		const front = new THREE.Mesh(
			ringGeo.clone(),
			new THREE.MeshBasicMaterial({ color: 0x8ec07c, depthTest: false }),
		);
		front.position.z = 0.001;
		front.rotation.z = Math.PI / 2;
		front.scale.x = -1;
		back.add(front);
		back.renderOrder = 5;
		front.renderOrder = 6;
		back.visible = false;
		scene.add(back);
		return {
			back,
			set(p) {
				front.geometry.setDrawRange(0, Math.floor(p * 32) * 6);
			},
		};
	}

	// ---------- character kit: nine spirit species drawn with one instanced draw call per part ----------
	const SPH = (r, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h);
	const CONE = (r, h, s = 10) => new THREE.ConeGeometry(r, h, s);
	const CYL = (r1, r2, h, s = 14) => new THREE.CylinderGeometry(r1, r2, h, s);
	const TOR = (r, t, a = 8, b = 22) => new THREE.TorusGeometry(r, t, a, b);
	const CAP = (r, l) => new THREE.CapsuleGeometry(r, l, 4, 10);
	const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
	const LATHE = (pts, s = 22) =>
		new THREE.LatheGeometry(
			pts.map(([x, y]) => new THREE.Vector2(x, y)),
			s,
		);
	const TUBE = (pts, r, n = 16) =>
		new THREE.TubeGeometry(
			new THREE.CatmullRomCurve3(pts.map((p) => V(...p))),
			n,
			r,
			7,
		);
	const HP = Math.PI / 2,
		Z3 = [0, 0, 0];
	const _p = new THREE.Vector3(),
		_s = new THREE.Vector3(),
		_q = new THREE.Quaternion(),
		_e = new THREE.Euler(),
		_c = new THREE.Color();

	// paint: hex = fixed colour, 'A' / 'B' / 'C' = the character's palette slot, 'A.7' = that slot darkened
	function paintGeo(geo, paint, em = 0, keepUv = false) {
		const g = geo.index ? geo.toNonIndexed() : geo.clone();
		for (const k of Object.keys(g.attributes))
			if (k !== "position" && k !== "normal" && !(keepUv && k === "uv"))
				g.deleteAttribute(k);
		const n = g.attributes.position.count,
			col = new Float32Array(n * 3),
			mix = new Float32Array(n * 3),
			e = new Float32Array(n).fill(em);
		let c = [1, 1, 1],
			w = [0, 0, 0];
		if (typeof paint === "number") {
			_c.setHex(paint);
			c = [_c.r, _c.g, _c.b];
		} else {
			const k = paint.length > 1 ? +paint.slice(1) : 1;
			c = [k, k, k];
			w = [+(paint[0] === "A"), +(paint[0] === "B"), +(paint[0] === "C")];
		}
		for (let i = 0; i < n; i++) {
			col.set(c, i * 3);
			mix.set(w, i * 3);
		}
		g.setAttribute("color", new THREE.BufferAttribute(col, 3));
		g.setAttribute("aMix", new THREE.BufferAttribute(mix, 3));
		g.setAttribute("aEm", new THREE.BufferAttribute(e, 1));
		g.morphAttributes = {};
		g.clearGroups();
		return g;
	}
	function kit() {
		const list = [],
			o = {
				put(geo, paint, p = Z3, r = Z3, s = 1, em = 0) {
					const g = paintGeo(geo, paint, em),
						R = r || Z3;
					_q.setFromEuler(_e.set(R[0], R[1], R[2]));
					g.applyMatrix4(
						new THREE.Matrix4().compose(
							_p.set(p[0], p[1], p[2]),
							_q,
							typeof s === "number"
								? _s.set(s, s, s)
								: _s.set(s[0], s[1], s[2]),
						),
					);
					list.push(g);
					return o;
				},
				aim(geo, paint, p, d, s = 1, em = 0) {
					const g = paintGeo(geo, paint, em);
					_q.setFromUnitVectors(V(0, 1, 0), V(...d).normalize());
					g.applyMatrix4(
						new THREE.Matrix4().compose(
							_p.set(p[0], p[1], p[2]),
							_q,
							_s.set(s, s, s),
						),
					);
					list.push(g);
					return o;
				},
				geo: () => mergeGeometries(list),
			};
		return o;
	}
	const profR = (prof, y) => {
		for (let i = 1; i < prof.length; i++) {
			const [r0, y0] = prof[i - 1],
				[r1, y1] = prof[i];
			if (y >= y0 && y <= y1)
				return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0 || 1);
		}
		return 0;
	};

	// ---- faces: painted into one atlas, 4 expressions per species (open, blink, happy, excited) ----
	const INK = "#2a1e1e";
	const ell = (g, x, y, rx, ry, rot = 0) => {
		g.beginPath();
		g.ellipse(
			x,
			y,
			Math.max(0.1, rx),
			Math.max(0.1, ry),
			rot,
			0,
			Math.PI * 2,
		);
		g.fill();
	};
	const sparkle = (g, x, y, r) => {
		g.beginPath();
		for (let i = 0; i < 8; i++) {
			const a = (i * Math.PI) / 4,
				l = i % 2 ? r * 0.32 : r;
			g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
		}
		g.closePath();
		g.fill();
	};
	function eyeF(g, e, x, y, o) {
		const rx = o.rx,
			ry = o.ry;
		g.lineCap = g.lineJoin = "round";
		g.strokeStyle = o.ink || INK;
		if (e === 1) {
			g.lineWidth = o.lw || 5;
			g.beginPath();
			g.moveTo(x - rx, y + 2);
			g.quadraticCurveTo(x, y + rx * 0.75, x + rx, y + 2);
			g.stroke();
			return;
		}
		if (e === 2) {
			g.lineWidth = (o.lw || 5) + 0.6;
			g.beginPath();
			g.moveTo(x - rx, y + 5);
			g.quadraticCurveTo(x, y - rx * 1.1, x + rx, y + 5);
			g.stroke();
			return;
		}
		const k = e === 3 ? 1.12 : 1;
		if (o.white) {
			g.fillStyle = "#fbf8f0";
			ell(g, x, y, rx * k + 4, ry * k + 4);
		}
		g.fillStyle = o.ink || INK;
		ell(g, x, y, rx * k, ry * k);
		if (o.iris) {
			const gr = g.createLinearGradient(0, y - ry, 0, y + ry);
			gr.addColorStop(0, o.iris2 || o.iris);
			gr.addColorStop(1, o.iris);
			g.fillStyle = gr;
			ell(g, x, y + ry * 0.1, rx * 0.8 * k, ry * 0.78 * k);
			g.fillStyle = INK;
			if (o.slit) ell(g, x, y + ry * 0.06, rx * 0.2 * k, ry * 0.64 * k);
			else ell(g, x, y + ry * 0.12, rx * 0.46 * k, ry * 0.48 * k);
		}
		g.fillStyle = "#fff";
		ell(g, x - rx * 0.3, y - ry * 0.36, rx * 0.36 * k, ry * 0.29 * k);
		ell(g, x + rx * 0.34, y + ry * 0.4, rx * 0.16 * k, ry * 0.13 * k);
		if (e === 3) sparkle(g, x + rx * 0.95, y - ry * 1.05, rx * 0.45);
	}
	const eyes = (g, e, o) => {
		eyeF(g, e, -o.x, o.y, o);
		eyeF(g, e, o.x, o.y, o);
	};
	const blushF = (g, x, y, rx = 12, ry = 6, a = 0.5) => {
		g.fillStyle = `rgba(242,108,136,${a})`;
		ell(g, -x, y, rx, ry);
		ell(g, x, y, rx, ry);
	};
	function mouthF(g, kind, y, e, s = 1) {
		g.strokeStyle = INK;
		g.lineWidth = 3.6 * Math.min(1.4, s);
		g.lineCap = g.lineJoin = "round";
		if (e === 2) {
			g.fillStyle = "#5c1f26";
			g.beginPath();
			g.moveTo(-9 * s, y - 2);
			g.quadraticCurveTo(0, y + 15 * s, 9 * s, y - 2);
			g.closePath();
			g.fill();
			g.fillStyle = "#ef7d8c";
			ell(g, 0, y + 6 * s, 4.6 * s, 2.8 * s);
			return;
		}
		if (e === 3) {
			g.fillStyle = "#5c1f26";
			ell(g, 0, y + 3, 5.5 * s, 7 * s);
			g.fillStyle = "#ef7d8c";
			ell(g, 0, y + 6 * s, 3.2 * s, 2.2 * s);
			return;
		}
		g.beginPath();
		if (kind === "w") {
			g.arc(-5 * s, y, 5 * s, 0.2, Math.PI - 0.2);
			g.stroke();
			g.beginPath();
			g.arc(5 * s, y, 5 * s, 0.2, Math.PI - 0.2);
		} else g.arc(0, y - 6 * s, 8 * s, 0.5, Math.PI - 0.5);
		g.stroke();
		if (kind === "fang") {
			g.fillStyle = "#fff";
			g.beginPath();
			g.moveTo(3 * s, y + 1);
			g.lineTo(9 * s, y);
			g.lineTo(6.5 * s, y + 7 * s);
			g.closePath();
			g.fill();
		}
	}

	// ---- species ----
	const PROF_CHOCHIN = [
		[0, 0.06],
		[0.17, 0.06],
		[0.24, 0.11],
		[0.285, 0.2],
		[0.305, 0.3],
		[0.305, 0.64],
		[0.285, 0.74],
		[0.24, 0.83],
		[0.17, 0.88],
		[0, 0.88],
	];
	const PROF_KASA = [
		[0, -0.02],
		[0.37, 0],
		[0.39, 0.025],
		[0.31, 0.14],
		[0.2, 0.3],
		[0.1, 0.44],
		[0.03, 0.54],
		[0, 0.57],
	];
	const PROF_WISP = [
		[0, 0.12],
		[0.15, 0.13],
		[0.245, 0.2],
		[0.29, 0.32],
		[0.29, 0.46],
		[0.245, 0.58],
		[0.16, 0.69],
		[0.07, 0.78],
		[0, 0.82],
	];
	const SPECIES = {
		fox: {
			name: "fox spirit",
			gait: "walk",
			top: 1.24,
			sc: 0.93,
			w: 1.2,
			glow: 0.2,
			acc: ["band", "mask", "flower", "band"],
			pal: [
				[0xe8873a, 0xfff1dc, 0xc8322a],
				[0xf3ede2, 0xffffff, 0xc8322a],
				[0xd9a441, 0xfff3d6, 0x3f6fb5],
				[0xa9b3cc, 0xf4f6fb, 0x7a4fb0],
			],
			rig: {
				neck: 0.5,
				hc: [0, 0.26, 0],
				hr: [0.305, 0.281, 0.29],
				arm: [0.19, 0.4, 0.03],
				foot: [0.1, 0.03],
				limb: "A",
				tail: [0, 0.2, -0.16],
			},
			build: () => ({
				body: kit()
					.put(SPH(0.2), "A", [0, 0.27, 0], 0, [1, 1.12, 0.95])
					.put(SPH(0.14), "B", [0, 0.25, 0.095], 0, [0.95, 1.05, 0.6])
					.put(TOR(0.155, 0.045), "C", [0, 0.45, 0], [HP, 0, 0])
					.put(SPH(0.06), "C", [0.09, 0.41, 0.14], 0, [1, 0.8, 0.6])
					.geo(),
				head: kit()
					.put(
						SPH(0.29, 18, 14),
						"A",
						[0, 0.26, 0],
						0,
						[1.05, 0.97, 1],
					)
					.put(SPH(0.12), "B", [0, 0.15, 0.2], 0, [1.15, 0.72, 1])
					.put(SPH(0.034), 0x2a1d1a, [0, 0.19, 0.32])
					.put(SPH(0.1), "B", [-0.2, 0.15, 0.1], 0, [1, 0.8, 0.8])
					.put(SPH(0.1), "B", [0.2, 0.15, 0.1], 0, [1, 0.8, 0.8])
					.put(
						CONE(0.11, 0.28),
						"A",
						[-0.19, 0.6, -0.02],
						[0, 0, 0.36],
					)
					.put(
						CONE(0.11, 0.28),
						"A",
						[0.19, 0.6, -0.02],
						[0, 0, -0.36],
					)
					.put(
						CONE(0.066, 0.18),
						"B",
						[-0.183, 0.585, 0.04],
						[0, 0, 0.36],
					)
					.put(
						CONE(0.066, 0.18),
						"B",
						[0.183, 0.585, 0.04],
						[0, 0, -0.36],
					)
					.put(
						CONE(0.043, 0.09),
						0x3a2620,
						[-0.223, 0.69, -0.02],
						[0, 0, 0.36],
					)
					.put(
						CONE(0.043, 0.09),
						0x3a2620,
						[0.223, 0.69, -0.02],
						[0, 0, -0.36],
					)
					.geo(),
				tail: kit()
					.put(SPH(0.1), "A", [0, 0.02, -0.06])
					.put(SPH(0.14), "A", [0, 0.12, -0.18])
					.put(SPH(0.155), "A", [0, 0.27, -0.25])
					.put(SPH(0.13), "A", [0, 0.42, -0.22])
					.put(SPH(0.095), "B", [0, 0.53, -0.15])
					.geo(),
			}),
			face(g, e) {
				g.fillStyle = "#d4342c";
				ell(g, -22, -22, 8, 4, -0.25);
				ell(g, 22, -22, 8, 4, 0.25);
				g.strokeStyle = "#d4342c";
				g.lineWidth = 3;
				g.lineCap = "round";
				for (const sd of [-1, 1]) {
					g.beginPath();
					g.moveTo(sd * 58, 26);
					g.lineTo(sd * 72, 20);
					g.moveTo(sd * 59, 34);
					g.lineTo(sd * 73, 31);
					g.stroke();
				}
				eyes(g, e, {
					x: 33,
					y: 8,
					rx: 15,
					ry: 19,
					iris: "#d9822b",
					iris2: "#f6c35c",
				});
				blushF(g, 50, 38, 11, 5.5, 0.45);
			},
		},
		tanuki: {
			name: "tanuki",
			gait: "walk",
			top: 1.08,
			sc: 0.95,
			w: 1.1,
			glow: 0.2,
			acc: ["band", "hat", "hat"],
			pal: [
				[0x8a6446, 0xf2dfbd, 0x3b2c24],
				[0x7d7a78, 0xeeeae4, 0x2e2b2b],
				[0xa8784a, 0xf6e6c8, 0x4a3426],
			],
			rig: {
				neck: 0.47,
				hc: [0, 0.25, 0],
				hr: [0.3, 0.269, 0.28],
				arm: [0.235, 0.36, 0.04],
				foot: [0.12, 0.03],
				limb: "C",
				tail: [0, 0.2, -0.2],
			},
			build: () => ({
				body: kit()
					.put(SPH(0.245), "A", [0, 0.28, 0], 0, [1.1, 1, 1.02])
					.put(SPH(0.185), "B", [0, 0.26, 0.12], 0, [1, 1.05, 0.52])
					.geo(),
				head: kit()
					.put(
						SPH(0.28, 18, 14),
						"A",
						[0, 0.25, 0],
						0,
						[1.07, 0.96, 1],
					)
					.put(SPH(0.11), "B", [0, 0.14, 0.21], 0, [1.2, 0.72, 0.95])
					.put(SPH(0.036), 0x231a17, [0, 0.18, 0.315])
					.put(SPH(0.085), "C", [-0.2, 0.45, -0.03], 0, [1, 1, 0.6])
					.put(SPH(0.085), "C", [0.2, 0.45, -0.03], 0, [1, 1, 0.6])
					.put(
						SPH(0.15, 10, 6),
						0x6f9d3c,
						[0.03, 0.56, 0.02],
						[-0.35, 0.5, 0.2],
						[0.5, 0.07, 1],
					)
					.put(
						CYL(0.01, 0.01, 0.08, 5),
						0x4f7a2a,
						[0, 0.55, -0.11],
						[0.7, 0, 0],
					)
					.geo(),
				tail: kit()
					.put(SPH(0.1), "A", [0, 0, -0.06])
					.put(SPH(0.115), "C", [0, 0.05, -0.16])
					.put(SPH(0.12), "A", [0, 0.12, -0.25])
					.put(SPH(0.1), "C", [0, 0.2, -0.31])
					.geo(),
			}),
			face(g, e) {
				g.fillStyle = "#3b2c24";
				ell(g, -32, 10, 27, 23, 0.35);
				ell(g, 32, 10, 27, 23, -0.35);
				eyes(g, e, {
					x: 32,
					y: 8,
					rx: 13,
					ry: 16,
					white: true,
					ink: "#1c1412",
				});
				blushF(g, 56, 40, 9, 5, 0.5);
			},
		},
		neko: {
			name: "two-tailed cat",
			gait: "walk",
			top: 1.08,
			sc: 0.93,
			w: 1.2,
			glow: 0.2,
			acc: ["flower", "band", "flower"],
			pal: [
				[0xf6f1e8, 0xe8954a, 0xd23a3a],
				[0x34313b, 0x34313b, 0x9b5de5],
				[0xe8984f, 0xfff0db, 0x3b82c4],
				[0x9a9cab, 0xefeff4, 0xd2463a],
			],
			rig: {
				neck: 0.5,
				hc: [0, 0.25, 0],
				hr: [0.319, 0.27, 0.29],
				arm: [0.19, 0.39, 0.04],
				foot: [0.1, 0.03],
				limb: "A",
				tail: [0, 0.16, -0.16],
			},
			build: () => ({
				body: kit()
					.put(SPH(0.2), "A", [0, 0.27, 0], 0, [1, 1.12, 0.95])
					.put(SPH(0.13), "B", [-0.1, 0.33, -0.1], 0, [1, 1, 0.8])
					.put(TOR(0.15, 0.03), "C", [0, 0.45, 0], [HP, 0, 0])
					.put(SPH(0.045), 0xf0c341, [0, 0.41, 0.165], 0, 1, 0.5)
					.geo(),
				head: kit()
					.put(
						SPH(0.29, 18, 14),
						"A",
						[0, 0.25, 0],
						0,
						[1.1, 0.93, 1],
					)
					.put(SPH(0.12), "B", [0.12, 0.39, -0.07])
					.put(
						CONE(0.11, 0.21),
						"A",
						[-0.21, 0.53, -0.01],
						[0, 0, 0.28],
					)
					.put(
						CONE(0.11, 0.21),
						"A",
						[0.21, 0.53, -0.01],
						[0, 0, -0.28],
					)
					.put(
						CONE(0.065, 0.14),
						0xf2a6b0,
						[-0.205, 0.515, 0.04],
						[0, 0, 0.28],
					)
					.put(
						CONE(0.065, 0.14),
						0xf2a6b0,
						[0.205, 0.515, 0.04],
						[0, 0, -0.28],
					)
					.put(
						SPH(0.066),
						0xfffaf2,
						[-0.055, 0.15, 0.245],
						0,
						[1, 0.8, 0.8],
					)
					.put(
						SPH(0.066),
						0xfffaf2,
						[0.055, 0.15, 0.245],
						0,
						[1, 0.8, 0.8],
					)
					.put(SPH(0.026), 0xf08a9a, [0, 0.19, 0.292])
					.geo(),
				tail: kit()
					.put(
						TUBE(
							[
								[0, 0, 0],
								[-0.05, 0.05, -0.1],
								[-0.13, 0.2, -0.14],
								[-0.16, 0.38, -0.08],
								[-0.1, 0.48, 0],
							],
							0.042,
						),
						"A",
					)
					.put(
						TUBE(
							[
								[0, 0, 0],
								[0.05, 0.05, -0.1],
								[0.13, 0.2, -0.14],
								[0.16, 0.38, -0.08],
								[0.1, 0.48, 0],
							],
							0.042,
						),
						"A",
					)
					.put(SPH(0.05), "B", [-0.1, 0.48, 0])
					.put(SPH(0.05), "B", [0.1, 0.48, 0])
					.geo(),
			}),
			face(g, e) {
				eyes(g, e, {
					x: 34,
					y: 6,
					rx: 16,
					ry: 19,
					iris: "#e2b62f",
					iris2: "#f7e27a",
					slit: true,
				});
				g.strokeStyle = "rgba(60,44,44,.85)";
				g.lineWidth = 2.4;
				g.lineCap = "round";
				for (const sd of [-1, 1])
					for (const k of [-1, 0, 1]) {
						g.beginPath();
						g.moveTo(sd * 56, 34 + k * 6);
						g.lineTo(sd * 80, 30 + k * 10);
						g.stroke();
					}
				blushF(g, 52, 30, 10, 5, 0.45);
			},
		},
		kappa: {
			name: "kappa",
			gait: "walk",
			top: 1.06,
			sc: 0.94,
			w: 0.8,
			glow: 0.2,
			acc: ["flower"],
			pal: [
				[0x6cae4f, 0x7b5e3a, 0xf0b93a],
				[0x4f9f8f, 0x5d6b3a, 0xf2c14e],
				[0x8fbf4a, 0x8a5a3a, 0xe8a83a],
			],
			rig: {
				neck: 0.5,
				hc: [0, 0.24, 0],
				hr: [0.28, 0.28, 0.28],
				arm: [0.2, 0.38, 0.05],
				foot: [0.11, 0.05],
				footS: [1.35, 1, 1.25],
				limb: "A",
			},
			build: () => {
				const h = kit()
					.put(SPH(0.28, 18, 14), "A", [0, 0.24, 0])
					.put(SPH(0.1), "C", [0, 0.12, 0.255], 0, [1.35, 0.42, 1.05])
					.put(
						TOR(0.205, 0.05, 6, 18),
						0x2f5d34,
						[0, 0.42, 0],
						[HP, 0, 0],
					)
					.put(
						CYL(0.17, 0.15, 0.045, 18),
						0xeef3f2,
						[0, 0.475, 0],
						0,
						1,
						0.15,
					)
					.put(
						CYL(0.135, 0.135, 0.012, 18),
						0x86d3f2,
						[0, 0.5, 0],
						0,
						1,
						0.6,
					);
				for (let i = 0; i < 9; i++) {
					const a = (i / 9) * Math.PI * 2 + 0.3;
					h.aim(
						CONE(0.045, 0.12, 5),
						0x2f5d34,
						[Math.cos(a) * 0.25, 0.39, Math.sin(a) * 0.25],
						[Math.cos(a), -0.35, Math.sin(a)],
					);
				}
				return {
					body: kit()
						.put(SPH(0.21), "A", [0, 0.27, 0], 0, [1, 1.1, 0.95])
						.put(
							SPH(0.15),
							0xe3e6a6,
							[0, 0.25, 0.1],
							0,
							[0.92, 1.05, 0.55],
						)
						.put(
							SPH(0.21),
							"B",
							[0, 0.3, -0.12],
							0,
							[1.03, 1.12, 0.6],
						)
						.put(
							TOR(0.2, 0.022, 6, 24),
							0xd8c58a,
							[0, 0.3, -0.085],
							0,
							[1.03, 1.12, 1],
						)
						.geo(),
					head: h.geo(),
				};
			},
			face(g, e) {
				eyes(g, e, { x: 33, y: 2, rx: 14, ry: 17, white: true });
				blushF(g, 52, 30, 10, 5, 0.45);
			},
		},
		chochin: {
			name: "lantern ghost",
			gait: "hop",
			top: 0.98,
			sc: 0.95,
			w: 0.7,
			glow: 0.9,
			faceEm: 0.9,
			acc: [],
			faceProf: [PROF_CHOCHIN, 0.29, 0.65, 1.8],
			pal: [
				[0xf4e6c8, 0x2b2422, 0xe0475e],
				[0xe5533d, 0x2b2422, 0xf6c35a],
				[0xf3c34f, 0x2b2422, 0xe0475e],
			],
			rig: {
				neck: 0.02,
				hc: [0, 0.47, 0],
				hr: [0.31, 0.3, 0.31],
				arm: [0.3, 0.42, 0.03],
				armS: 0.68,
				limb: "A",
				propY: 0.98,
			},
			build: () => {
				const prof = PROF_CHOCHIN,
					k = kit().put(LATHE(prof), "A", Z3, Z3, 1, 0.9);
				for (const y of [0.15, 0.24, 0.7, 0.79])
					k.put(
						TOR(profR(prof, y) + 0.002, 0.007, 4, 26),
						"A.72",
						[0, y, 0],
						[HP, 0, 0],
						1,
						0.45,
					);
				k.put(CYL(0.18, 0.18, 0.07), "B", [0, 0.06, 0])
					.put(CYL(0.18, 0.18, 0.07), "B", [0, 0.88, 0])
					.put(TOR(0.05, 0.012, 5, 12), "B", [0, 0.95, 0]);
				k.put(
					CAP(0.045, 0.1),
					"C",
					[0, 0.29, 0.33],
					[-0.5, 0, 0],
					[1.4, 1, 0.55],
				);
				return { head: k.geo() };
			},
			face(g, e) {
				g.strokeStyle = "rgba(120,84,52,.4)";
				g.lineWidth = 3;
				for (const y of [-54, -36, 48]) {
					g.beginPath();
					g.moveTo(-76, y);
					g.lineTo(76, y);
					g.stroke();
				}
				eyeF(g, e, 0, -14, { rx: 30, ry: 34, white: true, lw: 7 });
				g.fillStyle = "#5c1f26";
				g.beginPath();
				g.moveTo(-40, 22);
				g.quadraticCurveTo(0, e === 3 ? 62 : 52, 40, 22);
				g.quadraticCurveTo(0, 34, -40, 22);
				g.fill();
				blushF(g, 54, 18, 12, 6, 0.5);
			},
		},
		kasa: {
			name: "umbrella spirit",
			gait: "hop1",
			top: 0.98,
			sc: 0.96,
			w: 0.7,
			glow: 0.2,
			acc: [],
			faceProf: [PROF_KASA, 0.1, 0.38, 1.7],
			pal: [
				[0x7b3f98, 0xf4ead2, 0xe0475e],
				[0xc8423a, 0xf4ead2, 0xe0475e],
				[0x3f6fb0, 0xf4ead2, 0xe0475e],
				[0x3f8f6a, 0xf4ead2, 0xe0475e],
			],
			rig: {
				neck: 0.33,
				hc: [0, 0.22, 0],
				hr: [0.3, 0.3, 0.3],
				extra: [0, 0.33, 0],
				propY: 0.7,
			},
			build: () => {
				return {
					head: kit()
						.put(LATHE(PROF_KASA, 24), "A")
						.put(
							TOR(0.37, 0.02, 5, 26),
							"B",
							[0, 0.035, 0],
							[HP, 0, 0],
						)
						.put(
							TOR(0.07, 0.016, 5, 14),
							"B",
							[0, 0.5, 0],
							[HP, 0, 0],
						)
						.put(CYL(0.025, 0.03, 0.12), 0x3b2a22, [0, 0.6, 0])
						.put(TOR(0.03, 0.008, 4, 10), 0x3b2a22, [0, 0.67, 0])
						.put(
							CAP(0.05, 0.14),
							"C",
							[0, 0.06, 0.31],
							[-0.35, 0, 0],
							[1.4, 1, 0.5],
						)
						.geo(),
					extra: kit()
						.put(CYL(0.032, 0.03, 0.27, 8), 0xe6d2ae, [0, -0.14, 0])
						.put(BOX(0.13, 0.035, 0.22), 0x7a5236, [0, -0.29, 0.02])
						.put(BOX(0.12, 0.04, 0.03), 0x4a3222, [0, -0.325, 0.09])
						.put(
							BOX(0.12, 0.04, 0.03),
							0x4a3222,
							[0, -0.325, -0.05],
						)
						.put(
							TOR(0.035, 0.01, 4, 10),
							0xd23a3a,
							[0, -0.265, 0.07],
							[HP, 0, 0],
						)
						.geo(),
				};
			},
			face(g, e) {
				eyeF(g, e, 0, -10, { rx: 30, ry: 36, white: true, lw: 7 });
				mouthF(g, "smile", 46, e === 1 ? 0 : e, 1.4);
				blushF(g, 44, 30, 11, 6, 0.5);
			},
		},
		wisp: {
			name: "hitodama wisp",
			gait: "float",
			top: 1.0,
			sc: 0.95,
			w: 1.3,
			glow: 1,
			faceEm: 0.55,
			acc: ["flower"],
			faceProf: [PROF_WISP, 0.25, 0.6, 1.6],
			pal: [
				[0xcdeee0, 0x9fd8ff, 0xffffff],
				[0xdcd2f5, 0xffc4ec, 0xffffff],
				[0xcfe3f6, 0x9fc4ff, 0xffffff],
				[0xf8dcc4, 0xffc070, 0xffffff],
			],
			rig: {
				neck: 0,
				hc: [0, 0.41, 0],
				hr: [0.295, 0.295, 0.295],
				arm: [0.27, 0.36, 0.06],
				armS: 0.75,
				limb: "A",
				extra: [0, 0.78, -0.02],
				extraOn: "head",
			},
			build: () => ({
				head: kit().put(LATHE(PROF_WISP), "A", Z3, Z3, 1, 0.55).geo(),
				extra: kit()
					.put(
						CONE(0.085, 0.24, 8),
						"B",
						[0, 0.1, -0.02],
						[-0.25, 0, 0],
						1,
						1.3,
					)
					.put(
						CONE(0.055, 0.16, 8),
						"B",
						[0.06, 0.04, -0.04],
						[-0.15, 0, -0.55],
						1,
						1.3,
					)
					.put(
						CONE(0.055, 0.15, 8),
						"B",
						[-0.06, 0.04, -0.03],
						[-0.2, 0, 0.55],
						1,
						1.3,
					)
					.geo(),
			}),
			face(g, e) {
				eyes(g, e, { x: 31, y: 8, rx: 15, ry: 20 });
				blushF(g, 50, 36, 12, 6, 0.55);
				mouthF(g, "w", 38, e, 0.8);
			},
		},
		oni: {
			name: "little oni",
			gait: "walk",
			top: 1.14,
			sc: 0.92,
			w: 0.8,
			glow: 0.2,
			acc: ["band"],
			pal: [
				[0xd9473b, 0xf2c230, 0x2b2226],
				[0x4f78c8, 0xf2c230, 0x2b2226],
				[0xe58aa8, 0xf2c230, 0xf3ead8],
				[0x5aa05a, 0xf2c230, 0x2b2226],
			],
			rig: {
				neck: 0.51,
				hc: [0, 0.25, 0],
				hr: [0.291, 0.272, 0.28],
				arm: [0.2, 0.39, 0.04],
				foot: [0.1, 0.03],
				limb: "A",
			},
			build: () => {
				const b = kit().put(
					SPH(0.2),
					"A",
					[0, 0.3, 0],
					0,
					[1, 1.05, 0.95],
				);
				[0.1, 0.145, 0.19, 0.235].forEach((y, i) =>
					b.put(
						CYL(0.212, 0.218, 0.047, 16),
						i % 2 ? 0x2b2226 : "B",
						[0, y, 0],
					),
				);
				return {
					body: b.geo(),
					head: kit()
						.put(
							SPH(0.28, 18, 14),
							"A",
							[0, 0.25, 0],
							0,
							[1.04, 0.97, 1],
						)
						.put(SPH(0.13), "C", [0, 0.46, -0.06])
						.put(SPH(0.12), "C", [-0.14, 0.42, -0.1])
						.put(SPH(0.12), "C", [0.14, 0.42, -0.1])
						.put(SPH(0.13), "C", [0, 0.36, -0.2])
						.put(SPH(0.1), "C", [-0.2, 0.3, -0.13])
						.put(SPH(0.1), "C", [0.2, 0.3, -0.13])
						.put(
							CONE(0.05, 0.17, 8),
							0xf6ecd2,
							[-0.12, 0.56, 0.07],
							[0.2, 0, 0.25],
						)
						.put(
							CONE(0.05, 0.17, 8),
							0xf6ecd2,
							[0.12, 0.56, 0.07],
							[0.2, 0, -0.25],
						)
						.geo(),
				};
			},
			face(g, e) {
				g.strokeStyle = INK;
				g.lineWidth = 6;
				g.lineCap = "round";
				if (e !== 2)
					for (const sd of [-1, 1]) {
						g.beginPath();
						g.moveTo(sd * 18, -16);
						g.lineTo(sd * 46, -26);
						g.stroke();
					}
				eyes(g, e, { x: 32, y: 8, rx: 14, ry: 17 });
				blushF(g, 52, 34, 10, 5, 0.5);
				mouthF(g, "fang", 40, e, 0.9);
			},
		},
		daruma: {
			name: "daruma",
			gait: "rock",
			top: 0.74,
			sc: 1,
			w: 0.6,
			glow: 0.2,
			acc: [],
			pal: [
				[0xd23a30, 0xf6eedd, 0xe7b43c],
				[0xe7b43c, 0xf6eedd, 0xd23a30],
				[0xf2ede2, 0xf6eedd, 0xd23a30],
				[0x2f2d38, 0xf6eedd, 0xe7b43c],
			],
			rig: {
				neck: 0,
				hc: [0, 0.36, 0],
				hr: [0.33, 0.337, 0.317],
				propY: 0.7,
			},
			build: () => ({
				head: kit()
					.put(
						SPH(0.33, 22, 16),
						"A",
						[0, 0.36, 0],
						0,
						[1, 1.02, 0.96],
					)
					.put(TOR(0.25, 0.018, 5, 28), "C", [0, 0.14, 0], [HP, 0, 0])
					.put(TOR(0.285, 0.014, 5, 28), "C", [0, 0.2, 0], [HP, 0, 0])
					.geo(),
			}),
			face(g, e) {
				g.fillStyle = "#f9f2e3";
				ell(g, 0, 0, 62, 50);
				g.strokeStyle = INK;
				g.lineWidth = 7;
				g.lineCap = "round";
				for (const sd of [-1, 1]) {
					g.beginPath();
					g.moveTo(sd * 46, -18);
					g.quadraticCurveTo(sd * 30, -40, sd * 10, -24);
					g.stroke();
				}
				eyes(g, e, { x: 26, y: 0, rx: 12, ry: 15 });
				g.lineWidth = 5;
				for (const sd of [-1, 1]) {
					g.beginPath();
					g.moveTo(sd * 3, 22);
					g.bezierCurveTo(sd * 12, 34, sd * 32, 34, sd * 38, 20);
					g.stroke();
				}
				blushF(g, 46, 18, 9, 5, 0.5);
				mouthF(g, "smile", 40, e === 1 ? 0 : e, 0.55);
			},
		},
	};
	const SP_LIST = Object.entries(SPECIES).map(
		([k, sp], i) => ((sp.key = k), (sp.i = i), sp),
	);
	const SPAWN_W = SP_LIST.reduce((a, sp) => a + sp.w, 0);
	const NAMES = [
		"Kon",
		"Pon",
		"Mochi",
		"Yuzu",
		"Hoshi",
		"Tama",
		"Kiku",
		"Sora",
		"Momo",
		"Kuro",
		"Shiro",
		"Ume",
		"Tsuki",
		"Hana",
		"Kumo",
		"Azuki",
		"Kinako",
		"Natsu",
		"Fuku",
		"Riku",
		"Suzu",
		"Nori",
		"Mikan",
		"Koto",
		"Hotaru",
		"Ame",
		"Kaze",
		"Taro",
		"Chibi",
		"Sumi",
		"Hinata",
		"Botan",
		"Kaede",
		"Ringo",
		"Mugi",
		"Tofu",
		"Daifuku",
		"Hiyori",
		"Nagi",
		"Uni",
	];

	// ---- shared material: palette tints, per-vertex glow, rim light and a dithered fade, all per instance ----
	const rimU = { value: 0.3 },
		rimC = { value: new THREE.Color(0.55, 0.62, 0.78) },
		featU = { value: 0.1 },
		selfU = { value: 0.1 };
	function charMaterial(face) {
		const m = new THREE.MeshStandardMaterial({
			vertexColors: true,
			roughness: 0.6,
			metalness: 0,
		});
		m.customProgramCacheKey = () => (face ? "char-face" : "char-body");
		m.onBeforeCompile = (sh) => {
			Object.assign(sh.uniforms, {
				uRim: rimU,
				uRimC: rimC,
				uFeat: featU,
				uSelf: selfU,
				uFace: { value: faceAtlas },
			});
			sh.vertexShader = sh.vertexShader
				.replace(
					"#include <common>",
					`#include <common>
        attribute vec3 aMix; attribute float aEm; attribute vec3 iTA; attribute vec3 iTB; attribute vec3 iTC; attribute vec2 iAE;
        ${face ? "attribute vec2 iCell; varying vec2 vFUv;" : ""} varying float vEm; varying float vIA;`,
				)
				.replace(
					"#include <color_vertex>",
					`vColor = color.rgb * mix(vec3(1.0), iTA, aMix.x) * mix(vec3(1.0), iTB, aMix.y) * mix(vec3(1.0), iTC, aMix.z);
        vEm = aEm * iAE.y; vIA = iAE.x; ${face ? "vFUv = uv * 0.125 + iCell;" : ""}`,
				);
			sh.fragmentShader = sh.fragmentShader
				.replace(
					"#include <common>",
					`#include <common>
        uniform float uRim; uniform vec3 uRimC; uniform float uFeat; uniform float uSelf; uniform sampler2D uFace; varying float vEm; varying float vIA; ${face ? "varying vec2 vFUv;" : ""}`,
				)
				.replace(
					"#include <clipping_planes_fragment>",
					`#include <clipping_planes_fragment>
        if (vIA < .995 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) > vIA) discard;`,
				)
				.replace(
					"#include <color_fragment>",
					`#include <color_fragment>
        vec3 baseC = diffuseColor.rgb; float featA = 0.0; vec3 featC = vec3(0.0);
        ${face ? "vec4 ft = texture2D(uFace, vFUv); diffuseColor.rgb = mix(diffuseColor.rgb, ft.rgb, ft.a); featA = ft.a; featC = ft.rgb * ft.a;" : ""}`,
				)
				.replace(
					"#include <emissivemap_fragment>",
					`#include <emissivemap_fragment>
        float fr = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        totalEmissiveRadiance += baseC * vEm * (1.0 - featA) + featC * uFeat + diffuseColor.rgb * uSelf + uRimC * (fr * fr * fr * fr) * uRim;`,
				);
		};
		return m;
	}
	const charMat = charMaterial(false),
		faceMat = charMaterial(true);
	const CHAR_MAX = 200,
		PARTS = [];
	function partMesh(geo, mat = charMat, max = CHAR_MAX) {
		const g = geo.clone(),
			P = { n: 0, max };
		const ia = (n, k) => {
			const a = new THREE.InstancedBufferAttribute(
				new Float32Array(max * k),
				k,
			);
			a.setUsage(THREE.DynamicDrawUsage);
			g.setAttribute(n, a);
			return a;
		};
		P.ta = ia("iTA", 3);
		P.tb = ia("iTB", 3);
		P.tc = ia("iTC", 3);
		P.ae = ia("iAE", 2);
		if (mat === faceMat) P.cell = ia("iCell", 2);
		P.mesh = new THREE.InstancedMesh(g, mat, max);
		P.mesh.count = 0;
		P.mesh.frustumCulled = false;
		P.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		scene.add(P.mesh);
		PARTS.push(P);
		return P;
	}
	const faceShell = (geo) => paintGeo(geo, "A", 1, true);
	// sphere heads share one face cap; lathe heads (lantern, umbrella, wisp) get a patch cut from their own profile
	const FACE_SPH = partMesh(
		faceShell(
			new THREE.SphereGeometry(
				1,
				24,
				16,
				HP - 0.75,
				1.5,
				HP - 0.62,
				1.12,
			),
		),
		faceMat,
	);
	function lathePatch(prof, y0, y1, phi, n = 14) {
		const pts = [];
		for (let j = 0; j <= n; j++) {
			const y = y0 + ((y1 - y0) * j) / n;
			pts.push(new THREE.Vector2(profR(prof, y) * 1.016, y));
		}
		let len = 0;
		for (let j = 1; j < pts.length; j++)
			len += pts[j].distanceTo(pts[j - 1]);
		return {
			geo: new THREE.LatheGeometry(pts, 20, -phi / 2, phi),
			aspect: (profR(prof, (y0 + y1) / 2) * 1.016 * phi) / len,
		};
	}
	for (const sp of SP_LIST) {
		const R = sp.rig,
			parts = sp.build();
		sp.P = {};
		for (const k of ["body", "head", "tail", "extra"])
			if (parts[k]) sp.P[k] = partMesh(parts[k]);
		if (sp.faceProf) {
			const lp = lathePatch(...sp.faceProf);
			sp.FP = partMesh(faceShell(lp.geo), faceMat);
			sp.aspect = lp.aspect;
			R.face = [0, 0, 0];
			R.faceS = [1, 1, 1];
		} else {
			sp.FP = FACE_SPH;
			sp.aspect = 1.339;
			R.face = R.hc;
			R.faceS = R.hr.map((v) => v * 1.016);
		}
		sp.faceEm = sp.faceEm || 0;
	}
	// face atlas: 8 x 8 cells of 128 px; species i uses row i>>1, columns (i%2)*4 + expression
	const FA = 128;
	const faceAtlas = canvasTex(FA * 8, FA * 8, (g) => {
		for (const sp of SP_LIST)
			for (let e = 0; e < 4; e++) {
				const cx = ((sp.i % 2) * 4 + e) * FA,
					cy = (sp.i >> 1) * FA;
				g.save();
				g.beginPath();
				g.rect(cx + 2, cy + 2, FA - 4, FA - 4);
				g.clip();
				g.translate(cx + FA / 2, cy + FA / 2);
				g.scale(1 / sp.aspect, 1);
				sp.face(g, e);
				g.restore();
			}
	});
	const ARM_P = partMesh(
		kit().put(CAP(0.062, 0.09), "A", [0, -0.1, 0]).geo(),
		charMat,
		CHAR_MAX * 2,
	);
	const FOOT_P = partMesh(
		kit()
			.put(SPH(0.075, 10, 8), "A", [0, 0, 0.02], Z3, [1, 0.62, 1.3])
			.geo(),
		charMat,
		CHAR_MAX * 2,
	);

	// accessories sit on the head; props are held in the right hand (or balanced on top when there are no arms)
	const ACC_P = {
		band: partMesh(
			kit()
				.put(TOR(1, 0.085, 6, 30), "A", Z3, [HP, 0, 0])
				.put(SPH(0.16, 8, 6), "A", [-0.42, 0, -0.94], Z3, [1, 0.9, 0.7])
				.put(CAP(0.07, 0.32), "A", [-0.52, -0.24, -0.98], [0.2, 0, 0.5])
				.geo(),
		),
		hat: partMesh(
			kit()
				.put(CONE(1, 0.4, 18), "A", [0, 0.2, 0])
				.put(TOR(0.98, 0.03, 4, 28), "A.75", [0, 0.01, 0], [HP, 0, 0])
				.put(SPH(0.1, 8, 6), "A.7", [0, 0.42, 0])
				.geo(),
		),
		mask: partMesh(
			kit()
				.put(SPH(0.5, 12, 10), 0xfbf7ee, Z3, Z3, [1, 1.1, 0.42])
				.put(
					CONE(0.17, 0.36, 6),
					0xfbf7ee,
					[-0.3, 0.56, -0.02],
					[0, 0, 0.3],
				)
				.put(
					CONE(0.17, 0.36, 6),
					0xfbf7ee,
					[0.3, 0.56, -0.02],
					[0, 0, -0.3],
				)
				.put(
					SPH(0.08),
					0xd8322a,
					[-0.2, 0.1, 0.19],
					Z3,
					[1.5, 0.6, 0.5],
				)
				.put(SPH(0.08), 0xd8322a, [0.2, 0.1, 0.19], Z3, [1.5, 0.6, 0.5])
				.put(SPH(0.06), 0x2a1e1e, [0, -0.25, 0.19], Z3, [1, 0.6, 0.5])
				.put(
					SPH(0.07),
					0xd8322a,
					[-0.24, 0.35, 0.15],
					Z3,
					[0.8, 1.6, 0.5],
				)
				.put(
					SPH(0.07),
					0xd8322a,
					[0.24, 0.35, 0.15],
					Z3,
					[0.8, 1.6, 0.5],
				)
				.geo(),
		),
		flower: partMesh(
			(() => {
				const k = kit();
				for (let i = 0; i < 5; i++) {
					const a = (i / 5) * Math.PI * 2;
					k.put(
						SPH(0.4, 8, 6),
						"A",
						[Math.cos(a) * 0.48, Math.sin(a) * 0.48, 0],
						Z3,
						[1, 1, 0.45],
					);
				}
				return k
					.put(
						SPH(0.3, 8, 6),
						0xf6d44a,
						[0, 0, 0.12],
						Z3,
						[1, 1, 0.6],
					)
					.geo();
			})(),
		),
	};
	const ACC_COL = {
		band: () => pick([0xd23a30, 0xf4ede0, 0x3f6fb5]),
		hat: () => 0xd8b672,
		mask: () => 0xffffff,
		flower: () => pick([0xf49ac1, 0xf6d44a, 0xb9a6f2, 0xffffff]),
	};
	function accLocal(sp, a) {
		const [cx, cy, cz] = sp.rig.hc,
			[rx, ry, rz] = sp.rig.hr,
			r = (rx + ry + rz) / 3,
			m = new THREE.Matrix4();
		if (a === "band")
			return m.compose(
				_p.set(cx, cy + ry * 0.34, cz - rz * 0.02),
				_q.setFromEuler(_e.set(-0.14, 0, 0)),
				_s.set(rx * 0.97, r * 0.9, rz * 0.97),
			);
		if (a === "hat")
			return m.compose(
				_p.set(cx, cy + ry * 0.74, cz),
				_q.setFromEuler(_e.set(-0.1, 0, 0)),
				_s.set(r * 1.45, r * 1.15, r * 1.45),
			);
		if (a === "mask")
			return m.compose(
				_p.set(
					cx + Math.sin(1.05) * rx * 0.97,
					cy + ry * 0.24,
					cz + Math.cos(1.05) * rz * 0.97,
				),
				_q.setFromEuler(_e.set(-0.1, 1.05, 0)),
				_s.set(r * 0.55, r * 0.55, r * 0.55),
			);
		return m.compose(
			_p.set(
				cx + Math.sin(-1) * rx * 0.9,
				cy + ry * 0.6,
				cz + Math.cos(-1) * rz * 0.9,
			),
			_q.setFromEuler(_e.set(-0.5, -1, 0)),
			_s.set(r * 0.22, r * 0.22, r * 0.22),
		);
	}
	for (const sp of SP_LIST)
		sp.accM = Object.fromEntries(
			Object.keys(ACC_P).map((a) => [a, accLocal(sp, a)]),
		);
	const PROP_P = {
		dango: partMesh(
			kit()
				.put(CYL(0.011, 0.011, 0.42, 5), 0xc9a26d, [0, 0.13, 0])
				.put(SPH(0.056, 10, 8), 0xf2a3bd, [0, 0.28, 0], Z3, 1, 0.1)
				.put(SPH(0.056, 10, 8), 0xfaf3e3, [0, 0.17, 0], Z3, 1, 0.1)
				.put(SPH(0.056, 10, 8), 0x9ccf73, [0, 0.06, 0], Z3, 1, 0.1)
				.geo(),
		),
		taiyaki: partMesh(
			kit()
				.put(
					SPH(0.1, 10, 8),
					0xd6953a,
					[0, 0.12, 0.03],
					Z3,
					[0.4, 1.25, 0.95],
				)
				.put(
					CONE(0.075, 0.1, 4),
					0xc7862f,
					[0, -0.02, 0.03],
					[Math.PI, 0, 0],
					[0.4, 1, 1],
				)
				.put(SPH(0.016, 6, 4), 0x2a1e1e, [0.04, 0.2, 0.08])
				.geo(),
		),
		fishbag: partMesh(
			kit()
				.put(CYL(0.006, 0.006, 0.1, 4), 0xd8322a, [0, -0.03, 0])
				.put(
					CONE(0.035, 0.06, 8),
					0xcdeaf6,
					[0, -0.09, 0],
					[Math.PI, 0, 0],
					1,
					0.2,
				)
				.put(
					SPH(0.1, 12, 10),
					0xbfe5f4,
					[0, -0.2, 0],
					Z3,
					[1, 1.12, 1],
					0.3,
				)
				.put(
					SPH(0.04, 8, 6),
					0xff7a26,
					[0, -0.21, 0.08],
					Z3,
					[1.2, 0.8, 0.6],
					0.4,
				)
				.geo(),
		),
		candy: partMesh(
			kit()
				.put(CYL(0.01, 0.01, 0.34, 5), 0xece0c4, [0, 0.1, 0])
				.put(SPH(0.1, 10, 8), 0xf7b6cf, [0, 0.3, 0], Z3, 1, 0.12)
				.put(
					SPH(0.075, 8, 6),
					0xf7b6cf,
					[0.075, 0.25, 0.02],
					Z3,
					1,
					0.12,
				)
				.put(
					SPH(0.075, 8, 6),
					0xfad3e2,
					[-0.07, 0.26, -0.02],
					Z3,
					1,
					0.12,
				)
				.put(SPH(0.07, 8, 6), 0xfad3e2, [0, 0.37, 0.03], Z3, 1, 0.12)
				.geo(),
		),
		lantern: partMesh(
			kit()
				.put(
					CYL(0.01, 0.01, 0.44, 5),
					0x6b4a2e,
					[0, 0.14, 0.07],
					[0.5, 0, 0],
				)
				.put(CYL(0.004, 0.004, 0.06, 3), 0x2a2020, [0, 0.3, 0.17])
				.put(
					SPH(0.07, 10, 8),
					0xffb35a,
					[0, 0.21, 0.17],
					Z3,
					[1, 1.25, 1],
					1.5,
				)
				.put(CYL(0.042, 0.042, 0.02, 8), 0x2a2020, [0, 0.3, 0.17])
				.put(CYL(0.042, 0.042, 0.02, 8), 0x2a2020, [0, 0.125, 0.17])
				.geo(),
		),
		tea: partMesh(
			kit()
				.put(CYL(0.052, 0.04, 0.075, 12), 0xefe6d2, [0, 0.02, 0.05])
				.put(CYL(0.046, 0.046, 0.006, 12), 0x86a33f, [0, 0.056, 0.05])
				.geo(),
		),
		broom: partMesh(
			kit()
				.put(
					CYL(0.014, 0.014, 0.72, 5),
					0xb08a5a,
					[0, 0.1, 0.06],
					[-0.16, 0, 0],
				)
				.put(
					CONE(0.085, 0.24, 8),
					0xcaa35c,
					[0, -0.3, 0.12],
					[-0.16, 0, 0],
				)
				.geo(),
			charMat,
			40,
		),
		hoe: partMesh(
			kit()
				.put(
					CYL(0.014, 0.014, 0.7, 5),
					0x8a6a44,
					[0, 0.12, 0.1],
					[0.5, 0, 0],
				)
				.put(
					BOX(0.16, 0.025, 0.12),
					0x6a6e76,
					[0, 0.42, 0.3],
					[0.5, 0, 0],
				)
				.geo(),
			charMat,
			20,
		),
		rod: partMesh(
			kit()
				.aim(
					CYL(0.006, 0.014, 1.25, 5),
					0x9a7a3c,
					[0, 0.38, 0.5],
					[0, 0.6, 0.8],
				)
				.put(CYL(0.003, 0.003, 1.35, 3), 0xd8e4ea, [0, 0.2, 1.0])
				.put(SPH(0.035, 8, 6), 0xd8322a, [0, -0.46, 1.0], Z3, 1, 0.4)
				.geo(),
			charMat,
			16,
		),
		flute: partMesh(
			kit()
				.put(
					CYL(0.016, 0.016, 0.42, 6),
					0xc9a26d,
					[-0.1, 0.06, 0.08],
					[0, 0, HALF],
				)
				.geo(),
			charMat,
			16,
		),
		spark: partMesh(
			kit()
				.put(
					CYL(0.006, 0.006, 0.3, 4),
					0xd8322a,
					[0, 0.02, 0.14],
					[1, 0, 0],
				)
				.put(SPH(0.035, 8, 6), 0xffd080, [0, -0.06, 0.27], Z3, 1, 2)
				.geo(),
			charMat,
			16,
		),
		crate: partMesh(
			kit()
				.put(BOX(0.36, 0.24, 0.28), 0xa8804e, [-0.16, 0.1, 0.16])
				.put(BOX(0.37, 0.03, 0.29), 0x6a4a2e, [-0.16, 0.16, 0.16])
				.put(SPH(0.06, 8, 6), 0xd8552a, [-0.24, 0.24, 0.16])
				.put(SPH(0.06, 8, 6), 0x7aa040, [-0.1, 0.24, 0.12])
				.put(SPH(0.06, 8, 6), 0xe0a030, [-0.14, 0.24, 0.22])
				.geo(),
			charMat,
			40,
		),
		stick: partMesh(
			kit()
				.aim(
					CYL(0.014, 0.012, 0.34, 6),
					0xe3c999,
					[0, -0.163, 0.049],
					[0, -1, 0.3],
				)
				.put(SPH(0.028, 8, 6), 0xd8322a, [0, -0.326, 0.098])
				.geo(),
			charMat,
			8,
		),
	};
	const PROP_OF = {
		tea: "tea",
		lantern: "lantern",
		dango: "dango",
		taiyaki: "taiyaki",
		goldfish: "fishbag",
		candy: "candy",
	};
	const PROP_HEAD_Y = {
		fishbag: 0.3,
		dango: 0.09,
		candy: 0.08,
		taiyaki: 0.04,
		lantern: 0,
		tea: 0,
	};
	const WANT_NAME = {
		tea: "tea",
		ramen: "ramen",
		lantern: "a lantern",
		dango: "dango",
		taiyaki: "taiyaki",
		goldfish: "goldfish scooping",
		mask: "a mask",
		candy: "cotton candy",
		dance: "a dance",
		release: "a river lantern",
		stroll: "a stroll",
		act: "some fun",
		deliver: "to help out",
	};
	const PROP_NAME = {
		tea: "a cup of tea",
		lantern: "a paper lantern",
		dango: "dango",
		taiyaki: "a taiyaki",
		fishbag: "a goldfish",
		candy: "cotton candy",
		crate: "a crate of supplies",
		broom: "a broom",
		hoe: "a hoe",
		rod: "a fishing rod",
		flute: "a bamboo flute",
		spark: "a sparkler",
	};

	// ---- characters ----
	const chars = new Set();
	function pickSpecies() {
		let r = Math.random() * SPAWN_W;
		for (const sp of SP_LIST) {
			r -= sp.w;
			if (r <= 0) return sp;
		}
		return SP_LIST[0];
	}
	function setPal(C, k) {
		const p = C.sp.pal[(C.pal = k % C.sp.pal.length)];
		C.cA.setHex(p[0]);
		C.cB.setHex(p[1]);
		C.cC.setHex(p[2]);
		C.limbC =
			C.sp.rig.limb === "B" ? C.cB : C.sp.rig.limb === "C" ? C.cC : C.cA;
	}
	function addAcc(C, a, col) {
		if (!C.acc.includes(a)) C.acc.push(a);
		C.accC[a] = new THREE.Color(col ?? ACC_COL[a]());
	}
	function makeChar(key, o = {}) {
		const sp = typeof key === "string" ? SPECIES[key] : key,
			root = new THREE.Group(),
			bob = new THREE.Group();
		root.add(bob);
		const C = {
			root,
			bob,
			sp,
			kind: o.kind || "spirit",
			ph: Math.random() * 9,
			alpha: 1,
			em: 1,
			walkPh: Math.random() * 6,
			moving: false,
			blinkT: rand(0.5, 4),
			look: 0,
			lookTo: 0,
			lookT: 0,
			tilt: 0,
			tiltTo: 0,
			happyT: 0,
			waveT: rand(3, 9),
			dozeT: 0,
			doze: false,
			acc: [],
			accC: {},
			slots: [],
			prop: o.prop || null,
			prop2: o.prop2 || null,
			nm: pick(NAMES),
			cA: new THREE.Color(),
			cB: new THREE.Color(),
			cC: new THREE.Color(),
			limbC: null,
			pal: 0,
		};
		setPal(C, o.pal ?? Math.floor(Math.random() * sp.pal.length));
		(o.acc || (Math.random() < 0.32 ? [pick(sp.acc)] : [])).forEach(
			(a) => a && ACC_P[a] && addAcc(C, a, o.accCol),
		);
		root.scale.setScalar(
			(o.scale || 1) *
				sp.sc *
				(C.kind === "spirit" ? rand(1.0, 1.14) : 1),
		);
		chars.add(C);
		return C;
	}
	function disposeChar(C) {
		chars.delete(C);
	}
	function fadeChar(C, a) {
		for (let k = 0; k < C.slots.length; k += 2) {
			const P = C.slots[k];
			P.ae.setX(C.slots[k + 1], a);
			P.ae.needsUpdate = true;
		}
	}

	// ---- procedural animation ----
	const PO = {};
	let EXF = -1;
	function idlePose(C, t, dt) {
		const P = PO,
			br = Math.sin(t * 2.2);
		P.sy = 1 + br * 0.02;
		P.sx = 1 - br * 0.01;
		if ((C.lookT -= dt) <= 0) {
			C.lookT = rand(1.2, 3.6);
			C.lookTo = Math.random() < 0.45 ? 0 : rand(-0.75, 0.75);
			C.tiltTo = Math.random() < 0.5 ? 0 : rand(-0.2, 0.2);
		}
		C.look += (C.lookTo - C.look) * Math.min(1, dt * 5);
		C.tilt += (C.tiltTo - C.tilt) * Math.min(1, dt * 4);
		P.hy = C.look;
		P.hr = C.tilt;
		P.aLz = -0.14 - br * 0.04;
		P.aRz = 0.14 + br * 0.04;
		P.ty = Math.sin(t * 1.7) * 0.3;
		P.tp = Math.sin(t * 1.1) * 0.08;
		if (C.sp.gait === "float") P.by = 0.15 + Math.sin(t * 2.6) * 0.05;
	}
	function gaitPose(C, t) {
		const P = PO,
			ph = C.walkPh,
			g = C.sp.gait;
		if (g === "walk") {
			const s = Math.sin(ph),
				c = Math.cos(ph);
			P.by = Math.abs(s) * 0.045;
			P.sw = s * 0.06;
			P.ln = 0.1;
			P.hp = -0.04 + Math.abs(c) * 0.04;
			P.aLx = -s * 0.75;
			P.aRx = s * 0.75;
			P.aLz = -0.18;
			P.aRz = 0.18;
			P.fLz = s * 0.09;
			P.fRz = -s * 0.09;
			P.fLy = Math.max(0, c) * 0.05;
			P.fRy = Math.max(0, -c) * 0.05;
			P.ty = s * 0.4;
			P.tp = 0.1;
		} else if (g === "hop" || g === "hop1") {
			const s = Math.sin((ph * 0.5) % Math.PI),
				k = Math.pow(1 - s, 5);
			P.by = s * 0.2;
			P.sy = 1.04 - 0.2 * k;
			P.sx = 0.98 + 0.1 * k;
			P.ln = 0.08;
			P.aLz = -0.25 - s * 0.45;
			P.aRz = 0.25 + s * 0.45;
		} else if (g === "float") {
			P.by = 0.15 + Math.sin(t * 2.6) * 0.04;
			P.ln = 0.2;
			P.aLx = P.aRx = 0.55;
			P.aLz = -0.3;
			P.aRz = 0.3;
			P.sw = Math.sin(ph * 0.25) * 0.06;
		} else {
			const s = Math.sin(ph * 0.7);
			P.sw = s * 0.24;
			P.by = Math.abs(s) * 0.03;
			P.ln = 0.06;
		}
		if (C.prop && g !== "hop" && g !== "hop1") {
			P.aRx = -0.85 + P.aRx * 0.25;
			P.aRz = 0.2;
		}
	}
	function dancePose(C) {
		const P = PO,
			b = Math.sin(beatPh * Math.PI),
			w = Math.sin((T * Math.PI) / BEAT + C.ph),
			g = C.sp.gait;
		P.by = Math.abs(b) * 0.12;
		P.sw = w * 0.12;
		P.hp = -0.06 - Math.abs(b) * 0.08;
		P.hr = w * 0.12;
		P.aLz = -2.1 - w * 0.4;
		P.aRz = 2.1 - w * 0.4;
		P.aLx = P.aRx = -0.2;
		P.fLy = Math.max(0, w) * 0.05;
		P.fRy = Math.max(0, -w) * 0.05;
		P.ty = w * 0.6;
		if (g === "float") P.by += 0.15;
		if (g === "rock") P.sw = w * 0.3;
		if (g === "hop" || g === "hop1") {
			const k = Math.pow(1 - Math.abs(b), 5);
			P.by = Math.abs(b) * 0.2;
			P.sy = 1.04 - 0.18 * k;
			P.sx = 0.98 + 0.09 * k;
		}
		EXF = 2;
	}
	function sitPose(C, t, dt, seat) {
		idlePose(C, t, dt);
		const P = PO;
		P.sit = seat > 0 ? seat - 0.15 : 0;
		P.fLz = P.fRz = seat > 0 ? 0.17 : 0.15;
		P.fLy = P.fRy = 0;
		P.aLx = P.aRx = -0.4;
		P.aLz = -0.1;
		P.aRz = 0.1;
		P.by = seat > 0 ? 0 : -0.03;
		P.sy = 0.96;
		if (C.sp.gait === "float") P.by = 0.06 + Math.sin(t * 2) * 0.03;
		if ((C.dozeT -= dt) < 0) {
			C.doze = !C.doze && Math.random() < 0.6;
			C.dozeT = C.doze ? rand(1.2, 2.6) : rand(2.5, 5);
		}
		if (C.doze) {
			P.hp = 0.24;
			P.hr = 0.12;
			EXF = 1;
		}
	}
	function actPose(C, t, dt) {
		const P = PO,
			k = C.actT || 0;
		idlePose(C, t, dt);
		P.hy *= 0.3;
		switch (C.act.pose) {
			case "sweep": {
				const s = Math.sin(k * 4.4);
				P.aLx = P.aRx = -0.85 + s * 0.35;
				P.aLz = 0.15;
				P.aRz = -0.1;
				P.sw = s * 0.07;
				P.hp = 0.16;
				break;
			}
			case "dig": {
				const s = Math.max(0, Math.sin(k * 3.2));
				P.aLx = P.aRx = -0.7 - s * 1.5;
				P.ln = 0.22 - s * 0.2;
				P.hp = 0.15;
				break;
			}
			case "fish":
				P.aRx = -1.1 + (C.happyT > 0 ? -0.5 : Math.sin(k * 1.3) * 0.05);
				P.aLx = -0.8;
				break;
			case "pray": {
				// two bows, two claps, then a quiet wish
				const b =
						k < 3
							? Math.abs(Math.sin((k / 3) * Math.PI * 2))
							: k > 7
								? 0.6
								: 0,
					c =
						k > 3 && k < 4.2
							? Math.abs(Math.sin((k - 3) * 5.2))
							: 0;
				P.ln = b * 0.5;
				P.hp = b * 0.3 + (k > 4 ? 0.18 : 0);
				P.aLx = P.aRx = k > 3 ? -1.35 : -0.2;
				P.aLz = 0.32 - c * 0.5;
				P.aRz = -0.32 + c * 0.5;
				if (k > 4) EXF = 1;
				break;
			}
			case "taichi": {
				const s = T * 0.9;
				P.aLz = -1.35 + Math.sin(s) * 0.75;
				P.aRz = 1.35 + Math.sin(s) * 0.75;
				P.aLx = P.aRx = Math.cos(s) * 0.5 - 0.3;
				P.sw = Math.sin(s) * 0.1;
				P.sy = 0.95 + Math.cos(s * 2) * 0.03;
				P.hy = Math.sin(s) * 0.4;
				break;
			}
			case "juggle": {
				const s = Math.sin(k * 10.6);
				P.aLx = -1.15 + s * 0.35;
				P.aRx = -1.15 - s * 0.35;
				P.hp = -0.22;
				P.by += Math.abs(s) * 0.02;
				EXF = 2;
				break;
			}
			case "play":
				P.aRx = -1.6;
				P.aLx = -1.5;
				P.aLz = 0.35;
				P.aRz = -0.1;
				P.sw = Math.sin(k * 2.4) * 0.1;
				P.hr = Math.sin(k * 2.4) * 0.12;
				EXF = 1;
				break;
			case "spark":
				sitPose(C, t, dt, 0);
				P.aRx = -1.1;
				EXF = 2;
				break;
			case "sit":
				sitPose(C, t, dt, 0);
				break;
			case "hang": {
				const s = Math.sin(k * 2);
				P.aLz = -2.5 + s * 0.2;
				P.aRz = 2.5 + s * 0.2;
				P.hp = -0.2;
				break;
			}
			case "feed":
				P.aRx = -0.9 - Math.max(0, Math.sin(k * 3)) * 0.8;
				P.hp = 0.2;
				break;
			case "chase":
				gaitPose(C, t);
				P.ln += 0.12;
				P.aLx -= 0.6;
				P.aRx -= 0.6;
				EXF = 2;
				break;
			case "kite":
				P.aRz = 2.2 + Math.sin(k * 1.6) * 0.15;
				P.aRx = -0.4;
				P.hp = -0.3;
				EXF = 2;
				break;
			case "warm":
				P.aLx = P.aRx = -1.05 + Math.sin(k * 2.2) * 0.1;
				P.hp = 0.12;
				EXF = 2;
				break;
			case "pat": {
				const s = Math.sin(k * 7);
				P.aLx = -1.25 + s * 0.3;
				P.aRx = -1.25 - s * 0.3;
				P.hp = 0.1;
				EXF = 2;
				break;
			}
			case "throw":
				P.aRx = C.fxT > 0.35 ? -0.4 : -2.9 + C.fxT * 2;
				P.by += C.fxT < 0.2 ? 0.05 : 0;
				EXF = 2;
				break;
		}
	}
	function wavePose(C) {
		PO.aRz = 2.5 + Math.sin(T * 11) * 0.32;
		PO.aRx = -0.2;
		EXF = 2;
	}
	function computePose(C, dt) {
		const P = PO;
		P.by = 0;
		P.sw = 0;
		P.ln = 0;
		P.sx = 1;
		P.sy = 1;
		P.hy = 0;
		P.hp = 0;
		P.hr = 0;
		P.aLx = 0;
		P.aLz = -0.12;
		P.aRx = 0;
		P.aRz = 0.12;
		P.fLz = 0;
		P.fLy = 0;
		P.fRz = 0;
		P.fRy = 0;
		P.ty = 0;
		P.tp = 0;
		P.sit = 0;
		EXF = -1;
		const t = T + C.ph,
			st = C.state,
			kind = C.kind;
		if ((C.blinkT -= dt) < -0.13) C.blinkT = rand(1.6, 4.6);
		if (C.happyT > 0) C.happyT -= dt;
		if (kind === "vendor") {
			idlePose(C, t, dt);
			const s = C.stall;
			if (s && s.busy) {
				const k = Math.sin(T * 12 + C.ph);
				P.aLx = -1.05 + k * 0.4;
				P.aRx = -1.05 - k * 0.4;
				P.aLz = -0.1;
				P.aRz = 0.1;
				P.hp = 0.2;
				P.hy = 0;
				P.by = Math.abs(k) * 0.015;
			} else if (NF < 0.3 && Math.sin(t * 0.35) > -0.2) {
				// closed: wiping down the counter and prepping for tonight
				const k = Math.sin(t * 5);
				P.aRx = -1.15;
				P.aRz = 0.1 + k * 0.45;
				P.aLx = -0.5;
				P.hp = 0.24;
				P.hy = k * 0.12;
			} else if ((C.waveT -= dt) < 0) {
				wavePose(C);
				if (C.waveT < -1.5) C.waveT = rand(5, 11);
			}
		} else if (kind === "drummer") {
			if (NF > 0.8) {
				const k = Math.sin(beatPh * Math.PI * 2);
				P.aLx = -1.25 - k * 0.55;
				P.aRx = -1.25 + k * 0.55;
				P.aLz = -0.2;
				P.aRz = 0.2;
				P.by = Math.abs(Math.sin(beatPh * Math.PI)) * 0.05;
				P.hp = 0.1 - Math.abs(k) * 0.12;
				EXF = 2;
			} else idlePose(C, t, dt);
		} else if (kind === "show") {
			const cyc = (C.showT + C.idx * 0.7) % 10.4;
			if (cyc < 2.6) idlePose(C, t, dt);
			else if (cyc < 5.2) {
				C.walkPh += dt * 15;
				gaitPose(C, t);
			} else if (cyc < 8.2) dancePose(C);
			else {
				idlePose(C, t, dt);
				wavePose(C);
			}
		} else if (kind === "ferry") {
			idlePose(C, t, dt);
		} else if (kind === "bearer") {
			gaitPose(C, t);
			if (C.carry) {
				// inner arm up on the shrine's pole
				if (C.carry < 0) {
					P.aRz = 1.9;
					P.aRx = -0.5;
				} else {
					P.aLz = -1.9;
					P.aLx = -0.5;
				}
			}
			EXF = 2;
		} else if (st === "act") {
			actPose(C, t, dt);
		} else if (C.moving) gaitPose(C, t);
		else if (st === "dance") dancePose(C);
		else if (st === "rest" || st === "ride")
			sitPose(C, t, dt, st === "rest" ? C.sitY : 0);
		else if (st === "release") {
			idlePose(C, t, dt);
			P.aLx = P.aRx = -1.15;
			P.aLz = -0.05;
			P.aRz = 0.05;
			P.hp = 0.3;
			P.hy = 0;
		} else if (st === "ascend") {
			P.aLz = -2.55;
			P.aRz = 2.55;
			P.fLy = P.fRy = 0.04;
			P.hp = -0.18;
			P.sw = Math.sin(t * 3) * 0.12;
			P.ty = Math.sin(t * 4) * 0.4;
			EXF = 2;
		} else if (st === "arrive" || st === "hop") {
			P.aLz = -1.35;
			P.aRz = 1.35;
			P.fLy = P.fRy = 0.03;
			EXF = 3;
		} else {
			idlePose(C, t, dt);
			if (st === "queue" && C.stall && C.stall.busy === C) {
				P.by = Math.abs(Math.sin(t * 9)) * 0.03;
				P.aLz = -0.6;
				P.aRz = 0.6;
				P.hy *= 0.3;
				EXF = 3;
			}
		}
		let ex = C.blinkT < 0 ? 1 : 0;
		if (C.happyT > 0) ex = 2;
		if (EXF >= 0 && !(EXF === 3 && ex === 1)) ex = EXF;
		return ex;
	}

	// ---- per-frame: pose every character and write its parts into the instanced meshes ----
	const mB = new THREE.Matrix4(),
		mH = new THREE.Matrix4(),
		mL = new THREE.Matrix4(),
		mO = new THREE.Matrix4(),
		mR = new THREE.Matrix4();
	const TRS = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
		mL.compose(
			_p.set(x, y, z),
			_q.setFromEuler(_e.set(rx, ry, rz)),
			_s.set(sx, sy, sz),
		);
	function emit(P, C, m, ta = C.cA) {
		const i = P.n;
		if (i >= P.max) return;
		P.n++;
		C.slots.push(P, i);
		m.toArray(P.mesh.instanceMatrix.array, i * 16);
		P.ta.setXYZ(i, ta.r, ta.g, ta.b);
		P.tb.setXYZ(i, C.cB.r, C.cB.g, C.cB.b);
		P.tc.setXYZ(i, C.cC.r, C.cC.g, C.cC.b);
		P.ae.setXY(i, C.alpha, C.em);
	}
	function poseChar(C, dt) {
		const sp = C.sp,
			R = sp.rig,
			ex = computePose(C, dt),
			P = PO;
		C.em = 0.3 + 0.7 * NF;
		C.slots.length = 0;
		C.bob.updateWorldMatrix(true, false);
		mB.multiplyMatrices(
			C.bob.matrixWorld,
			TRS(0, P.by, 0, P.ln, 0, P.sw, P.sx, P.sy, P.sx),
		);
		if (sp.P.body) emit(sp.P.body, C, mB);
		mH.multiplyMatrices(mB, TRS(0, R.neck, 0, P.hp, P.hy, P.hr));
		emit(sp.P.head, C, mH);
		mO.multiplyMatrices(
			mH,
			TRS(
				R.face[0],
				R.face[1],
				R.face[2],
				0,
				0,
				0,
				R.faceS[0],
				R.faceS[1],
				R.faceS[2],
			),
		);
		const FP = sp.FP,
			fi = FP.n;
		emit(FP, C, mO);
		if (fi < FP.max) {
			FP.ae.setXY(fi, C.alpha, sp.faceEm * C.em);
			FP.cell.setXY(
				fi,
				((sp.i % 2) * 4 + ex) / 8,
				1 - ((sp.i >> 1) + 1) / 8,
			);
		}
		if (sp.P.tail) {
			mO.multiplyMatrices(
				mB,
				TRS(R.tail[0], R.tail[1], R.tail[2], P.tp, P.ty, 0),
			);
			emit(sp.P.tail, C, mO);
		}
		if (sp.P.extra) {
			const fl =
				R.extraOn === "head"
					? 1 +
						Math.sin(T * 13 + C.ph) * 0.12 +
						Math.sin(T * 7.3 + C.ph) * 0.08
					: 1;
			mO.multiplyMatrices(
				R.extraOn === "head" ? mH : mB,
				TRS(
					R.extra[0],
					R.extra[1],
					R.extra[2],
					0,
					0,
					Math.sin(T * 5 + C.ph) * 0.08 * (fl - 0.9),
					1,
					fl,
					1,
				),
			);
			emit(sp.P.extra, C, mO);
		}
		if (R.arm) {
			for (const sd of [-1, 1]) {
				const ax = sd < 0 ? P.aLx : P.aRx,
					az = sd < 0 ? P.aLz : P.aRz,
					pr = sd > 0 ? C.prop : C.prop2;
				mO.multiplyMatrices(
					mB,
					TRS(
						R.arm[0] * sd,
						R.arm[1],
						R.arm[2],
						ax,
						0,
						az,
						R.armS || 1,
					),
				);
				emit(ARM_P, C, mO, C.limbC);
				if (pr) {
					mR.multiplyMatrices(
						mO,
						pr === "stick"
							? TRS(0, -0.17, 0.01)
							: TRS(0, -0.16, 0.02, -ax, 0, -az),
					);
					emit(PROP_P[pr], C, mR);
				}
			}
		} else if (C.prop) {
			mR.multiplyMatrices(
				mH,
				TRS(
					0,
					(R.propY || 0.9) + (PROP_HEAD_Y[C.prop] || 0),
					0,
					0,
					0.6,
					0,
				),
			);
			emit(PROP_P[C.prop], C, mR);
		}
		if (R.foot) {
			const bs = C.bob.scale;
			mR.multiplyMatrices(
				C.root.matrixWorld,
				TRS(0, P.sit, 0, 0, 0, 0, bs.x, bs.y, bs.z),
			);
			for (const sd of [-1, 1]) {
				mO.multiplyMatrices(
					mR,
					TRS(
						R.foot[0] * sd,
						0.035 + (sd < 0 ? P.fLy : P.fRy),
						R.foot[1] + (sd < 0 ? P.fLz : P.fRz),
						0,
						0,
						0,
						...(R.footS || [1, 1, 1]),
					),
				);
				emit(FOOT_P, C, mO, C.limbC);
			}
		}
		for (const a of C.acc) {
			mO.multiplyMatrices(mH, sp.accM[a]);
			emit(ACC_P[a], C, mO, C.accC[a]);
		}
	}
	function drawChars(dt) {
		for (const P of PARTS) P.n = 0;
		rimU.value = 0.12 + 0.2 * NF;
		featU.value = 0.05 + 0.2 * NF;
		selfU.value = 0.02 + 0.1 * NF;
		for (const C of chars) poseChar(C, dt);
		for (const P of PARTS) {
			P.mesh.count = P.n;
			P.mesh.visible = P.n > 0;
			if (P.n) {
				P.mesh.instanceMatrix.needsUpdate = true;
				P.ta.needsUpdate =
					P.tb.needsUpdate =
					P.tc.needsUpdate =
					P.ae.needsUpdate =
						true;
				if (P.cell) P.cell.needsUpdate = true;
			}
		}
	}

	// ---------- simulation: state, effects, paths, shops ----------
	const spirits = [],
		stalls = [],
		fx = [],
		dancers = [];
	let coins = 0,
		shownCoins = 0,
		served = 0,
		unhappy = 0,
		nightNo = 1,
		T = 0,
		cycT = 1,
		NF = 0,
		hoverStall = null,
		lastLog = -9;
	const lerpAngle = (a, b, t) =>
		a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
	const slotPos = (s, i) =>
		V(
			s.plot.front.x + (i ? (i % 2 ? 0.2 : -0.2) : 0),
			0,
			s.plot.front.z + s.plot.face * 0.64 * i,
		);
	const buildCost = () => 26 + Math.max(0, stalls.length - 5) * 9;
	const upCost = (s) => 35 * s.level;
	const DANCE_R = 2.25;
	const restSpots = [
		...map.benches.flatMap(({ at: p, face }) =>
			[-0.3, 0.3].map((d) => ({
				p: V(X(p[0]) + d, 0, Z(p[1])),
				seat: 0.3,
				yaw: face === 1 ? 0 : Math.PI,
			})),
		),
		{ p: V(X(12.75), 0, Z(23.75)), seat: 0, yaw: 0.6 }, // inside the teahouse
		...Array.from({ length: 12 }, (_, i) => {
			// the audience around the dance floor
			const a = (i / 12) * Math.PI * 2 + 0.2,
				x = PC.x + Math.cos(a) * 3.4,
				z = PC.z + Math.sin(a) * 3.4;
			return {
				p: V(x, 0, z),
				seat: 0,
				yaw: Math.atan2(PC.x - x, PC.z - z),
			};
		}),
		...Array.from({ length: 6 }, (_, i) => {
			// looking up at the lantern tower
			const a = (i / 6) * Math.PI * 2 + 0.5,
				x = PLAZA.x + Math.cos(a) * 3.2,
				z = PLAZA.z + Math.sin(a) * 3.2;
			return {
				p: V(x, 0, z),
				seat: 0,
				yaw: Math.atan2(PLAZA.x - x, PLAZA.z - z),
			};
		}),
	].map((r) => ({ ...r, taken: null }));
	const releaseSpots = map.lanternSpots.map(({ stand, water: w }) => ({
		p: at(stand),
		w: at(w, -0.47),
		yaw: Math.atan2(w[0] - stand[0], w[1] - stand[1]),
		taken: null,
	}));

	const hudEl = {
		clock: $("clock"),
		night: $("night"),
		bar: $("bar"),
		coins: $("coins"),
		spirits: $("spirits"),
		happy: $("happy"),
		phase: $("phase"),
		log: $("log"),
		coin: $("coinIcon"),
	};
	function log(html, force) {
		if (!force && T - lastLog < 1.8) return;
		lastLog = T;
		const li = document.createElement("li");
		li.innerHTML = html;
		hudEl.log.append(li);
		while (hudEl.log.children.length > 3) hudEl.log.firstChild.remove();
	}
	function toScreen(v) {
		const p = v.clone().project(camera);
		return {
			x: ((p.x + 1) / 2) * innerWidth,
			y: ((1 - p.y) / 2) * innerHeight,
		};
	}
	function popLabel(text, color, pos, scale = 1) {
		const s = new THREE.Sprite(
			new THREE.SpriteMaterial({
				map: labelTex(text, color),
				transparent: true,
				depthWrite: false,
				depthTest: false,
			}),
		);
		s.scale.set(scale, scale * 0.4, 1);
		s.position.copy(pos);
		s.renderOrder = 7;
		scene.add(s);
		fx.push({ o: s, t: 0, dur: 1.4, kind: "label" });
	}
	function burst(pos, color, n = 14, spread = 1.2) {
		for (let i = 0; i < n; i++) {
			const s = glowSprite(rand(0.18, 0.4), T_SOFT, color, 0.9);
			s.position.copy(pos);
			scene.add(s);
			fx.push({
				o: s,
				t: 0,
				dur: rand(0.6, 1.1),
				v: V(
					rand(-1, 1) * spread,
					rand(0.8, 2.2),
					rand(-1, 1) * spread,
				),
				kind: "p",
			});
		}
	}
	function pulseRing(pos, color, to = 3, dur = 0.7) {
		const s = glowSprite(0.4, T_RING, color, 0.6);
		s.position.copy(pos);
		scene.add(s);
		fx.push({ o: s, t: 0, dur, to, kind: "ring" });
	}
	function updateFx(dt) {
		for (let i = fx.length - 1; i >= 0; i--) {
			const f = fx[i];
			f.t += dt;
			const k = f.t / f.dur;
			if (f.kind === "label") {
				f.o.position.y += dt * 0.8;
				f.o.material.opacity = 1 - smooth(0.55, 1, k);
			} else if (f.kind === "ring") {
				f.o.scale.setScalar(0.4 + (f.to - 0.4) * Math.sqrt(k));
				f.o.material.opacity = 0.6 * (1 - k);
			} else {
				f.v.y -= 3 * dt;
				f.o.position.addScaledVector(f.v, dt);
				f.o.material.opacity = 0.9 * (1 - k) * Math.min(1, f.t * 7);
			}
			if (k >= 1) {
				scene.remove(f.o);
				f.o.material.dispose();
				fx.splice(i, 1);
			}
		}
	}
	let skipping = false; // true while ?ff= replays time: no DOM effects
	function flyCoins(from, n) {
		if (skipping) return;
		const p = toScreen(from),
			r = hudEl.coin.getBoundingClientRect(),
			tx = r.left + r.width / 2,
			ty = r.top + r.height / 2;
		for (let i = 0; i < n; i++) {
			const d = document.createElement("i");
			d.className = "cz-fly";
			czRoot.append(d);
			d.style.transform = `translate(${p.x + rand(-16, 16)}px,${p.y + rand(-10, 10)}px)`;
			czLater(
				() => {
					d.style.transform = `translate(${tx}px,${ty}px)`;
					d.style.opacity = 0;
				},
				40 + i * 60,
			);
			czLater(
				() => {
					d.remove();
					hudEl.coin.classList.remove("pop");
					void hudEl.coin.offsetWidth;
					hudEl.coin.classList.add("pop");
				},
				820 + i * 60,
			);
		}
	}
	function collect(s, who) {
		const a = s.pending;
		if (!a) return 0;
		s.pending = 0;
		coins += a;
		flyCoins(
			V(s.plot.x, s.iconY, s.plot.z),
			clamp(Math.round(a / 4), 3, 8),
		);
		log(
			`${who} collected <em>◎ ${a}</em> from ${s.T.name.toLowerCase()}`,
			true,
		);
		return a;
	}

	// paths: the walking network of map.json (roads, paths, rings, bridges, stairs)
	function planPath(from, to, lat = 0) {
		const r =
				layout.route(
					[from.x + CX, from.z + CZ],
					[to.x + CX, to.z + CZ],
				) || [],
			pts = r.map(([x, y, h]) => V(X(x), h, Z(y)));
		// keep to one side of the street, so spirits don't walk in single file
		const c = pts.map((p) => p.clone());
		pts.forEach((p, i) => {
			const a = c[Math.max(0, i - 1)],
				b = c[Math.min(c.length - 1, i + 1)],
				l = Math.hypot(b.x - a.x, b.z - a.z);
			if (l < 1e-3) return;
			p.x += ((b.z - a.z) / l) * lat;
			p.z -= ((b.x - a.x) / l) * lat;
		});
		const d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
		while (pts.length > 1 && d(from, pts[1]) <= d(pts[0], pts[1]))
			pts.shift();
		while (
			pts.length > 1 &&
			d(to, pts[pts.length - 2]) <=
				d(pts[pts.length - 1], pts[pts.length - 2])
		)
			pts.pop();
		return [...pts, to.clone()];
	}
	// quiet streets to wander to
	const scenic = layout.nodes.filter((n) => n.h === 0 && n.to.length <= 3);
	const strollSpot = () => {
		const n = pick(scenic);
		return V(X(n.x), 0, Z(n.y));
	};

	function createStall(plot, type, animate = true) {
		const parts = buildShop(type, plot);
		parts.g.position.set(plot.x, 0, plot.z);
		parts.g.rotation.y = plot.face === 1 ? 0 : Math.PI;
		scene.add(parts.g);
		const s = {
			plot,
			type,
			T: TYPES[type],
			level: 1,
			queue: [],
			busy: null,
			t: 0,
			dur: 2,
			pending: 0,
			served: 0,
			build: animate ? 0 : 1,
			pulse: 0,
			ring: makeRing(),
			...parts,
		};
		s.lamps = parts.lampAt.map(([x, y, z]) =>
			addLamp(toWorld(plot, x, y, z), undefined, 0.95, 0.25, {
				hidden: animate,
			}),
		);
		parts.hit.userData.stall = s;
		parts.vendor.stall = s;
		plot.stall = s;
		plot.marker.visible = false;
		stalls.push(s);
		if (animate) {
			parts.g.scale.y = 0.001;
			burst(V(plot.x, 0.3, plot.z), 0xebdbb2, 18, 1.4);
		}
		return s;
	}
	const UPGRADE_LAMPS = {
		stall: [
			[-0.48, 1.5, 0.98],
			[0.48, 1.5, 0.98],
		],
		cart: [
			[-0.8, 2.2, -0.7],
			[0.55, 2.3, -0.95],
		],
		booth: [
			[0, 1.3, 0.84],
			[-0.55, 1.95, 0.95],
		],
	};
	function upgrade(s) {
		s.level++;
		s.pulse = 1;
		const [x, y, z] = UPGRADE_LAMPS[s.plot.kind][s.level - 2];
		s.lamps.push(addLamp(toWorld(s.plot, x, y, z), undefined, 0.8, 0));
		popLabel(
			`LV ${s.level}`,
			"#8ec07c",
			V(s.plot.x, s.iconY + 0.4, s.plot.z),
			1.1,
		);
		burst(V(s.plot.x, 2.2, s.plot.z), 0x8ec07c, 16, 1);
	}
	function removeStall(s) {
		scene.remove(s.g);
		scene.remove(s.ring.back);
		s.lamps.forEach(killLamp);
		disposeChar(s.vendor);
		s.plot.stall = null;
		s.plot.marker.visible = true;
		stalls.splice(stalls.indexOf(s), 1);
	}
	function reflow(s) {
		s.queue.forEach((c, i) => {
			const p = slotPos(s, i);
			if (c.state === "queue") {
				c.state = "walk";
				c.path = [p];
				c.next = "queue";
			} else if (c.next === "queue" && c.path.length)
				c.path[c.path.length - 1] = p;
		});
	}
	function updateStall(s, dt) {
		if (s.build < 1) {
			s.build = Math.min(1, s.build + dt / 1.1);
			s.g.scale.y = Math.max(0.001, easeBack(s.build));
			if (s.build >= 1)
				s.lamps.forEach((L) => {
					L.hidden = false;
					placeLamp(L);
				});
		}
		if (!s.busy && s.queue.length && s.queue[0].state === "queue") {
			s.busy = s.queue[0];
			s.t = 0;
			s.dur = rand(1.6, 2.4) / (1 + 0.3 * (s.level - 1));
		}
		if (s.busy) {
			s.t += dt;
			s.ring.set(Math.min(1, s.t / s.dur));
			s.ring.back.visible = true;
			s.ring.back.position.copy(slotPos(s, 0)).setY(1.62);
			s.ring.back.quaternion.copy(camera.quaternion);
			if (s.t >= s.dur) finishSale(s);
		}
		s.vendor.bob.position.y =
			0.04 +
			Math.sin(T * (s.busy ? 10 : 2) + s.plot.id) *
				(s.busy ? 0.035 : 0.02);
		s.pulse = Math.max(0, s.pulse - dt * 1.4);
		const hv = s === hoverStall ? 0.14 : 0,
			bobY = Math.sin(T * 2 + s.plot.id) * 0.06;
		s.iconS.position.y = s.iconY + bobY;
		s.iconS.scale.setScalar(0.62 + s.pulse * 0.35 + hv);
		const bs = s.pending >= 6 ? 0.3 + Math.min(0.12, s.pending / 250) : 0;
		s.badge.scale.setScalar(lerp(s.badge.scale.x, bs, Math.min(1, dt * 8)));
		s.badge.position.y = s.iconY + 0.3 + bobY;
		s.nMat.emissiveIntensity = 0.22 * NF + hv * 2;
		s.sign.visible = cycT > NIGHT_END + 6 && cycT < CYCLE - 6;
	}
	function finishSale(s) {
		const S = s.busy,
			price = s.T.price + (s.level - 1) * 2;
		s.busy = null;
		s.ring.back.visible = false;
		s.queue.shift();
		s.pending += price;
		s.served++;
		served++;
		popLabel(
			`+${price}`,
			"#fabd2f",
			V(s.plot.x + rand(-0.3, 0.3), 2.1, s.plot.front.z),
		);
		if (Math.random() < 0.35)
			log(`${s.T.name.toLowerCase()} served a spirit <em>+${price}</em>`);
		if (s.type === "mask") addAcc(S, "mask");
		else if (PROP_OF[s.type]) {
			S.prop = PROP_OF[s.type];
			S.propT = s.type === "tea" ? 8 : 1e9;
		}
		S.happyT = 1.8;
		S.bought = (S.bought || 0) + 1;
		S.stall = null;
		reflow(s);
		showBubble(S, s.type, 2.4);
		goNext(S);
	}

	// ---------- spirits, ferry, river lanterns, drum ----------
	const SG = glowPoints(150, T_SOFT);
	const SH = new THREE.InstancedMesh(
		new THREE.PlaneGeometry(0.85, 0.85).rotateX(-Math.PI / 2),
		new THREE.MeshBasicMaterial({
			map: T_SHADOW,
			transparent: true,
			depthWrite: false,
		}),
		150,
	);
	SH.count = 0;
	SH.frustumCulled = false;
	scene.add(SH);
	const GLOW_SOFT = new THREE.Color(0.95, 0.85, 0.7),
		GLOW_WARM = new THREE.Color(1, 0.62, 0.25);
	let beatT = 0,
		beatPh = 0;
	const BEAT = 0.6,
		MAX_SPIRITS = innerWidth < 700 ? 40 : 88;

	function showBubble(S, name, dur = 2.5, op = 1) {
		if (!S.bubble) {
			S.bubble = new THREE.Sprite(
				new THREE.SpriteMaterial({
					map: ICON[name],
					transparent: true,
					depthWrite: false,
				}),
			);
			S.bubble.position.y = S.sp.top + 0.34;
			S.bubble.scale.setScalar(0.42);
			S.bob.add(S.bubble);
		}
		S.bubble.material.map = ICON[name];
		S.bubbleT = dur;
		S.bubbleOp = op;
		S.bubbleAge = 0;
	}
	function routeTo(S, target) {
		S.path = planPath(S.root.position, target, S.lat);
		S.state = "walk";
	}
	// ---------- seasons: colours, snow, falling petals/leaves/snow and seasonal props ----------
	const DAYS_PER_SEASON = 3;
	const SEASONS = [
		{
			name: "spring",
			icon: "❀",
			tint: 0xf2ffd8,
			snow: 0,
			water: 0x24575a,
			fire: 0.45,
			fall: {
				a: 0xffb7d5,
				b: 0xffe3ee,
				size: 0.85,
				vy: 0.5,
				sway: 1,
				op: 0.85,
				n: 0.6,
			},
			note: "spring · the cherries are in <s>bloom</s>",
		},
		{
			name: "summer",
			icon: "☀",
			tint: 0xd2f2b0,
			snow: 0,
			water: 0x1f6168,
			fire: 1,
			fall: null,
			note: "summer · fireflies and <s>firework nights</s>",
		},
		{
			name: "autumn",
			icon: "♦",
			tint: 0xffd79a,
			snow: 0,
			water: 0x2a5052,
			fire: 0.15,
			fall: {
				a: 0xe0662a,
				b: 0xe8b040,
				size: 1.05,
				vy: 0.7,
				sway: 1.5,
				op: 0.95,
				n: 0.42,
			},
			note: "autumn · the maples turn <s>red</s>",
		},
		{
			name: "winter",
			icon: "❄",
			tint: 0xffffff,
			snow: 1,
			water: 0x3a6474,
			fire: 0,
			fall: {
				a: 0xffffff,
				b: 0xdfeaff,
				size: 0.72,
				vy: 1.0,
				sway: 0.5,
				op: 0.95,
				n: 1,
			},
			note: "winter · first <s>snow</s> over the city",
		},
	];
	// foliage per season: spring, summer, autumn, winter
	const FOLIAGE = [
		[M.cherry, 0xe58fb8, 0x4f7f3c, 0xcf7a34, 0xc9d5e6],
		[M.cherry2, 0xf4b4d0, 0x639245, 0xdb9a45, 0xe2eaf6],
		[M.maple, 0x7fa044, 0x47763a, 0xc23f16, 0x8d8580],
		[M.maple2, 0x93b04e, 0x568742, 0xe07a24, 0xb4b6bd],
		[M.green, 0x5f8a3a, 0x3f7234, 0x9c7a2c, 0x66705e],
		[M.leafy, 0x7a9c40, 0x55863a, 0xb9902f, 0x7c8474],
		[M.willow, 0x7a9c48, 0x4c7a3c, 0xb39a3a, 0x8a9088],
		[M.leaf, 0x55783a, 0x3f6a30, 0x64703a, 0x62745c],
		[M.grass, 0x4a5c2c, 0x3d5c2c, 0x6a5a2a, 0x4a4c3c],
		[M.crop, 0x9ab048, 0x5f8a34, 0xc98a2a, 0x7c8070],
		[M.lily, 0x5f8a40, 0x4f8a3c, 0x7a7a38, 0x9fb4b8],
		[M.rice, 0x86a050, 0x86a050, 0xc9a23c, 0xb0aa98],
	].map(([m, ...c]) => ({ m, c: c.map((h) => new THREE.Color(h)) }));
	const blossom = SEASONS.map((_, i) => [0.32, 0.02, 0.06, 0.05][i]);
	const tints = SEASONS.map((s) => new THREE.Color(s.tint)),
		waters = SEASONS.map((s) => new THREE.Color(s.water));
	const season = { i: 0, snow: 0, fire: 1, fallOp: 0, days: 0 };

	const FALL_N = innerWidth < 700 ? 350 : 900,
		fPos = new Float32Array(FALL_N * 3),
		fCol = new Float32Array(FALL_N * 3),
		fSeed = Float32Array.from(
			{ length: FALL_N * 2 },
			() => Math.random() * 9,
		);
	for (let i = 0; i < FALL_N; i++)
		fPos.set([rand(MX0, MX1), rand(0, 13), rand(MZ0, MZ1)], i * 3);
	const fGeo = new THREE.BufferGeometry();
	fGeo.setAttribute("position", new THREE.BufferAttribute(fPos, 3));
	fGeo.setAttribute("color", new THREE.BufferAttribute(fCol, 3));
	const falling = new THREE.Points(
		fGeo,
		new THREE.PointsMaterial({
			map: T_FLAKE,
			vertexColors: true,
			transparent: true,
			depthWrite: false,
			size: 0.8,
			opacity: 0,
		}),
	);
	falling.frustumCulled = false;
	scene.add(falling);
	let fallOf = null;
	function setFall(f) {
		fallOf = f;
		if (!f) return;
		const a = new THREE.Color(f.a),
			b = new THREE.Color(f.b);
		for (let i = 0; i < FALL_N; i++)
			tmpC.lerpColors(a, b, Math.random()).toArray(fCol, i * 3);
		fGeo.attributes.color.needsUpdate = true;
		fGeo.setDrawRange(0, Math.round(FALL_N * f.n));
		falling.material.size = f.size;
	}

	// props that only stand in one season
	const seasonal = SEASONS.map(() => {
		const g = new THREE.Group();
		scene.add(g);
		return g;
	});
	{
		const mat = (c) => std(c, { side: THREE.DoubleSide });
		const cloth = [
			mat(0xc23a2c),
			mat(0x3a5f9a),
			mat(0x8a4a86),
			mat(0xd09a35),
		];
		const carpCols = [0x2a2c34, 0xc8342a, 0x3a6fb0].map(mat);
		map.lawns.forEach(({ at: p, radius: r }, i) => {
			const o = at(p);
			// spring: picnic under the blossom
			let g = new THREE.Group();
			g.position.copy(o);
			add(g, boxG(r * 1.5, 0.03, r * 1.2), cloth[i % 4], 0, 0.03, 0);
			add(g, boxG(0.34, 0.14, 0.34), M.dark, 0, 0.1, -0.1);
			add(g, boxG(0.3, 0.05, 0.3), M.redW, 0, 0.19, -0.1);
			add(g, cylG(0.06, 0.06, 0.2, 8), M.white, 0.3, 0.14, -0.2);
			seasonal[0].add(g);
			// summer: parasol and watermelon
			g = new THREE.Group();
			g.position.copy(o);
			add(g, cylG(0.03, 0.03, 1.5, 6), M.woodD, 0, 0.75, -0.25);
			add(
				g,
				new THREE.ConeGeometry(1.0, 0.36, 14),
				cloth[(i + 1) % 4],
				0,
				1.6,
				-0.25,
			);
			add(g, boxG(r * 1.3, 0.03, r), cloth[(i + 3) % 4], 0, 0.03, 0);
			add(
				g,
				new THREE.SphereGeometry(0.16, 12, 8),
				M.pine,
				0.08,
				0.18,
				0.05,
			);
			seasonal[1].add(g);
			// autumn: a smoking pile of leaves, good for sweet potatoes
			g = new THREE.Group();
			g.position.copy(o);
			for (let k = 0; k < 26; k++) {
				const a = k * 2.4,
					q = Math.sqrt(k / 26) * 0.55;
				const m = add(
					g,
					new THREE.IcosahedronGeometry(rand(0.1, 0.17), 0),
					k % 3 ? M.leafRed : M.leafGold,
					Math.cos(a) * q,
					0.28 - q * 0.36,
					Math.sin(a) * q,
				);
				m.scale.y = 0.6;
			}
			seasonal[2].add(g);
			smokes.push([o.clone().setY(0.35), 1.1, 2]);
			// winter: snowman with a straw hat or a bucket
			g = new THREE.Group();
			g.position.copy(o);
			g.rotation.y = 0.7;
			add(g, new THREE.SphereGeometry(0.4, 14, 10), M.snow, 0, 0.34, 0);
			add(g, new THREE.SphereGeometry(0.28, 14, 10), M.snow, 0, 0.88, 0);
			for (const s of [-0.09, 0.09])
				add(
					g,
					new THREE.SphereGeometry(0.03, 6, 5),
					M.dark,
					s,
					0.94,
					0.26,
				);
			add(
				g,
				new THREE.ConeGeometry(0.035, 0.16, 6),
				M.fish,
				0,
				0.87,
				0.33,
			).rotation.x = HALF;
			add(
				g,
				new THREE.TorusGeometry(0.24, 0.05, 6, 14),
				M.red,
				0,
				0.68,
				0,
			).rotation.x = HALF;
			i % 2
				? add(
						g,
						new THREE.ConeGeometry(0.36, 0.2, 12),
						M.straw,
						0,
						1.2,
						0,
					)
				: add(g, cylG(0.2, 0.16, 0.22, 10), M.tub, 0, 1.22, 0);
			seasonal[3].add(g);
		});
		// spring: carp streamers; autumn: rice racks on the same spots
		for (const { kind, at: p } of map.props) {
			const o = at(p);
			if (kind === "carp") {
				const g = new THREE.Group();
				g.position.copy(o);
				add(g, cylG(0.035, 0.05, 4.2, 6), M.woodL, 0, 2.1, 0);
				add(
					g,
					new THREE.SphereGeometry(0.09, 8, 6),
					M.gold,
					0,
					4.25,
					0,
				);
				carpCols.forEach((m, k) => {
					const c = new THREE.Group();
					c.position.set(0.04, 3.85 - k * 0.55, 0);
					c.userData.carp = k;
					const b = add(
						c,
						new THREE.CylinderGeometry(
							0.19 - k * 0.025,
							0.11,
							1.25 - k * 0.2,
							10,
							1,
							true,
						),
						m,
						0.68 - k * 0.1,
						0,
						0,
					);
					b.rotation.z = HALF;
					add(
						c,
						new THREE.ConeGeometry(0.2, 0.3, 4),
						m,
						1.36 - k * 0.2,
						0,
						0,
					).rotation.z = HALF;
					for (const s of [-1, 1])
						add(
							c,
							new THREE.SphereGeometry(0.05, 8, 6),
							M.white,
							0.2,
							0.06,
							s * 0.14,
						);
					g.add(c);
				});
				seasonal[0].add(g);
				const a = new THREE.Group();
				a.position.copy(o);
				add(a, boxG(1.5, 0.06, 0.06), M.woodL, 0, 0.9, 0);
				for (const s of [-0.7, 0.7])
					add(a, boxG(0.06, 0.95, 0.06), M.woodD, s, 0.46, 0);
				for (let k = 0; k < 8; k++)
					add(
						a,
						new THREE.ConeGeometry(0.13, 0.62, 6),
						M.rice,
						-0.6 + k * 0.17,
						0.64,
						0,
					);
				seasonal[2].add(a);
			}
		}
		for (const s of seasonal) s.traverse((m) => (m.frustumCulled = true));
	}
	const carps = [];
	seasonal[0].traverse((o) => o.userData.carp !== undefined && carps.push(o));

	const groundTint = tints[0].clone();
	SNOW.tint.value = groundTint;
	function seasonStep(dt) {
		const S = SEASONS[season.i],
			k = dt === Infinity ? 1 : 1 - Math.exp(-dt * 0.45);
		for (const f of FOLIAGE) f.m.color.lerp(f.c[season.i], k);
		for (const m of [M.cherry, M.cherry2])
			m.emissiveIntensity = lerp(
				m.emissiveIntensity,
				blossom[season.i],
				k,
			);
		groundTint.lerp(tints[season.i], k);
		water.material.color.lerp(waters[season.i], k);
		season.snow = SNOW.amount.value = lerp(season.snow, S.snow, k);
		season.fire = lerp(season.fire, S.fire, k);
		// falling things fade out before the next kind starts
		const want = fallOf === S.fall && S.fall ? S.fall.op : 0;
		season.fallOp =
			dt === Infinity
				? S.fall
					? S.fall.op
					: 0
				: lerp(season.fallOp, want, Math.min(1, dt * 0.8));
		if (fallOf !== S.fall && (season.fallOp < 0.04 || dt === Infinity))
			setFall(S.fall);
		falling.material.opacity =
			season.fallOp * (0.7 + 0.3 * (1 - NF) + 0.2 * NF);
		falling.visible = season.fallOp > 0.02;
		seasonal.forEach((g, i) => {
			const on = i === season.i ? 1 : 0,
				y = lerp(
					g.userData.k ?? 0,
					on,
					dt === Infinity ? 1 : Math.min(1, dt * 1.5),
				);
			g.userData.k = y;
			g.visible = y > 0.02;
			g.scale.y = Math.max(0.02, y);
		});
	}
	function moveFalling(dt) {
		if (!falling.visible || !fallOf) return;
		const n = fGeo.drawRange.count;
		for (let i = 0; i < n; i++) {
			const a = fSeed[i * 2],
				j = i * 3;
			fPos[j] += (Math.sin(T * 0.8 + a) * 0.5 * fallOf.sway + 0.25) * dt;
			fPos[j + 1] -= fallOf.vy * (0.7 + fSeed[i * 2 + 1] * 0.07) * dt;
			fPos[j + 2] += Math.cos(T * 0.6 + a * 2) * 0.35 * fallOf.sway * dt;
			if (fPos[j + 1] < 0) {
				fPos[j] = rand(MX0, MX1);
				fPos[j + 1] = rand(10, 13);
				fPos[j + 2] = rand(MZ0, MZ1);
			}
		}
		fGeo.attributes.position.needsUpdate = true;
		for (const c of carps) {
			c.rotation.y = -0.5 + Math.sin(T * 1.3 + c.userData.carp) * 0.3;
			c.rotation.z =
				-0.15 + Math.sin(T * 2.1 + c.userData.carp * 2) * 0.12;
		}
	}
	const seasonEl = $("season"),
		seasonBtn = $("seasonNext");
	function setSeason(i, now = false) {
		season.i = i % 4;
		season.days = 0;
		const S = SEASONS[season.i],
			n = SEASONS[(season.i + 1) % 4];
		if (seasonEl) seasonEl.textContent = S.name;
		if (seasonBtn) {
			seasonBtn.textContent = S.icon;
			seasonBtn.setAttribute(
				"aria-label",
				`Season: ${S.name}. Switch to ${n.name}`,
			);
			seasonBtn.title = `${S.name} · switch to ${n.name}`;
		}
		if (now) {
			setFall(S.fall);
			seasonStep(Infinity);
		} else log(S.note, true);
	}

	// chimney smoke, bath steam and leaf fires: soft additive puffs
	const SMOKE_PER = 7,
		smokeG = glowPoints(smokes.length * SMOKE_PER, T_SOFT);
	function updateSmoke() {
		let n = 0;
		for (const [p, a, only] of smokes) {
			const on =
				a * (only === null ? 1 : (seasonal[only].userData.k ?? 0));
			if (on < 0.05) continue;
			for (let i = 0; i < SMOKE_PER; i++) {
				const k = (T * 0.14 + i / SMOKE_PER + p.x * 0.37) % 1,
					f = on * Math.sin(k * Math.PI) * (1 - k * 0.5) * 0.075;
				smokeG.pos.set(
					[
						p.x + Math.sin(T * 0.5 + i * 2) * 0.16 * k + k * 0.7,
						p.y + k * 2.1,
						p.z + k * 0.2,
					],
					n * 3,
				);
				smokeG.col.set([f, f * 0.95, f * 0.92], n * 3);
				smokeG.size[n++] = 0.9 + k * 2.2;
			}
		}
		smokeG.geo.setDrawRange(0, n);
		smokeG.dirty();
	}

	// ---------- activity spots: things to do besides shopping, by night and by day (map.json "activities") ----------
	const acts = map.activities.map((a, id) => ({
		...a,
		id,
		p: at(a.at),
		yaw: Math.atan2(a.look[0] - a.at[0], a.look[1] - a.at[1]),
		taken: null,
	}));
	acts.forEach((a) => (a.p.y = layout.heightAt(...a.at)));
	const ACT = {
		// pose: [seconds, what the spotlight says, prop in hand]
		fish: [16, 28, "fishing for carp", "rod"],
		pray: [8, 13, "making a wish at the shrine", null],
		juggle: [18, 28, "juggling for the crowd", null],
		play: [18, 30, "playing the flute", "flute"],
		spark: [12, 20, "lighting a sparkler", "spark"],
		sit: [12, 22, "having a quiet break", "tea"],
		feed: [10, 16, "feeding the koi", null],
		sweep: [12, 20, "sweeping the street", "broom"],
		dig: [14, 24, "tending the vegetables", "hoe"],
		hang: [10, 16, "hanging out the washing", null],
		taichi: [22, 34, "doing morning exercises", null],
		chase: [12, 20, "playing tag on the plaza", null],
		kite: [18, 30, "flying a kite", null],
		warm: [10, 18, "roasting sweet potatoes", null],
		pat: [10, 16, "building a snowman", null],
		throw: [12, 20, "in a snowball fight", null],
	};
	const isDay = () => cycT > NIGHT_END + 4 && cycT < CYCLE - 8;
	const actOpen = (a) =>
		!a.taken &&
		(a.when === "any" || (a.when === "day" ? isDay() : NF > 0.8)) &&
		(!a.season || a.season.includes(SEASONS[season.i].name));
	function startAct(S) {
		const open = acts.filter(actOpen);
		if (!open.length) return false;
		const a = pick(open);
		a.taken = S;
		S.act = a;
		if (S.bubble) S.bubbleT = Math.min(S.bubbleT, 0.3);
		routeTo(S, a.p);
		S.next = "act";
		return true;
	}
	function beginAct(S) {
		const [lo, hi, , prop] = ACT[S.act.pose];
		S.state = "act";
		S.t = rand(lo, hi);
		S.actT = 0;
		S.fxT = 1;
		S.sitY = 0;
		S.keep = S.prop;
		if (prop) {
			S.prop = prop;
			S.propT = 1e9;
		}
		if (S.act.pose === "chase")
			S.ang = Math.atan2(
				S.root.position.z - PLAZA.z,
				S.root.position.x - PLAZA.x,
			);
		if (S.act.pose === "kite") S.kite = kites.find((k) => !k.S) || null;
		if (S.kite) S.kite.S = S;
	}
	function endAct(S) {
		if (!S.act) return;
		if (S.state === "act") S.prop = S.keep || null;
		if (S.kite) S.kite.S = null;
		S.kite = null;
		S.act.taken = null;
		S.act = null;
	}

	// small bright balls: juggling and snowballs
	const BALLS = 40,
		ballMesh = new THREE.InstancedMesh(
			new THREE.SphereGeometry(0.07, 8, 6),
			new THREE.MeshBasicMaterial(),
			BALLS,
		),
		snowballs = [];
	ballMesh.setColorAt(0, new THREE.Color(1, 1, 1));
	ballMesh.frustumCulled = false;
	ballMesh.count = 0;
	scene.add(ballMesh);
	const ballC = [0xffb030, 0xff6a3a, 0x8ec07c, 0xf5b8c8].map(
		(c) => new THREE.Color(c),
	);
	const white = new THREE.Color(0.85, 0.92, 1);
	let ballN = 0;
	function ball(x, y, z, c, s = 1) {
		if (ballN >= BALLS) return;
		tmpM.makeScale(s, s, s).setPosition(x, y, z);
		ballMesh.setMatrixAt(ballN, tmpM);
		ballMesh.setColorAt(ballN++, c);
	}
	function updateBalls(dt) {
		for (let i = snowballs.length - 1; i >= 0; i--) {
			const b = snowballs[i];
			b.v.y -= 5 * dt;
			b.p.addScaledVector(b.v, dt);
			if (b.p.y < 0.1 || (b.t += dt) > 2) {
				burst(b.p, 0xdfeaff, 5, 0.5);
				snowballs.splice(i, 1);
			} else ball(b.p.x, b.p.y, b.p.z, white, 1.1);
		}
		ballMesh.count = ballN;
		ballMesh.instanceMatrix.needsUpdate = true;
		ballMesh.instanceColor.needsUpdate = true;
		ballN = 0;
	}
	const kites = [0xd8452e, 0x3f78b8].map((c) => {
		const g = new THREE.Group(),
			s = new THREE.Shape();
		s.moveTo(0, 0.62);
		s.lineTo(0.42, 0.1);
		s.lineTo(0, -0.62);
		s.lineTo(-0.42, 0.1);
		add(
			g,
			new THREE.ShapeGeometry(s),
			new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }),
		);
		for (let i = 0; i < 4; i++)
			add(
				g,
				new THREE.PlaneGeometry(0.16, 0.1),
				new THREE.MeshBasicMaterial({
					color: 0xf2dcc0,
					side: THREE.DoubleSide,
				}),
				Math.sin(i) * 0.08,
				-0.85 - i * 0.24,
				0,
			);
		const line = new THREE.Line(
			new THREE.BufferGeometry().setFromPoints([V(0, 0, 0), V(0, 1, 0)]),
			new THREE.LineBasicMaterial({
				color: 0xcfc8b8,
				transparent: true,
				opacity: 0.45,
			}),
		);
		line.frustumCulled = false;
		g.visible = line.visible = false;
		scene.add(g, line);
		return { g, line, h: 0, S: null };
	});
	function updateKites(dt) {
		for (const k of kites) {
			k.h = clamp(k.h + (k.S && k.S.t > 3 ? dt * 0.35 : -dt * 0.5), 0, 1);
			if (k.S) k.at = k.S.root.position;
			k.g.visible = k.line.visible = k.h > 0.03 && !!k.at;
			if (!k.g.visible) continue;
			const p = k.at,
				e = smooth(0, 1, k.h);
			k.g.position.set(
				p.x + 1 + e * 1.6 + Math.sin(T * 0.7) * 0.8,
				p.y + 0.6 + e * 5.2 + Math.sin(T * 1.1) * 0.3,
				p.z - e * 2.4 + Math.cos(T * 0.5) * 0.5,
			);
			k.g.rotation.set(-0.35, 0.75, Math.sin(T * 1.4) * 0.25);
			const a = k.line.geometry.attributes.position;
			a.setXYZ(0, p.x + 0.2, p.y + 0.75, p.z);
			a.setXYZ(1, k.g.position.x, k.g.position.y, k.g.position.z);
			a.needsUpdate = true;
		}
	}
	// runs every frame while a spirit is busy at its spot; returns the way it faces
	function updateAct(S, dt) {
		const a = S.act,
			p = S.root.position,
			sc = S.root.scale.x;
		// the sun went down or the season changed: wrap up
		if (
			(a.when === "day" && !isDay()) ||
			(a.season && !a.season.includes(SEASONS[season.i].name))
		)
			S.t = Math.min(S.t, 1);
		S.t -= dt;
		S.actT += dt;
		S.fxT -= dt;
		let yaw = a.yaw;
		switch (a.pose) {
			case "sweep": {
				// shuffle up and down the stretch of street
				const k = Math.sin(S.actT * 0.45) * 0.9;
				p.x = a.p.x + Math.sin(a.yaw) * k;
				p.z = a.p.z + Math.cos(a.yaw) * k;
				break;
			}
			case "chase": {
				S.ang += (2.1 / 3) * dt;
				p.set(
					PLAZA.x + Math.cos(S.ang) * 3,
					0,
					PLAZA.z + Math.sin(S.ang) * 3,
				);
				yaw = Math.atan2(-Math.sin(S.ang), Math.cos(S.ang));
				S.walkPh += 2.1 * dt * 14;
				break;
			}
			case "juggle":
				for (let i = 0; i < 4; i++) {
					const k = (S.actT * 0.85 + i / 4) % 1,
						x = lerp(-0.24, 0.24, i % 2 ? k : 1 - k) * sc;
					ball(
						p.x + Math.cos(a.yaw) * x + Math.sin(a.yaw) * 0.25,
						p.y + (0.5 + 4 * k * (1 - k) * 0.95) * sc,
						p.z - Math.sin(a.yaw) * x + Math.cos(a.yaw) * 0.25,
						ballC[i],
					);
				}
				break;
			case "spark":
				if (S.fxT <= 0) {
					S.fxT = 0.28;
					burst(
						V(
							p.x + Math.sin(a.yaw) * 0.35,
							p.y + 0.35,
							p.z + Math.cos(a.yaw) * 0.35,
						),
						pick([0xffd080, 0xffa040, 0xfff0c0]),
						3,
						0.35,
					);
				}
				break;
			case "play":
				if (S.fxT <= 0) {
					S.fxT = rand(2.2, 3.4);
					showBubble(S, "note", 1.5, 0.9);
				}
				break;
			case "fish":
				if (S.fxT <= 0) {
					S.fxT = rand(4, 8);
					const w = V(
						p.x + Math.sin(a.yaw) * 1.3,
						-0.4,
						p.z + Math.cos(a.yaw) * 1.3,
					);
					pulseRing(w, 0x9fd0d8, 1.2, 1);
					if (Math.random() < 0.3) {
						S.happyT = 1.6;
						showBubble(S, "goldfish", 1.8);
					}
				}
				break;
			case "feed":
				if (S.fxT <= 0) {
					S.fxT = rand(1.5, 2.6);
					pulseRing(
						V(
							p.x + Math.sin(a.yaw) * rand(1.2, 1.8),
							-0.42,
							p.z + Math.cos(a.yaw) * rand(1.2, 1.8),
						),
						0xffb070,
						0.8,
						0.8,
					);
				}
				break;
			case "throw":
				if (S.fxT <= 0) {
					S.fxT = rand(1.6, 2.8);
					snowballs.push({
						t: 0,
						p: V(p.x, p.y + 0.8, p.z),
						v: V(
							Math.sin(a.yaw) * 3.3 + rand(-0.3, 0.3),
							2.3,
							Math.cos(a.yaw) * 3.3 + rand(-0.3, 0.3),
						),
					});
				}
				break;
			case "pray":
				if (S.fxT <= 0 && S.actT > 5) {
					S.fxT = 99;
					showBubble(S, "heart", 1.6);
				}
				break;
		}
		if (S.t <= 0) {
			p.y = layout.heightAt(p.x + CX, p.z + CZ);
			endAct(S);
			goNext(S);
		}
		return yaw;
	}

	// ---------- townsfolk: the people who keep the city going while the market is closed ----------
	const MAX_LOCALS = innerWidth < 700 ? 14 : 30;
	function dayWants() {
		const w = [];
		for (let i = 0; i < 3; i++)
			w.push(pick(["act", "act", "act", "deliver", "stroll"]));
		return w;
	}
	function startDelivery(S) {
		const open = stalls.filter((s) => s.build >= 1 && !s.helper);
		if (!open.length) return false;
		const s = pick(open);
		s.helper = S;
		S.job = s;
		S.prop = "crate";
		S.propT = 1e9;
		routeTo(S, slotPos(s, 0));
		S.next = "deliver";
		return true;
	}

	// ---------- the nightly shrine parade: a portable shrine on six shoulders ----------
	const parade = (() => {
		const pts = [];
		for (let i = 1; i < map.parade.length; i++)
			pts.push(...(layout.route(map.parade[i - 1], map.parade[i]) || []));
		const way = pts
				.map(([x, y, h]) => V(X(x), h, Z(y)))
				.filter((p, i, a) => !i || p.distanceTo(a[i - 1]) > 0.05),
			acc = [0];
		for (let i = 1; i < way.length; i++)
			acc.push(acc[i - 1] + way[i].distanceTo(way[i - 1]));
		const g = new THREE.Group();
		for (const x of [-0.26, 0.26])
			add(g, boxG(0.07, 0.07, 2.5), M.woodL, x, 0.8, 0);
		add(g, boxG(0.86, 0.12, 0.86), M.red, 0, 0.9, 0);
		add(g, boxG(0.6, 0.6, 0.6), M.redW, 0, 1.25, 0);
		for (const [x, z, r] of [
			[0, 0.31, 0],
			[0.31, 0, HALF],
			[-0.31, 0, -HALF],
		])
			add(
				g,
				new THREE.PlaneGeometry(0.4, 0.44),
				M_GLOW,
				x,
				1.24,
				z,
			).rotation.y = r;
		hipRoof(g, 0.6, 0.6, 0.5, 1.55, 0.26, 0.14, M.gold);
		add(g, new THREE.SphereGeometry(0.1, 8, 6), M.gold, 0, 2.12, 0);
		for (const x of [-0.4, 0.4])
			for (const z of [-0.4, 0.4])
				add(g, cylG(0.03, 0.03, 0.2, 6), M.gold, x, 1.0, z);
		bake(g);
		g.visible = false;
		scene.add(g);
		const lampsP = [-1, 1].flatMap((x) =>
			[-1, 1].map((z) =>
				addLamp(V(0, -20, 0), LANTERN_COLS[0], 0.9, 0, {
					follow: g,
					off: V(x * 0.56, 1.45, z * 0.56),
					hidden: true,
				}),
			),
		);
		return {
			g,
			way,
			len: acc[acc.length - 1],
			acc,
			lampsP,
			crew: [],
			s: 0,
			on: false,
			k: 0,
		};
	})();
	const PCREW = [
		[-0.5, 0.95],
		[0.5, 0.95],
		[-0.5, 0],
		[0.5, 0],
		[-0.5, -0.95],
		[0.5, -0.95],
		[-0.35, 2.1],
		[0.35, 2.1],
		[0, -2],
	];
	const wayAt = (s, out) => {
		s = clamp(s, 0, parade.len - 0.01);
		let i = 1;
		while (parade.acc[i] < s) i++;
		return out.lerpVectors(
			parade.way[i - 1],
			parade.way[i],
			(s - parade.acc[i - 1]) / (parade.acc[i] - parade.acc[i - 1]),
		);
	};
	const _w1 = new THREE.Vector3(),
		_w2 = new THREE.Vector3();
	function startParade() {
		parade.on = true;
		parade.s = 3;
		parade.k = 0;
		parade.g.visible = true;
		parade.lampsP.forEach((L) => (L.hidden = false));
		parade.crew = PCREW.map(([x, z], i) => {
			const C = makeChar(
				pick(["neko", "tanuki", "fox", "oni", "kappa"]),
				{
					kind: "bearer",
					acc: ["band"],
					accCol: 0xf4ede0,
					prop: i > 5 ? "lantern" : null,
				},
			);
			C.off = [x, z];
			C.carry = i < 6 ? Math.sign(x) : 0;
			scene.add(C.root);
			return C;
		});
		log("the <em>shrine parade</em> sets off from the castle", true);
	}
	function stopParade() {
		parade.on = false;
		parade.g.visible = false;
		parade.lampsP.forEach((L) => {
			L.hidden = true;
			L.p.y = -20;
		});
		parade.crew.forEach((C) => {
			scene.remove(C.root);
			disposeChar(C);
		});
		parade.crew = [];
	}
	function updateParade(dt) {
		if (!parade.on) return;
		parade.s += dt * 1.15;
		const end = parade.len - 3,
			a = Math.min(
				smooth(3, 5, parade.s),
				1 - smooth(end - 2, end, parade.s),
			);
		if (parade.s >= end) return stopParade();
		wayAt(parade.s - 1.2, _w1);
		wayAt(parade.s + 1.2, _w2);
		const yaw = Math.atan2(_w2.x - _w1.x, _w2.z - _w1.z),
			g = parade.g;
		wayAt(parade.s, g.position);
		g.position.y += Math.abs(Math.sin(T * 5)) * 0.07;
		g.rotation.y = lerpAngle(
			g.rotation.y,
			yaw,
			parade.k ? Math.min(1, dt * 3) : 1,
		);
		g.rotation.z = Math.sin(T * 2.5) * 0.05;
		g.scale.setScalar(Math.max(0.01, a));
		g.updateMatrixWorld();
		parade.lampsP.forEach((L) => (L.size = 0.9 * a));
		for (const C of parade.crew) {
			const [x, z] = C.off,
				r = C.root;
			wayAt(parade.s + z, r.position);
			r.position.x += Math.cos(g.rotation.y) * x;
			r.position.z -= Math.sin(g.rotation.y) * x;
			r.rotation.y = g.rotation.y;
			C.alpha = a;
			C.moving = true;
			C.walkPh += dt * 1.15 * 12;
		}
		parade.k = 1;
	}

	function makeWants() {
		const shops = [
				...new Set(
					stalls.filter((s) => s.build >= 1).map((s) => s.type),
				),
			],
			w = [];
		const n = 1 + (Math.random() < 0.5);
		for (let i = 0; i < n && shops.length; i++) w.push(pick(shops));
		if (Math.random() < 0.55)
			w.splice(Math.floor(Math.random() * (w.length + 1)), 0, "dance");
		if (Math.random() < 0.35) w.push("release");
		if (Math.random() < 0.55)
			w.splice(Math.floor(Math.random() * (w.length + 1)), 0, "act");
		if (Math.random() < 0.6)
			w.splice(Math.floor(Math.random() * (w.length + 1)), 0, "stroll");
		return w;
	}
	function goNext(S) {
		while (S.wants.length) {
			const w = S.wants.shift();
			if (w === "dance") {
				if (NF > 0.8 && dancers.length < 14) {
					const a = rand(0, Math.PI * 2);
					dancers.push(S);
					showBubble(S, "dance", 99, 0.45);
					routeTo(
						S,
						V(
							PC.x + Math.cos(a) * DANCE_R,
							0,
							PC.z + Math.sin(a) * DANCE_R,
						),
					);
					S.next = "dance";
					return;
				}
				continue;
			}
			if (w === "act") {
				if (startAct(S)) return;
				continue;
			}
			if (w === "deliver") {
				if (startDelivery(S)) return;
				continue;
			}
			if (w === "stroll") {
				routeTo(S, strollSpot());
				S.next = "stroll";
				return;
			}
			if (w === "release") {
				const sp = pick(releaseSpots.filter((r) => !r.taken));
				if (sp && NF > 0.8) {
					sp.taken = S;
					S.rspot = sp;
					showBubble(S, "float", 99, 0.45);
					routeTo(S, sp.p);
					S.next = "release";
					return;
				}
				continue;
			}
			const p = S.root.position,
				open = stalls.filter((s) => s.build >= 1),
				by = (a, b) =>
					a.queue.length - b.queue.length ||
					a.plot.front.distanceTo(p) - b.plot.front.distanceTo(p);
			let st = open.filter((s) => s.type === w).sort(by)[0];
			if (!st || st.queue.length >= 4)
				st = open.filter((s) => s.queue.length < 5).sort(by)[0];
			if (!st) {
				// every queue is full: most come back later, some give up
				if (Math.random() < 0.8) {
					S.wants.push("stroll");
					continue;
				}
				unhappy++;
				showBubble(S, "sad", 2.2);
				continue;
			}
			S.stall = st;
			st.queue.push(S);
			showBubble(S, st.type, 99, 0.45);
			routeTo(S, slotPos(st, st.queue.length - 1));
			S.next = "queue";
			return;
		}
		if (S.local) {
			// townsfolk keep busy all day, then some stay for the festival
			if (isDay()) {
				S.wants = dayWants();
				routeTo(S, strollSpot());
				S.next = "stroll";
				return;
			}
			S.local = false;
			if (Math.random() < 0.5) {
				S.wants = ["stroll", ...makeWants()];
				return goNext(S);
			}
		}
		goRest(S);
	}
	function goRest(S) {
		const p = S.root.position,
			free = restSpots
				.filter((r) => !r.taken)
				.sort((a, b) => a.p.distanceTo(p) - b.p.distanceTo(p));
		if (!free.length || NF < 0.5) {
			startAscend(S, rand(0.5, 2));
			return;
		}
		const r = free[Math.floor(Math.random() * Math.min(3, free.length))];
		r.taken = S;
		S.rest = r;
		S.sitY = r.seat;
		if (S.bubble) S.bubbleT = Math.min(S.bubbleT, 0.3);
		routeTo(S, r.p);
		S.next = "rest";
	}
	function leaveTasks(S) {
		if (S.stall) {
			const st = S.stall,
				i = st.queue.indexOf(S);
			if (i >= 0) st.queue.splice(i, 1);
			if (st.busy === S) {
				st.busy = null;
				st.ring.back.visible = false;
			}
			reflow(st);
			S.stall = null;
		}
		if (S.rest) {
			S.rest.taken = null;
			S.rest = null;
		}
		if (S.rspot) {
			S.rspot.taken = null;
			S.rspot = null;
		}
		endAct(S);
		if (S.job) {
			S.job.helper = null;
			S.job = null;
			S.prop = null;
		}
		const d = dancers.indexOf(S);
		if (d >= 0) dancers.splice(d, 1);
	}
	function startAscend(S, delay = 0) {
		leaveTasks(S);
		S.state = "ascend";
		S.t = -delay;
		S.sitY = 0;
		S.bob.scale.set(1, 1, 1);
		if (S.bubble) S.bubbleT = Math.min(S.bubbleT, 0.3);
	}
	function spawnSpirit(mode, local = false) {
		let sp = pickSpecies();
		while (local && !sp.rig.arm) sp = pickSpecies(); // townsfolk need hands for their tools
		const S = Object.assign(makeChar(sp), {
			local,
			state: mode === "river" ? "arrive" : mode,
			path: [],
			speed: rand(0.95, 1.25),
			wants: local ? dayWants() : makeWants(),
			t: 0,
			alpha: mode === "ride" ? 1 : 0,
			sitY: 0,
			lat: rand(-0.28, 0.28),
			glowS: 1,
		});
		if (mode === "river") {
			const r = pick(releaseSpots);
			S.to = r.p.clone();
			S.to.x += rand(-0.2, 0.2);
			S.from = r.w.clone();
			S.root.position.copy(S.from);
		} else if (mode === "gate") {
			S.root.position.copy(at(pick(map.gates)));
			goNext(S);
		} else if (mode === "shrine") {
			S.root.position.copy(
				at([22 + rand(-0.4, 0.4), 4.4], map.hill.height),
			);
			goNext(S);
		}
		scene.add(S.root);
		spirits.push(S);
		return S;
	}
	function arriveAt(S) {
		const p = S.root.position;
		if (S.next === "act") beginAct(S);
		else if (S.next === "deliver") {
			S.state = "look";
			S.t = 1.6;
			S.happyT = 1.4;
			S.prop = null;
			if (S.job) {
				S.job.pulse = 1;
				S.job.helper = null;
				burst(V(p.x, 0.6, p.z), 0xd8b070, 6, 0.5);
				log(
					`fresh supplies for the <s>${S.job.T.name.toLowerCase()}</s>`,
				);
				S.job = null;
			}
		} else if (S.next === "rest") {
			S.state = "rest";
			S.t = rand(5, 9);
			S.hearted = false;
		} else if (S.next === "dance") {
			S.state = "dance";
			S.t = rand(10, 18);
			S.ang = Math.atan2(p.z - PC.z, p.x - PC.x);
			S.bubbleT = Math.min(S.bubbleT, 0.3);
		} else if (S.next === "stroll") {
			S.state = "look";
			S.t = rand(0.8, 2.6);
		} else if (S.next === "release") {
			S.state = "release";
			S.t = 2.2;
			S.released = false;
			S.bubbleT = Math.min(S.bubbleT, 0.3);
		} else S.state = "queue";
	}
	function updateSpirit(S, dt) {
		const p = S.root.position,
			b = S.bob;
		if (S.state !== "ascend" && S.state !== "arrive")
			S.alpha = Math.min(1, S.alpha + dt * 1.4);
		let yaw = null,
			moving = false;
		switch (S.state) {
			case "arrive": {
				S.t += dt / 2.2;
				const k = Math.min(1, S.t),
					e = k * k * (3 - 2 * k);
				p.lerpVectors(S.from, S.to, e);
				p.y = lerp(-0.5, 0, e) + Math.sin(k * Math.PI) * 1.1;
				b.scale.setScalar(0.25 + 0.75 * smooth(0.45, 1, k));
				S.alpha = Math.min(1, k * 2.5);
				S.glowS = lerp(2.4, 1, smooth(0.4, 1, k));
				yaw = Math.atan2(S.to.x - S.from.x, S.to.z - S.from.z);
				if (k >= 1) {
					p.y = 0;
					burst(V(p.x, 0.3, p.z), 0x8ec07c, 6, 0.5);
					goNext(S);
				}
				break;
			}
			case "ride":
				boat.g.localToWorld(p.copy(S.offset));
				yaw = boat.g.rotation.y - Math.PI / 2;
				break;
			case "hop": {
				S.t += dt / 0.7;
				if (S.t < 0) {
					boat.g.localToWorld(p.copy(S.offset));
					break;
				}
				if (!S.from) S.from = p.clone();
				const k = Math.min(1, S.t);
				p.lerpVectors(S.from, S.to, k);
				p.y = lerp(S.from.y, 0, k) + Math.sin(k * Math.PI) * 0.7;
				yaw = -Math.PI / 2;
				if (k >= 1) {
					p.y = 0;
					goNext(S);
				}
				break;
			}
			case "walk": {
				const tgt = S.path[0];
				if (!tgt) {
					arriveAt(S);
					break;
				}
				tmpV.set(tgt.x - p.x, 0, tgt.z - p.z);
				const d = tmpV.length(),
					step = S.speed * dt;
				if (d <= step) {
					p.set(tgt.x, tgt.y, tgt.z);
					S.path.shift();
					if (!S.path.length) arriveAt(S);
				} else {
					const k = step / d;
					p.x += tmpV.x * k;
					p.z += tmpV.z * k;
					p.y += (tgt.y - p.y) * Math.min(1, k * 1.2);
					yaw = Math.atan2(tmpV.x, tmpV.z);
					moving = true;
					S.walkPh += step * 14;
				}
				break;
			}
			case "queue":
				if (S.stall)
					yaw = Math.atan2(
						S.stall.plot.x - p.x,
						S.stall.plot.z - p.z,
					);
				break;
			case "dance":
				S.ang += 0.32 * dt;
				S.t -= dt;
				p.set(
					PC.x + Math.cos(S.ang) * DANCE_R,
					0,
					PC.z + Math.sin(S.ang) * DANCE_R,
				);
				yaw =
					Math.atan2(-Math.sin(S.ang), Math.cos(S.ang)) +
					Math.sin(T * 5.2 + S.ph) * 0.55;
				if (S.t <= 0) {
					const d = dancers.indexOf(S);
					if (d >= 0) dancers.splice(d, 1);
					goNext(S);
				}
				break;
			case "act":
				yaw = updateAct(S, dt);
				break;
			case "look":
				if ((S.t -= dt) <= 0) goNext(S);
				break;
			case "release":
				S.t -= dt;
				yaw = S.rspot.yaw;
				b.scale.set(1, S.t > 0.4 ? 0.88 : 1, 1);
				if (!S.released && S.t < 1.3) {
					S.released = true;
					if (S.prop === "lantern") S.prop = null;
					spawnRiverLantern(S.rspot.w.x, S.rspot.w.z);
					if (Math.random() < 0.5)
						log("a spirit set a <em>lantern</em> on the water");
				}
				if (S.t <= 0) {
					b.scale.set(1, 1, 1);
					S.rspot.taken = null;
					S.rspot = null;
					goNext(S);
				}
				break;
			case "rest":
				yaw = S.rest ? S.rest.yaw : 0;
				S.t -= dt;
				if (S.t < 3 && !S.hearted) {
					S.hearted = true;
					showBubble(S, "heart", 1.8);
				}
				if (S.t <= 0) startAscend(S);
				break;
			case "ascend": {
				S.t += dt;
				if (S.t < 0) break;
				p.y += dt * (0.45 + S.t * 0.55);
				p.x += Math.sin(S.t * 3 + S.ph) * dt * 0.35;
				S.alpha = Math.max(0, 1 - smooth(1.1, 3.1, S.t));
				b.scale.setScalar(Math.max(0.25, 1 - S.t * 0.22));
				if (S.t > 3.2) S.dead = true;
				break;
			}
		}
		if (yaw !== null)
			S.root.rotation.y = lerpAngle(
				S.root.rotation.y,
				yaw,
				Math.min(1, dt * 8),
			);
		S.moving = moving;
		b.position.y = S.state === "rest" ? S.sitY + 0.01 : 0;
		if (S.prop && (S.propT -= dt) < 0) S.prop = null;
		if (S.bubble) {
			S.bubbleT -= dt;
			S.bubbleAge += dt;
			const a = clamp(S.bubbleT / 0.35, 0, 1) * S.bubbleOp * S.alpha;
			S.bubble.material.opacity = a;
			S.bubble.visible = a > 0.01;
			S.bubble.scale.setScalar(
				0.36 * Math.min(1, easeBack(Math.min(1, S.bubbleAge * 3))),
			);
		}
	}
	function disposeSpirit(S) {
		scene.remove(S.root);
		disposeChar(S);
		if (S.bubble) S.bubble.material.dispose();
	}
	function drawSpiritFx() {
		let n = 0;
		for (const S of spirits) {
			const p = S.root.position,
				sc = S.root.scale.x,
				up = S.state === "arrive" || S.state === "ascend",
				sp = S.sp;
			SG.pos[n * 3] = p.x;
			SG.pos[n * 3 + 1] =
				p.y + (sp.top * 0.42 * S.bob.scale.y + S.bob.position.y) * sc;
			SG.pos[n * 3 + 2] = p.z;
			const a = S.alpha * (0.06 + 0.2 * NF) * (up ? 2.6 : sp.glow * 1.4),
				gc =
					sp.key === "wisp"
						? S.cA
						: sp.key === "chochin"
							? GLOW_WARM
							: GLOW_SOFT;
			SG.col[n * 3] = gc.r * a;
			SG.col[n * 3 + 1] = gc.g * a;
			SG.col[n * 3 + 2] = gc.b * a;
			SG.size[n] =
				1.5 *
				sc *
				(S.state === "arrive"
					? S.glowS
					: S.state === "ascend"
						? 1 + Math.max(0, S.t) * 0.8
						: 1);
			const show =
				!up && S.state !== "ride" && S.state !== "hop" && S.alpha > 0.3
					? sc
					: 0;
			tmpM.makeScale(show, 1, show).setPosition(p.x, p.y + 0.015, p.z);
			SH.setMatrixAt(n, tmpM);
			n++;
		}
		SG.geo.setDrawRange(0, n);
		SG.dirty();
		SH.count = n;
		SH.instanceMatrix.needsUpdate = true;
	}

	// ferry that travels down the river and stops at the pier
	const boat = (() => {
		const g = new THREE.Group();
		const hull = new THREE.BoxGeometry(2.4, 0.3, 0.8, 4, 1, 1),
			pos = hull.attributes.position;
		for (let i = 0; i < pos.count; i++) {
			const k = Math.abs(pos.getX(i)) / 1.2;
			if (k > 0.5) {
				pos.setZ(i, pos.getZ(i) * (1 - (k - 0.5) * 1.4));
				pos.setY(i, pos.getY(i) + (k - 0.5) * 0.3);
			}
		}
		hull.computeVertexNormals();
		add(g, hull, M.woodD, 0, 0.05, 0);
		add(g, boxG(1.5, 0.04, 0.46), M.woodL, 0, 0.19, 0);
		add(g, cylG(0.025, 0.025, 1.0, 6), M.woodD, -1.0, 0.55, 0);
		add(g, boxG(0.3, 0.03, 0.03), M.woodD, -0.88, 1.03, 0);
		const ferry = makeChar("kappa", {
			kind: "ferry",
			pal: 1,
			acc: ["hat"],
		});
		ferry.root.position.set(0.9, 0.16, 0);
		ferry.root.rotation.y = -Math.PI / 2;
		g.add(ferry.root);
		g.visible = false;
		scene.add(g);
		return {
			g,
			ferry,
			lamp: addLamp(V(0, -20, 0), LANTERN_COLS[1], 0.9, 0, {
				follow: g,
				off: V(-0.76, 0.84, 0),
				hidden: true,
			}),
			state: "idle",
			t: 0,
			s: 0,
			riders: [],
		};
	})();
	const ferry = course(map.river.boat),
		ferryStop = ferry.nearest(
			...((p) => [p.x, p.z])(at(map.river.ferryStop)),
		);
	function boatPose() {
		const p = ferry.at(boat.s),
			k =
				smooth(0, 2.5, boat.s) *
				(1 - smooth(ferry.len - 2, ferry.len, boat.s));
		boat.g.position.set(p.x, -0.5 + Math.sin(T * 1.6) * 0.03, p.z);
		boat.g.rotation.set(
			Math.sin(T * 1.2) * 0.03,
			Math.atan2(p.dz, -p.dx),
			0,
		);
		boat.g.scale.setScalar(Math.max(0.01, k));
		boat.lamp.size = 0.9 * k;
		boat.g.updateMatrixWorld();
	}
	function startBoat() {
		const local = isDay();
		boat.state = "in";
		boat.s = 0;
		boat.g.visible = true;
		boat.lamp.hidden = false;
		boat.riders = [];
		boatPose();
		for (let i = 0; i < 3; i++) {
			const S = spawnSpirit("ride", local);
			S.offset = V(-0.62 + i * 0.5, 0.2, 0);
			boat.riders.push(S);
		}
	}
	function updateBoat(dt) {
		if (boat.state === "idle") return;
		if (boat.state === "in") {
			boat.s += dt * 2.0 * clamp((ferryStop - boat.s) / 5, 0.12, 1);
			if (boat.s >= ferryStop - 0.02) {
				boat.state = "dock";
				boat.t = 0;
				boat.riders.forEach((S, i) => {
					if (S.state === "ride") {
						S.state = "hop";
						S.t = -i * 0.35;
						S.from = null;
						S.to = V(X(45.8), 0, Z(35.75 + i * 0.35));
					}
				});
				log(
					boat.riders[0].local
						? "the morning ferry brings <s>helpers</s>"
						: `a ferry docked with <s>${boat.riders.length} spirits</s>`,
					true,
				);
			}
		} else if (boat.state === "dock") {
			boat.t += dt;
			if (boat.t > 2.6) boat.state = "out";
		} else if (boat.state === "out") {
			boat.s +=
				dt * 2.0 * clamp((boat.s - ferryStop) / 3 + 0.12, 0.12, 1);
			if (boat.s >= ferry.len) {
				boat.state = "idle";
				boat.g.visible = false;
				boat.lamp.hidden = true;
			}
		}
		boatPose();
		boat.ferry.bob.position.y = 0.04 + Math.sin(T * 2) * 0.02;
	}

	// lanterns floating down the canal and river, or circling the pond
	const RL_MAX = 80,
		rlBase = new THREE.InstancedMesh(
			new THREE.BoxGeometry(0.3, 0.06, 0.3),
			M.woodD,
			RL_MAX,
		),
		riverLanterns = [];
	rlBase.count = 0;
	rlBase.frustumCulled = false;
	scene.add(rlBase);
	function spawnRiverLantern(x, z) {
		if (riverLanterns.length >= RL_MAX) return;
		const R = { ph: Math.random() * 9, sp: rand(0.3, 0.45), age: 0 },
			dp = Math.hypot(x - POND.x, z - POND.z);
		if (dp < map.pond.radius) {
			R.pond = true;
			R.a = Math.atan2(z - POND.z, x - POND.x);
			R.r = Math.max(3.1, Math.min(dp, 4));
			if (riverLanterns.filter((r) => r.pond).length >= 14) return;
		} else {
			R.s = flow.nearest(x, z);
			const p = flow.at(R.s);
			R.off = (x - p.x) * -p.dz + (z - p.z) * p.dx;
		}
		R.L = addLamp(V(x, -0.3, z), LANTERN_COLS[1], 1.05, 0, { glow: 1.05 });
		riverLanterns.push(R);
	}
	function updateRiverLanterns(dt) {
		const vis0 = smooth(0.05, 0.45, NF);
		for (let i = riverLanterns.length - 1; i >= 0; i--) {
			const R = riverLanterns[i],
				y = -0.46 + Math.sin(T * 1.4 + R.ph) * 0.02;
			let x,
				z,
				vis = vis0 * Math.min(1, (R.age += dt) * 1.5);
			if (R.pond) {
				// drift slowly around, staying clear of the teahouse and its bridge
				R.a += (Math.sin(T * 0.05 + R.ph) * 0.02 * dt) / 1;
				if (Math.abs(Math.sin(R.a)) < 0.45 && Math.cos(R.a) > 0)
					R.a += Math.sign(Math.sin(R.a) || 1) * dt * 0.1;
				x = POND.x + Math.cos(R.a) * R.r;
				z = POND.z + Math.sin(R.a) * R.r;
			} else {
				R.s += R.sp * dt;
				const p = flow.at(R.s),
					w = R.s < 13 ? 1.05 : 1.3;
				R.off += (clamp(R.off, -w, w) - R.off) * Math.min(1, dt * 0.5);
				const o = R.off + Math.sin(T * 0.5 + R.ph) * 0.1;
				x = p.x - p.dz * o;
				z = p.z + p.dx * o;
				vis *= 1 - smooth(flow.len - 2, flow.len - 0.2, R.s);
			}
			R.L.size = 1.05 * vis;
			R.L.p.set(x, y + 0.17, z);
			placeLamp(R.L);
			tmpM.makeRotationY(R.ph + T * 0.1)
				.scale(tmpV.set(vis, vis, vis))
				.setPosition(x, y, z);
			rlBase.setMatrixAt(i, tmpM);
			if ((!R.pond && R.s > flow.len - 0.1) || vis0 <= 0) {
				killLamp(R.L);
				riverLanterns.splice(i, 1);
			}
		}
		rlBase.count = riverLanterns.length;
		rlBase.instanceMatrix.needsUpdate = true;
	}

	// drummer on the festival tower
	const drummer = makeChar("oni", {
		kind: "drummer",
		pal: 0,
		acc: ["band"],
		accCol: 0xf4ede0,
		prop: "stick",
		prop2: "stick",
	});
	drummer.root.position.set(PC.x, 1.7, PC.z - 0.44);
	scene.add(drummer.root);
	function updateDrum(dt) {
		beatT += dt;
		if (beatT >= BEAT) {
			beatT -= BEAT;
			if (NF > 0.8)
				pulseRing(V(PC.x, 1.72, PC.z + 0.15), 0xfabd2f, 2.6, 0.6);
		}
		beatPh = beatT / BEAT;
	}

	// ---------- autoplay player ----------
	const cur = {
		el: $("cursor"),
		x: innerWidth * 0.75,
		y: innerHeight * 0.7,
		vis: 0,
		show: false,
		tgt: null,
		job: null,
		wait: 0,
		next: 2.2,
		idle: 0,
	};
	function* moveTo(fn) {
		cur.tgt = fn;
		cur.show = true;
		for (;;) {
			const p = fn();
			if (Math.hypot(p.x - cur.x, p.y - cur.y) < 4) return;
			yield 0;
		}
	}
	function click() {
		cur.el.classList.add("down");
		czLater(() => cur.el.classList.remove("down"), 140);
		const r = document.createElement("div");
		r.className = "cz-ripple";
		r.style.left = cur.x + "px";
		r.style.top = cur.y + "px";
		czRoot.append(r);
		czLater(() => r.remove(), 600);
	}
	function chooseType(plot) {
		const have = stalls.map((s) => s.type),
			opts = Object.keys(TYPES).filter((k) =>
				TYPES[k].kinds.includes(plot.kind),
			);
		const fresh = opts.filter((k) => !have.includes(k));
		return pick(fresh.length ? fresh : opts);
	}
	function* jobBuild(plot) {
		const type = chooseType(plot);
		yield* moveTo(() => toScreen(V(plot.x, 0.1, plot.z)));
		yield 0.25;
		click();
		plot.target = true;
		const prev = new THREE.Sprite(
			new THREE.SpriteMaterial({
				map: ICON[type],
				transparent: true,
				opacity: 0.75,
				depthWrite: false,
			}),
		);
		prev.position.set(plot.x, 1.3, plot.z);
		prev.scale.setScalar(0.7);
		scene.add(prev);
		yield 1.0;
		click();
		plot.target = false;
		scene.remove(prev);
		prev.material.dispose();
		if (plot.stall) return;
		const cost = buildCost();
		coins -= cost;
		popLabel(`-${cost}`, "#fb4934", V(plot.x, 1.4, plot.z), 1.1);
		createStall(plot, type);
		log(
			`autoplay built a <s>${TYPES[type].name.toLowerCase()}</s> <u>-${cost}</u>`,
			true,
		);
		yield 0.8;
	}
	function* jobCollect(list) {
		for (const s of list) {
			if (!stalls.includes(s) || !s.pending) continue;
			yield* moveTo(() => toScreen(V(s.plot.x, s.iconY, s.plot.z)));
			yield 0.15;
			click();
			collect(s, "autoplay");
			yield 0.35;
		}
	}
	function* jobUpgrade(s) {
		yield* moveTo(() => toScreen(V(s.plot.x, s.iconY, s.plot.z)));
		yield 0.3;
		if (!stalls.includes(s) || coins < upCost(s)) return;
		click();
		const c = upCost(s);
		coins -= c;
		upgrade(s);
		log(
			`upgraded ${s.T.name.toLowerCase()} to <s>lv ${s.level}</s> <u>-${c}</u>`,
			true,
		);
		yield 0.6;
	}
	function* jobInspect(s) {
		const ox = rand(-0.6, 0.6);
		yield* moveTo(() => toScreen(V(s.plot.x + ox, 1.2, s.plot.z)));
		yield 1.1;
	}
	function plan() {
		const day = cycT >= DAWN_END,
			rich = stalls
				.filter((s) => s.pending >= 10)
				.sort((a, b) => b.pending - a.pending);
		const free = plots.filter((p) => !p.stall),
			ups = stalls.filter(
				(s) => s.level < 3 && s.build >= 1 && coins >= upCost(s),
			);
		if (rich.length && (Math.random() < 0.5 || coins < 30))
			return jobCollect(rich.slice(0, day ? 6 : 3));
		if (free.length && coins >= buildCost()) return jobBuild(pick(free));
		if (ups.length) return jobUpgrade(pick(ups));
		if (rich.length) return jobCollect(rich.slice(0, 3));
		return stalls.length ? jobInspect(pick(stalls)) : null;
	}
	function builderTick(dt) {
		if (cur.job) {
			if (cur.wait > 0) cur.wait -= dt;
			else {
				const r = cur.job.next();
				if (r.done) {
					cur.job = null;
					cur.idle = 0;
					cur.next = cycT >= DAWN_END ? rand(1.8, 4) : rand(2.5, 5.5);
				} else cur.wait = r.value || 0;
			}
		} else {
			cur.next -= dt;
			cur.idle += dt;
			if (cur.idle > 1.2) cur.show = false;
			if (cur.next <= 0) {
				cur.job = plan();
				if (!cur.job) cur.next = 2;
			}
		}
		if (cur.tgt) {
			const p = cur.tgt(),
				k = 1 - Math.exp(-dt * 4.5);
			cur.x += (p.x - cur.x) * k;
			cur.y += (p.y - cur.y) * k;
		}
		cur.vis = lerp(cur.vis, cur.show ? 1 : 0, Math.min(1, dt * 6));
		cur.el.style.opacity = cur.vis.toFixed(3);
		cur.el.style.transform = `translate(${cur.x - 3}px,${cur.y - 2}px)`;
	}

	// ---------- day / night ----------
	const CYCLE = 205,
		NIGHT_END = 116,
		DAWN_END = 130;
	function nightFactor(t) {
		if (t < NIGHT_END) return 0.35 + 0.65 * smooth(0, 5, t);
		if (t < DAWN_END) return 1 - smooth(NIGHT_END, DAWN_END, t);
		return 0.35 * smooth(CYCLE - 8, CYCLE, t);
	}
	function clockStr(t) {
		let m =
			t < NIGHT_END
				? 1080 + (t / NIGHT_END) * 600
				: t < DAWN_END
					? 1680 + ((t - NIGHT_END) / (DAWN_END - NIGHT_END)) * 120
					: 1800 + ((t - DAWN_END) / (CYCLE - DAWN_END)) * 720;
		m = (Math.floor(m / 10) * 10) % 1440;
		return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
	}
	function seed(anim) {
		[
			[0, "ramen"],
			[1, "lantern"],
			[2, "tea"],
			[4, "ramen"],
			[5, "goldfish"],
			[7, "mask"],
			[8, "candy"],
			[9, "goldfish"],
			[11, "dango"],
			[13, "taiyaki"],
			[14, "tea"],
		].forEach(([i, t]) => createStall(plots[i], t, anim));
	}
	function onDawn() {
		spirits.forEach((S) => {
			if (S.state !== "ascend") startAscend(S, rand(0, 5));
		});
		log("dawn · the spirits drift home", true);
	}
	function onDay() {
		if (plots.every((p) => p.stall && p.stall.level >= 3)) {
			[...stalls].forEach(removeStall);
			coins = 90;
			served = unhappy = 0;
			nightNo = 0;
			seed(true);
			log("market maxed · starting a <s>new save</s>", true);
		} else log("market closed · the <s>townsfolk</s> get to work", true);
	}
	function onNight() {
		nightNo++;
		paradeT = rand(22, 34);
		if (++season.days >= DAYS_PER_SEASON) setSeason(season.i + 1);
		else log(`night ${nightNo} · lanterns lit, festival open`, true);
	}

	// ---------- fireworks ----------
	const FW_MAX = 1800,
		FW = glowPoints(FW_MAX, T_SOFT),
		fwParts = [],
		rockets = [];
	const FW_COLS = [
		[1, 0.75, 0.2],
		[1, 0.45, 0.15],
		[0.98, 0.3, 0.25],
		[0.55, 0.85, 0.5],
		[0.85, 0.55, 0.75],
		[1, 0.95, 0.8],
	].map((c) => new THREE.Color(...c));
	function launchFirework() {
		const x = rand(-12, 16),
			z = rand(-24, -12);
		rockets.push({
			p: V(x + rand(-1, 1), 1.5, z - 4),
			to: V(x, rand(7.5, 10.5), z),
			t: 0,
			dur: rand(1, 1.4),
			col: pick(FW_COLS),
		});
	}
	function explode(r) {
		const n = 80 + Math.floor(Math.random() * 50),
			sp = rand(4, 5.6),
			col2 = Math.random() < 0.4 ? pick(FW_COLS) : r.col;
		for (let i = 0; i < n; i++) {
			const u = Math.random() * 2 - 1,
				a = Math.random() * Math.PI * 2,
				s = Math.sqrt(1 - u * u),
				v = sp * (0.85 + Math.random() * 0.15);
			fwParts.push({
				p: r.to.clone(),
				v: V(Math.cos(a) * s * v, u * v, Math.sin(a) * s * v),
				life: 0,
				max: rand(1.4, 2.2),
				col: i % 3 ? r.col : col2,
				size: rand(0.8, 1.2),
			});
		}
		flash.position.copy(r.to);
		flash.color.copy(r.col);
		flash.intensity = 60;
	}
	function updateFireworks(dt) {
		for (let i = rockets.length - 1; i >= 0; i--) {
			const r = rockets[i];
			r.t += dt / r.dur;
			if (r.t >= 1) {
				explode(r);
				rockets.splice(i, 1);
			}
		}
		let n = 0;
		for (const r of rockets) {
			const e = 1 - (1 - r.t) ** 2;
			FW.pos.set(
				[
					lerp(r.p.x, r.to.x, e),
					lerp(r.p.y, r.to.y, e),
					lerp(r.p.z, r.to.z, e),
				],
				n * 3,
			);
			FW.col.set([1, 0.8, 0.5], n * 3);
			FW.size[n++] = 0.5;
		}
		for (let i = fwParts.length - 1; i >= 0; i--) {
			const f = fwParts[i];
			f.life += dt;
			if (f.life >= f.max) {
				fwParts.splice(i, 1);
				continue;
			}
			f.v.multiplyScalar(Math.max(0, 1 - 1.6 * dt));
			f.v.y -= 2.2 * dt;
			f.p.addScaledVector(f.v, dt);
			if (n >= FW_MAX) continue;
			const k =
				(1 - f.life / f.max) *
				(0.7 + 0.3 * Math.sin(f.life * 40 + i)) *
				1.6 *
				Math.min(1, f.life * 6); // ramp in: avoids a blown-out flash while every spark still overlaps
			FW.pos.set([f.p.x, f.p.y, f.p.z], n * 3);
			FW.col.set([f.col.r * k, f.col.g * k, f.col.b * k], n * 3);
			FW.size[n++] = f.size * (0.6 + 0.4 * (1 - f.life / f.max));
		}
		FW.geo.setDrawRange(0, n);
		FW.dirty();
		flash.intensity *= Math.max(0, 1 - dt * 5);
	}

	// ---------- per-frame world ----------
	let paradeT = 24,
		spawnT = 0,
		boatT = 8,
		rlT = 0,
		fwT = 5;
	function spawnTick(dt) {
		if (NF > 0.9 && cycT > 6 && cycT < NIGHT_END - 3) {
			fwT -= dt;
			if (fwT <= 0) {
				launchFirework();
				fwT =
					(cycT > NIGHT_END - 14 ? rand(0.35, 0.9) : rand(2.2, 5.5)) *
					(season.i === 1 ? 0.5 : 1);
			}
			if (
				!parade.on &&
				(paradeT -= dt) <= 0 &&
				cycT < NIGHT_END - parade.len / 1.15
			) {
				paradeT = 1e9;
				startParade();
			}
		}
		if (isDay() && cycT < CYCLE - 20) {
			spawnT -= dt;
			boatT -= dt;
			if (spawnT <= 0 && spirits.length < MAX_LOCALS) {
				spawnT = rand(0.5, 1.3);
				spawnSpirit("gate", true);
			}
			if (boatT <= 0 && boat.state === "idle") {
				boatT = rand(30, 45);
				startBoat();
			}
		}
		if (NF < 0.85 || cycT > NIGHT_END - 10 || !stalls.length) return;
		spawnT -= dt;
		boatT -= dt;
		rlT -= dt;
		if (spawnT <= 0 && spirits.length < MAX_SPIRITS) {
			spawnT = (rand(0.8, 1.8) * 5) / (4 + stalls.length);
			const r = Math.random();
			spawnSpirit(r < 0.5 ? "river" : r < 0.78 ? "gate" : "shrine");
		}
		if (boatT <= 0 && boat.state === "idle") {
			boatT = rand(28, 40);
			startBoat();
		}
		if (rlT <= 0) {
			rlT = rand(1.6, 3.2);
			Math.random() < 0.75
				? spawnRiverLantern(X(29.4), Z(17.95 + rand(-0.8, 0.8)))
				: spawnRiverLantern(POND.x + rand(-3, 3), POND.z + rand(1, 4));
		}
	}
	function updateWorld(dt) {
		const dayF = 1 - NF;
		scene.background.lerpColors(BG_NIGHT, BG_DAY, dayF);
		scene.fog.color.copy(scene.background);
		hemi.intensity = lerp(1.35 + season.snow * 0.25, 2.1, dayF);
		hemi.color.lerpColors(HEMI_N, HEMI_D, dayF);
		moon.intensity = lerp(1.0, 2.5, dayF);
		moon.color.lerpColors(MOON_C, SUN_C, dayF);
		warmLights.forEach((l, i) => {
			l.intensity =
				NF * (i < 2 ? 14 : 9) * (1 + Math.sin(T * 6 + i * 2) * 0.1);
		});
		M_INT.color.setRGB(1, 0.45, 0.14).multiplyScalar(0.8 * NF);
		M_GLOW.color.setRGB(1, 0.52, 0.18).multiplyScalar(0.75 * NF);
		groundMat.emissiveIntensity = 4.8 * NF;
		M.paper.emissiveIntensity = 1.5 * NF;
		facades.forEach((m) => {
			m.emissiveIntensity = 0.85 * NF;
		});
		bloom.strength = 0.22 + 0.4 * NF;
		windU.value = T;
		flowMat.opacity = 0.05 + 0.04 * NF;
		for (const L of lamps) {
			if (L.dead) continue;
			if (L.follow) {
				L.p.copy(L.off).applyMatrix4(L.follow.matrixWorld);
				placeLamp(L);
			}
			const on = L.hidden
					? 0
					: smooth(0.35 + L.th * 0.6, 0.45 + L.th * 0.6, NF),
				f =
					on *
					(0.86 +
						0.14 *
							Math.sin(T * 7 + L.ph) *
							Math.sin(T * 2.3 + L.ph * 2));
			lampMesh.setColorAt(
				L.i,
				tmpC.copy(L.col).multiplyScalar(0.12 + 1.75 * f),
			);
			LG.col[L.i * 3] = L.col.r * f * 0.8;
			LG.col[L.i * 3 + 1] = L.col.g * f * 0.8;
			LG.col[L.i * 3 + 2] = L.col.b * f * 0.8;
		}
		lampMesh.instanceColor.needsUpdate = true;
		LG.dirty();
		for (let i = 0; i < FF; i++) {
			const [x, y, z, ph] = ffSeed[i];
			ffPos[i * 3] = x + Math.sin(T * 0.3 + ph) * 0.8;
			ffPos[i * 3 + 1] = y + Math.sin(T * 0.7 + ph * 2) * 0.3;
			ffPos[i * 3 + 2] = z + Math.cos(T * 0.25 + ph) * 0.8;
		}
		ffGeo.attributes.position.needsUpdate = true;
		fireflies.material.opacity = 0.95 * NF * season.fire;
		seasonStep(dt);
		moveFalling(dt);
		updateSmoke();
		waterNormal.offset.x += dt * 0.006;
		waterNormal.offset.y += dt * 0.004;
		flowTex.offset.x += dt * 0.07;
		for (const p of plots)
			if (!p.stall) {
				p.marker.material.color.set(p.target ? 0x8ec07c : 0xebdbb2);
				p.marker.material.opacity = p.target
					? 0.55 + 0.3 * Math.sin(T * 8)
					: 0.14 + 0.06 * Math.sin(T * 1.5 + p.id);
			}
	}

	// wish lanterns released by clicking
	const sky = [];
	function wishLantern(p) {
		const g = new THREE.Group();
		g.position.copy(p);
		const mat = new THREE.MeshBasicMaterial({
			color: new THREE.Color(1, 0.6, 0.22).multiplyScalar(2.2),
			transparent: true,
			opacity: 0,
		});
		add(g, boxG(0.3, 0.38, 0.3), mat);
		const gl = glowSprite(2.2);
		g.add(gl);
		scene.add(g);
		sky.push({ g, mat, gl, t: 0, ph: Math.random() * 9 });
	}
	function updateSky(dt) {
		for (let i = sky.length - 1; i >= 0; i--) {
			const L = sky[i];
			L.t += dt;
			L.g.position.y += dt * (0.5 + L.t * 0.08);
			L.g.position.x += Math.sin(L.t * 0.8 + L.ph) * dt * 0.25;
			const a = Math.min(1, L.t * 2) * (1 - smooth(8, 12, L.t));
			L.mat.opacity = a;
			L.gl.material.opacity = 0.9 * a;
			if (L.t > 12) {
				scene.remove(L.g);
				L.mat.dispose();
				L.gl.material.dispose();
				sky.splice(i, 1);
			}
		}
	}

	// ---------- spotlight: a follow-cam close-up of one spirit, drawn into the corner card ----------
	const LINEUP = new URLSearchParams(location.search).has("lineup");
	const spot = {
		on: false,
		box: czRoot.querySelector(".cz-spot"),
		v: $("spotV"),
		nm: $("spotName"),
		sp: $("spotSp"),
		act: $("spotDo"),
		x: $("spotX"),
		S: null,
		t: 0,
		pin: false,
		cam: new THREE.PerspectiveCamera(34, 1.4, 0.15, 140),
		pos: V(0, 6, 20),
		look: V(0, 0, 0),
		snap: true,
		retry: 0,
		rt: null,
		n: 0,
		every: 1,
		txtT: 0,
		recent: [],
	};
	const pipMat = new THREE.ShaderMaterial({
		uniforms: {
			tex: { value: null },
			uSize: { value: new THREE.Vector2(1, 1) },
		},
		vertexShader:
			"varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
		fragmentShader: `uniform sampler2D tex; uniform vec2 uSize; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tex, vUv).rgb; vec2 q = (vUv - .5) * uSize / min(uSize.x, uSize.y);
      c *= 1. - .5 * smoothstep(.38, 1.0, length(q)); gl_FragColor = vec4(c, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
		depthTest: false,
		depthWrite: false,
	});
	const pipScene = new THREE.Scene(),
		pipCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
	{
		const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), pipMat);
		q.frustumCulled = false;
		pipScene.add(q);
	}

	function activity(S) {
		const shop = (st) => (st ? st.T.name.toLowerCase() : "market");
		if (S.kind === "vendor")
			return S.stall.busy
				? `serving at the ${shop(S.stall)}`
				: cycT >= DAWN_END
					? `getting the ${shop(S.stall)} ready for tonight`
					: cycT >= NIGHT_END
						? `closing up the ${shop(S.stall)}`
						: `running the ${shop(S.stall)}`;
		switch (S.state) {
			case "arrive":
				return "just rose out of the river";
			case "ride":
				return "riding the ferry in";
			case "hop":
				return "hopping onto the pier";
			case "walk":
				return S.next === "act"
					? "off to do something fun"
					: S.next === "deliver"
						? `delivering to the ${shop(S.job)}`
						: S.next === "queue"
							? `heading to the ${shop(S.stall)}`
							: S.next === "dance"
								? "off to dance at the drum tower"
								: S.next === "release"
									? "going to float a lantern"
									: S.next === "stroll"
										? "strolling through town"
										: S.next === "rest"
											? "looking for a quiet seat"
											: "wandering the market";
			case "queue":
				return S.stall && S.stall.busy === S
					? `buying at the ${shop(S.stall)}`
					: `queueing at the ${shop(S.stall)}`;
			case "dance":
				return "dancing around the drum tower";
			case "act":
				return ACT[S.act.pose][2];
			case "look":
				return "taking in the view";
			case "release":
				return "setting a lantern on the water";
			case "rest":
				return S.doze ? "dozing off" : "enjoying a quiet moment";
			case "ascend":
				return "drifting home, happy";
		}
		return S.local ? "out and about" : "out for the festival";
	}
	function wantsText(S) {
		if (S.kind === "vendor") {
			const s = S.stall;
			return `lv ${s.level} · ${s.served} served · ${s.queue.length} in line`;
		}
		const w = [...new Set(S.wants)].map((k) => WANT_NAME[k] || k);
		const bits = [];
		if (S.prop) bits.push("carrying " + PROP_NAME[S.prop]);
		if (w.length && S.state !== "ascend")
			bits.push("wants " + w.join(", "));
		if (S.bought) bits.push("♥ " + S.bought);
		return (
			bits.join(" · ") || `just enjoying the ${isDay() ? "day" : "night"}`
		);
	}
	function spotText() {
		spot.txtT = 0.25;
		const S = spot.S;
		const set = (el, v) => {
			if (el.textContent !== v) el.textContent = v;
		};
		if (!S) {
			set(spot.nm, "quiet hours");
			set(spot.sp, "");
			set(
				spot.act,
				cycT >= DAWN_END
					? "spirits arrive at dusk"
					: "waiting for the next visitor",
			);
			set(spot.x, "\u00a0");
			return;
		}
		set(spot.nm, S.nm);
		set(spot.sp, S.sp.name);
		set(spot.act, activity(S));
		set(spot.x, wantsText(S));
	}
	function segT(p, a, b) {
		// where p projects onto segment a->b (0..1) and how far it is from it
		const abx = b.x - a.x,
			aby = b.y - a.y,
			abz = b.z - a.z,
			l2 = abx * abx + aby * aby + abz * abz || 1;
		const t = clamp(
			((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2,
			0,
			1,
		);
		segT.t = t;
		return Math.hypot(
			a.x + abx * t - p.x,
			a.y + aby * t - p.y,
			a.z + abz * t - p.z,
		);
	}
	const _cp = new THREE.Vector3(),
		_tp = new THREE.Vector3(),
		_sp = new THREE.Vector3();
	function blockers(cam, tgt, skip, out) {
		out.length = 0;
		for (const C of chars) {
			if (C === skip || C.alpha < 0.2) continue;
			const p = C.root.getWorldPosition(_sp);
			p.y += 0.5 * C.root.scale.x;
			if (segT(p, cam, tgt) < 0.5 && segT.t > 0.04 && segT.t < 0.9)
				out.push(C);
		}
		return out;
	}
	const SPOT_OK = new Set([
		"walk",
		"queue",
		"dance",
		"rest",
		"release",
		"look",
		"act",
		"ride",
		"hop",
	]);
	// shopkeepers stand behind counters, under roofs and noren: search for a camera spot that actually sees their face
	const vray = new THREE.Raycaster(),
		_rd = new THREE.Vector3(),
		_fc = new THREE.Vector3(),
		_q1 = new THREE.Vector3(),
		_lat = new THREE.Vector3();
	function solidsNear(st) {
		const out = [];
		for (const s of stalls)
			if (Math.hypot(s.plot.x - st.plot.x, s.plot.z - st.plot.z) < 5.5)
				(s.g.updateMatrixWorld(true),
					s.g.children.forEach((o) => {
						if (o.isMesh && !o.userData.dyn) out.push(o);
					}));
		return out;
	}
	function clearLine(from, to, solids, lampsNear) {
		_rd.subVectors(to, from);
		const L = _rd.length();
		_rd.multiplyScalar(1 / L);
		vray.set(from, _rd);
		vray.near = 0;
		vray.far = L - 0.06;
		if (vray.intersectObjects(solids, false).length) return 0;
		for (const l of lampsNear)
			if (segT(l.p, from, to) < 0.2 * l.size && segT.t < 0.97) return 0;
		return 1;
	}
	// camera candidates around the shop front, most flattering first: [angle off the shop's facing, height above the face]
	const VCAND = [
		[0.3, 0.45],
		[-0.3, 0.45],
		[0, 0.45],
		[0.3, 0.2],
		[-0.3, 0.2],
		[0.55, 0.5],
		[-0.55, 0.5],
		[0, 0.2],
		[0.3, 0.75],
		[-0.3, 0.75],
		[0.8, 0.45],
		[-0.8, 0.45],
	];
	function vendorFrame(Q) {
		const st = Q.stall,
			sc = Q.root.scale.x,
			rg = Q.sp.rig,
			base = Q.root.getWorldPosition(_sp).clone();
		_fc.copy(base);
		_fc.y += (rg.neck + rg.hc[1]) * sc; // middle of the face
		const yaw = st.plot.face === 1 ? 0 : Math.PI,
			solids = solidsNear(st);
		const lampsNear = lamps.filter(
			(l) => !l.dead && Math.hypot(l.p.x - base.x, l.p.z - base.z) < 4.5,
		);
		let best = null;
		for (const [o, hh] of VCAND) {
			const a = yaw + o,
				d = 2.15,
				cam = V(
					_fc.x + Math.sin(a) * d,
					_fc.y + hh,
					_fc.z + Math.cos(a) * d,
				);
			_lat.set(Math.cos(a), 0, -Math.sin(a));
			let vis = 0;
			for (const [lx, ly] of [
				[0, 0],
				[0.11, 0.07],
				[-0.11, 0.07],
				[0, -0.12],
			])
				vis += clearLine(
					cam,
					_q1
						.copy(_fc)
						.addScaledVector(_lat, lx * sc)
						.setY(_fc.y + ly * sc),
					solids,
					lampsNear,
				);
			if (!best || vis > best.vis)
				best = {
					pos: cam,
					look: _fc.clone().setY(_fc.y - 0.1 * sc),
					vis,
				};
			if (vis === 4) break;
		}
		return best && best.vis >= 3 ? best : null;
	}
	const solidBoxes = [
		...map.houses.map((h) => [
			h.at,
			h.face === "x" ? [...h.size].reverse() : h.size,
		]),
		...map.landmarks.filter((l) => l.size).map((l) => [l.at, l.size]),
	].map(([p, [w, d]]) => [X(p[0]), Z(p[1]), w / 2 + 0.45, d / 2 + 0.45]);
	const walled = (a, b) => {
		let n = 0;
		for (let k = 0; k < 5; k++) {
			const x = lerp(a.x, b.x, k / 5),
				z = lerp(a.z, b.z, k / 5);
			if (
				solidBoxes.some(
					([bx, bz, w, d]) =>
						Math.abs(x - bx) < w && Math.abs(z - bz) < d,
				)
			)
				n++;
		}
		return n;
	};
	function setSpot(S, pin = false) {
		spot.S = S;
		spot.t = 0;
		spot.snap = true;
		spot.pin = pin;
		spot.aoff = 0;
		spot.searchT = 0;
		spot.vf = null;
		spot.box.classList.toggle("idle", !S);
		spotText();
	}
	function pickVendor(list) {
		for (const s of list
			.slice()
			.sort(() => Math.random() - 0.5)
			.slice(0, 3)) {
			const f = vendorFrame(s.vendor);
			if (f) {
				setSpot(s.vendor);
				spot.vf = f;
				return true;
			}
		}
		return false;
	}
	function pickSpot() {
		const built = stalls.filter((s) => s.build >= 1 && s.vendor !== spot.S),
			busy = built.filter((s) => s.queue.length >= 2);
		if (busy.length && Math.random() < 0.2 && pickVendor(busy)) return;
		const c = spirits.filter(
			(S) => S.alpha > 0.9 && SPOT_OK.has(S.state) && S !== spot.S,
		);
		if (!c.length) {
			if (
				spot.S &&
				spot.S.kind === "vendor" &&
				chars.has(spot.S) &&
				!built.length
			) {
				spot.t = 0;
				return;
			}
			if (!pickVendor(built)) setSpot(null);
			return;
		}
		const fresh = c.filter((S) => !spot.recent.includes(S.sp.key)),
			pool = fresh.length ? fresh : c;
		setSpot(pick(pool));
		spot.recent.push(spot.S.sp.key);
		if (spot.recent.length > 5) spot.recent.shift();
	}
	function followSpirit(S) {
		setSpot(S, true);
	}
	const OFFS = [0, 0.55, -0.55, 1.1, -1.1, 1.7, -1.7],
		blk = [];
	function updateSpot(dt) {
		if (!spot.on) return;
		spot.t += dt;
		const S = spot.S;
		const gone =
			!S ||
			(S.kind === "vendor"
				? !chars.has(S) || spot.t > 10
				: S.dead ||
					!spirits.includes(S) ||
					(S.state === "ascend" && S.t > 2.4));
		if (!S) {
			if ((spot.retry -= dt) > 0) return;
			spot.retry = 0.7;
			pickSpot();
		} else if (gone || (!spot.pin && spot.t > 14 && S.state !== "queue"))
			pickSpot();
		if (!spot.S) return;
		const Q = spot.S;
		if (Q.kind === "vendor") {
			if (!spot.vf && !(spot.vf = vendorFrame(Q))) {
				pickSpot();
				return;
			}
			const k = spot.snap ? 1 : 1 - Math.exp(-dt * 2.2),
				sw = Math.sin(spot.t * 0.35) * 0.12;
			spot.snap = false;
			spot.pos.lerp(
				tmpV
					.copy(spot.vf.pos)
					.add(_q1.set(sw, Math.sin(spot.t * 0.23) * 0.04, 0)),
				k,
			);
			spot.look.lerp(spot.vf.look, k);
			spot.cam.position.copy(spot.pos);
			spot.cam.lookAt(spot.look);
			if ((spot.txtT -= dt) < 0) spotText();
			return;
		}
		const p = Q.root.position,
			st = Q.state,
			sc = Q.root.scale.x,
			yaw = Q.root.rotation.y;
		let a = yaw + 0.6,
			d = 2.6,
			h = 1.4;
		if (st === "dance") {
			a = Math.atan2(p.x - PC.x, p.z - PC.z) + 0.3;
			d = 2.9;
			h = 1.5;
		} else if (st === "queue") {
			a = yaw + 1.3;
			h = 1.65;
			d = 2.5;
		} else if (st === "rest" || st === "ride") {
			a = yaw + 0.45;
			h = 1.15;
		}
		// every so often, pick the camera angle with the clearest line of sight to the spirit
		if ((spot.searchT -= dt) <= 0) {
			spot.searchT = 0.45;
			_tp.set(p.x, p.y + 0.5 * sc, p.z);
			let best = spot.aoff,
				bs = 1e9;
			for (const o of OFFS) {
				_cp.set(
					p.x + Math.sin(a + o) * d,
					p.y + h,
					p.z + Math.cos(a + o) * d,
				);
				const sc2 =
					blockers(_cp, _tp, Q, blk).length +
					walled(_cp, _tp) * 4 +
					Math.abs(o) * 0.3 -
					(o === spot.aoff ? 0.45 : 0);
				if (sc2 < bs) {
					bs = sc2;
					best = o;
				}
			}
			spot.aoff = best;
		}
		spot.ao = spot.snap
			? spot.aoff
			: lerpAngle(spot.ao || 0, spot.aoff, Math.min(1, dt * 2.5));
		a += spot.ao;
		const k1 = spot.snap ? 1 : 1 - Math.exp(-dt * 2.2),
			k2 = spot.snap ? 1 : 1 - Math.exp(-dt * 6);
		spot.snap = false;
		spot.pos.lerp(
			tmpV.set(p.x + Math.sin(a) * d, p.y + h, p.z + Math.cos(a) * d),
			k1,
		);
		spot.look.lerp(tmpV.set(p.x, p.y + 0.5 * sc, p.z), k2);
		spot.cam.position.copy(spot.pos);
		spot.cam.lookAt(spot.look);
		if ((spot.txtT -= dt) < 0) spotText();
	}
	function renderSpot() {
		if (!spot.on || !spot.S) return;
		const r = spot.v.getBoundingClientRect();
		if (r.width < 20 || r.bottom < 0 || r.top > H) return;
		const pr = renderer.getPixelRatio(),
			w = Math.round(r.width * pr),
			h = Math.round(r.height * pr);
		if (!spot.rt || spot.rt.width !== w || spot.rt.height !== h) {
			if (spot.rt) spot.rt.dispose();
			spot.rt = new THREE.WebGLRenderTarget(w, h, {
				type: THREE.HalfFloatType,
				samples: 4,
			});
			pipMat.uniforms.tex.value = spot.rt.texture;
			spot.n = 0;
		}
		if (spot.n++ % spot.every === 0) {
			spot.cam.aspect = r.width / r.height;
			spot.cam.updateProjectionMatrix();
			const s0 = glowMats[0].uniforms.uScale.value,
				k =
					((h / 2) * GLOW_K) /
					Math.tan((spot.cam.fov * Math.PI) / 360);
			glowMats.forEach((m) => {
				m.uniforms.uScale.value = k;
			});
			const occ = blockers(spot.cam.position, spot.look, spot.S, blk);
			occ.forEach((C) => fadeChar(C, 0.25));
			const fv = falling.visible;
			falling.visible = false;
			renderer.setRenderTarget(spot.rt);
			renderer.render(scene, spot.cam);
			renderer.setRenderTarget(null);
			falling.visible = fv;
			occ.forEach((C) => fadeChar(C, C.alpha));
			glowMats.forEach((m) => {
				m.uniforms.uScale.value = s0;
			});
		}
		pipMat.uniforms.uSize.value.set(r.width, r.height);
		// map the card's box into the canvas's own units (the canvas can be CSS-stretched for a moment while a resize settles)
		const cr = renderer.domElement.getBoundingClientRect(),
			kx = W / cr.width,
			ky = H / cr.height;
		const x = (r.left - cr.left) * kx,
			y = (cr.bottom - r.bottom) * ky,
			vw = r.width * kx,
			vh = r.height * ky;
		renderer.setViewport(x, y, vw, vh);
		renderer.setScissor(x, y, vw, vh);
		renderer.setScissorTest(true);
		renderer.render(pipScene, pipCam);
		renderer.setScissorTest(false);
		renderer.setViewport(0, 0, W, H);
	}
	function spiritAt(x, y) {
		let best = null,
			bd = 34;
		for (const S of spirits) {
			if (S.alpha < 0.5) continue;
			const p = toScreen(
					V(
						S.root.position.x,
						S.root.position.y + S.sp.top * 0.45 * S.root.scale.x,
						S.root.position.z,
					),
				),
				d = Math.hypot(p.x - x, p.y - y);
			if (d < bd) {
				bd = d;
				best = S;
			}
		}
		return best;
	}

	// ---------- ?lineup: a character sheet on a little stage out on the water ----------
	const lineup = [],
		LZ0 = 44;
	function setupLineup() {
		czRoot.classList.add("cz-lineup");
		const g = new THREE.Group();
		g.position.set(0, 0, LZ0);
		scene.add(g);
		add(g, cylG(6.6, 6.9, 0.6, 40), M.woodD, 0, -0.3, 0.4);
		add(g, cylG(6.75, 6.75, 0.08, 40), M.woodD, 0, -0.02, 0.4);
		add(g, boxG(10.6, 0.5, 2.4), M.woodD, 0, 0.25, -1.6);
		add(g, boxG(10.8, 0.06, 2.5), M.woodD, 0, 0.52, -1.6);
		for (const x of [-5.4, -1.8, 1.8, 5.4]) {
			add(g, cylG(0.06, 0.07, 2.6, 6), M.woodD, x, 1.3, -2.75);
			addLamp(
				V(x, 2.35, LZ0 - 2.75),
				LANTERN_COLS[Math.abs(x) > 3 ? 1 : 0],
				1.25,
				0,
			);
		}
		for (let i = 0; i < 11; i++)
			addLamp(
				V(
					-5.4 + i * 1.08,
					2.55 - Math.sin((i / 10) * Math.PI) * 0.35,
					LZ0 - 2.75,
				),
				undefined,
				0.8,
				0,
			);
		const key = new THREE.PointLight(0xffd6a0, 13, 20, 1.2);
		key.position.set(-2.5, 5.5, LZ0 + 5.5);
		scene.add(key);
		const fill = new THREE.PointLight(0x9fb8ff, 8, 16, 1.3);
		fill.position.set(4, 2.5, LZ0 + 3);
		scene.add(fill);
		SP_LIST.forEach((sp, i) => {
			const C = makeChar(sp, { kind: "show", pal: 0, acc: [] }),
				front = i < 5;
			C.idx = i;
			C.showT = 0;
			C.root.position.set(
				front ? -3.6 + i * 1.8 : -2.7 + (i - 5) * 1.8,
				front ? 0 : 0.55,
				LZ0 + (front ? 1.2 : -1.55),
			);
			scene.add(C.root);
			const el = document.createElement("div");
			el.className = "cz-lbl";
			el.innerHTML = `<b>${sp.name}</b><i>${sp.pal.length} colours</i>`;
			czRoot.append(el);
			lineup.push({ C, el });
		});
		bake(g);
	}
	function updateLineup(dt) {
		for (const it of lineup) {
			const C = it.C,
				u = C.showT + C.idx * 0.7,
				n = Math.floor(u / 10.4);
			C.showT += dt;
			C.root.rotation.y = Math.sin(T * 0.45 + C.idx * 0.8) * 0.55;
			if (n !== C.cnt) {
				if (C.cnt !== undefined) {
					setPal(C, C.pal + 1);
					burst(
						V(
							C.root.position.x,
							C.root.position.y + 0.5,
							C.root.position.z,
						),
						C.sp.pal[C.pal % C.sp.pal.length][0],
						7,
						0.45,
					);
				}
				C.cnt = n;
			}
			const p = toScreen(
				V(
					C.root.position.x,
					C.root.position.y - 0.1,
					C.root.position.z,
				),
			);
			it.el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) translate(-50%,0)`;
		}
	}

	// ---------- camera: a wide view of the whole city, then slow visits to each district ----------
	const CAMQ = (() => {
		const q = (new URLSearchParams(location.search).get("cam") || "")
			.split(",")
			.map(Number);
		return q.length === 6 && q.every((n) => !isNaN(n)) ? q : null;
	})();
	const AZ = Math.PI / 4,
		EL = 0.555,
		TAN = Math.tan((FOV * Math.PI) / 360);
	let W = innerWidth,
		H = innerHeight,
		dist = 90,
		mx = 0,
		my = 0,
		tmx = 0,
		tmy = 0;
	const look = new THREE.Vector3();
	// view: centre of the picture on the ground, and how many units fit in its height
	const view = {
		x: 0,
		z: 0,
		v: 33,
		tx: 0,
		tz: 0,
		tv: 33,
		stop: -1,
		t: 0,
		hold: 0,
		focus: null,
	};
	const isMob = () => W < 700;
	const wideView = () =>
		isMob()
			? { x: PLAZA.x + 1, z: PLAZA.z + 1, v: clamp(25 / (W / H), 34, 60) }
			: { x: 0.6, z: 0.6, v: Math.max(36, 53 / (W / H)) };
	const closeV = () => (isMob() ? 30 : 19);
	const stops = map.districts.map((d) => ({ ...d, p: at(d.focus) }));
	function goTo(x, z, v) {
		view.tx = clamp(x, MX0 + 3, MX1 - 3);
		view.tz = clamp(z, MZ0 + 3, MZ1 - 3);
		view.tv = clamp(v, 10, wideView().v * 1.15);
	}
	function goWide() {
		const w = wideView();
		goTo(w.x, w.z, w.v);
	}
	const visit = (d) => goTo(d.p.x + 1, d.p.z - 0.5, closeV());
	// a person took over: hold the camera for a while before the tour goes on
	const takeOver = (s = 25) => {
		view.hold = s;
	};
	function tour(dt) {
		if (view.focus) return;
		if (view.hold > 0) {
			view.hold -= dt;
			if (view.hold <= 0) {
				view.stop = -1;
				view.t = 0;
				goWide();
			}
			return;
		}
		view.t += dt;
		if (view.t < (view.stop % 2 ? 18 : 13)) return;
		// wide, district, wide, district…
		view.t = 0;
		view.stop = (view.stop + 1) % (stops.length * 2);
		view.stop % 2 ? goWide() : visit(stops[view.stop / 2]);
	}
	function resize() {
		W = innerWidth;
		H = innerHeight;
		const a = W / H;
		renderer.setSize(W, H, false);
		composer.setSize(W, H);
		camera.aspect = a;
		if (LINEUP || CAMQ) {
			camera.fov = 28;
			dist = Math.max(10.5, 8.8 / (0.4986 * a));
			camera.clearViewOffset();
		} else if (isMob()) camera.setViewOffset(W, H, 0, -H * 0.06, W, H);
		else camera.setViewOffset(W, H, -W * 0.045, -H * 0.02, W, H);
		spot.on = !LINEUP && W >= 820;
		camera.updateProjectionMatrix();
		glowMats.forEach((m) => {
			m.uniforms.uScale.value =
				((renderer.domElement.height / 2) * GLOW_K) /
				Math.tan((camera.fov * Math.PI) / 360);
		});
		if (!view.hold && view.stop % 2) goWide();
	}
	function updateCamera(dt) {
		const k = Math.min(1, dt * 2.5);
		mx = lerp(mx, tmx, k);
		my = lerp(my, tmy, k);
		if (CAMQ) {
			camera.position.set(CAMQ[0], CAMQ[1], CAMQ[2]);
			camera.lookAt(CAMQ[3], CAMQ[4], CAMQ[5]);
			return;
		}
		if (LINEUP) {
			look.set(mx * 0.4, 0.62, LZ0 - 0.1);
			camera.position.set(
				look.x + mx * 1.2,
				look.y + dist * 0.26 - my * 0.5,
				look.z + dist,
			);
			camera.lookAt(look);
			return;
		}
		const e =
			1 - Math.exp(-dt * (view.hold > 0 || view.focus ? 3.5 : 0.75));
		view.x = lerp(view.x, view.tx, e);
		view.z = lerp(view.z, view.tz, e);
		view.v = lerp(view.v, view.tv, e);
		dist = view.v / (2 * TAN);
		const az = AZ + (RM ? 0 : Math.sin(T * 0.05) * 0.025 + mx * 0.02),
			el = EL - (RM ? 0 : my * 0.012);
		look.set(view.x, 0.8, view.z);
		camera.position.set(
			look.x + dist * Math.cos(el) * Math.sin(az),
			look.y + dist * Math.sin(el),
			look.z + dist * Math.cos(el) * Math.cos(az),
		);
		camera.lookAt(look);
		scene.fog.near = dist + 4;
		scene.fog.far = dist + 78;
	}
	{
		const w = wideView();
		goWide();
		Object.assign(view, { x: w.x, z: w.z, v: w.v * 1.12 });
	}

	// ---------- district links: HTML labels pinned to the city (rendered by CityHero.svelte) ----------
	const halo = new THREE.Mesh(
		new THREE.RingGeometry(0.975, 1, 96),
		new THREE.MeshBasicMaterial({
			color: 0xffc46a,
			transparent: true,
			opacity: 0,
			depthWrite: false,
			blending: THREE.AdditiveBlending,
		}),
	);
	halo.rotation.x = -Math.PI / 2;
	halo.frustumCulled = false;
	scene.add(halo);
	const on = (el, type, fn) => {
		if (!el) return;
		el.addEventListener(type, fn);
		czCleanup.push(() => el.removeEventListener(type, fn));
	};
	const labels = stops.map((d) => {
		const el = czRoot.querySelector(`[data-district="${d.id}"]`),
			L = {
				d,
				el,
				on: false,
				p: V(
					d.p.x,
					d.labelHeight + (d.id === "shrine_hill" ? 1 : 0),
					d.p.z,
				),
			};
		const light = (v) => {
			L.on = v;
			if (RM) render();
		};
		on(el, "pointerenter", () => {
			light(true);
			view.focus = L; // hold still while someone aims at a label
		});
		on(el, "pointerleave", () => {
			light(false);
			view.focus = null;
		});
		on(el, "focus", () => {
			light(true);
			if (!el.matches(":focus-visible")) return;
			takeOver();
			visit(d);
			if (RM) settle();
		});
		on(el, "blur", () => light(false));
		// a district without its own page (a /#hash link) flies the camera there instead
		on(el, "click", (e) => {
			if (!el.hash) return;
			e.preventDefault();
			takeOver(40);
			visit(d);
			if (RM) settle();
		});
		return L;
	});
	const settle = () => {
		Object.assign(view, { x: view.tx, z: view.tz, v: view.tv });
		render();
	};
	const copyEl = czRoot.querySelector(".cz-copy");
	let haloD = null,
		copyBox = null,
		cards = [];
	function updateLabels(dt) {
		if (LINEUP) return;
		camera.updateMatrixWorld(); // toScreen() needs this frame's camera, not the last rendered one
		if (!copyBox || T % 1 < dt) {
			// the title's own box, so labels never sit on top of the text
			const h = copyEl.querySelector("h1"),
				l = copyEl.lastElementChild,
				top = hero.getBoundingClientRect().top;
			copyBox = h
				? {
						r: Math.max(
							h.getBoundingClientRect().left +
								330 *
									(h.getBoundingClientRect().width /
										(h.offsetWidth || 1)),
							0,
						),
						b: l.getBoundingClientRect().bottom - top,
					}
				: { r: 0, b: 0 };
			cards = [...czRoot.querySelectorAll(".cz-hud,.cz-spot,.cz-zoom")]
				.map((c) => c.getBoundingClientRect())
				.filter((c) => c.width)
				.map((c) => [
					c.left - 40,
					c.right + 40,
					c.top - top - 6,
					c.bottom - top + 34,
				]);
		}
		let lit = null;
		for (const L of labels) {
			if (L.on) lit = L.d;
			if (!L.el) continue;
			const p = toScreen(L.p),
				hide =
					p.x < 46 ||
					p.x > W - 46 ||
					p.y < 78 ||
					p.y > H - 40 ||
					cards.some(
						([l, r, t, b]) =>
							p.x > l && p.x < r && p.y > t && p.y < b,
					) ||
					(p.y < copyBox.b + 18 && (isMob() || p.x < copyBox.r + 50));
			L.el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) translate(-50%,-100%)`;
			L.el.classList.toggle(
				"off",
				hide && !L.el.matches(":focus-visible"),
			);
		}
		if (lit) haloD = lit;
		halo.material.opacity = lerp(
			halo.material.opacity,
			lit ? 0.5 : 0,
			RM ? 1 : Math.min(1, dt * 7),
		);
		halo.visible = halo.material.opacity > 0.01;
		if (haloD) {
			halo.position.set(
				haloD.p.x,
				(haloD.id === "shrine_hill" ? map.hill.height : 0) + 0.12,
				haloD.p.z,
			);
			halo.scale.setScalar(haloD.radius * (1 + 0.02 * Math.sin(T * 3)));
		}
	}

	// ---------- pan and zoom ----------
	const zoom = (k) => {
		takeOver();
		goTo(view.tx, view.tz, view.tv * k);
		if (RM) settle();
	};
	on($("zoomIn"), "click", () => zoom(0.72));
	on($("zoomOut"), "click", () => zoom(1 / 0.72));
	on($("zoomReset"), "click", () => {
		view.hold = 0;
		view.stop = -1;
		view.t = 0;
		goWide();
		if (RM) settle();
	});
	on(seasonBtn, "click", () => {
		setSeason(season.i + 1, RM);
		if (RM) render();
	});
	let drag = null,
		dragged = false;
	on(hero, "pointerdown", (e) => {
		dragged = false;
		// mouse only: a finger on the picture keeps scrolling the page
		if (
			e.pointerType !== "mouse" ||
			e.button ||
			e.target.closest("a,button")
		)
			return;
		drag = { x: e.clientX, y: e.clientY, tx: view.tx, tz: view.tz };
	});
	on(window, "pointermove", (e) => {
		if (!drag) return;
		const dx = e.clientX - drag.x,
			dy = e.clientY - drag.y;
		if (!dragged && Math.hypot(dx, dy) < 6) return;
		dragged = true;
		takeOver();
		hero.style.cursor = "grabbing";
		const u = view.v / H,
			r = -dx * u,
			f = (-dy * u) / Math.sin(EL); // along the screen's right and down axes on the ground
		goTo(
			drag.tx + r * Math.cos(AZ) + f * Math.sin(AZ),
			drag.tz - r * Math.sin(AZ) + f * Math.cos(AZ),
			view.tv,
		);
		if (RM) settle();
	});
	on(window, "pointerup", () => {
		drag = null;
		hero.style.cursor = "";
	});

	const ray = new THREE.Raycaster(),
		ndc = new THREE.Vector2(),
		tip = $("tip"),
		ground = new THREE.Plane(V(0, 1, 0), 0),
		hitP = new THREE.Vector3();
	function aim(e) {
		ndc.set((e.clientX / W) * 2 - 1, -(e.clientY / H) * 2 + 1);
		camera.updateMatrixWorld();
		ray.setFromCamera(ndc, camera);
	}
	hero.addEventListener("pointermove", (e) => {
		if (drag) return;
		tmx = (e.clientX / W) * 2 - 1;
		tmy = (e.clientY / H) * 2 - 1;
		aim(e);
		const h = ray.intersectObjects(
			stalls.map((s) => s.hit),
			false,
		)[0];
		hoverStall = h ? h.object.userData.stall : null;
		const hs = hoverStall ? null : spiritAt(e.clientX, e.clientY);
		if (hoverStall || hs) {
			if (hoverStall) {
				const s = hoverStall;
				tip.innerHTML = `<b>${s.T.name}</b> <span>lv ${s.level} · ${s.served} served · ◎ ${s.pending}</span>`;
			} else
				tip.innerHTML = `<b>${hs.nm}</b> <span>${hs.sp.name} · ${activity(hs)}${spot.on ? " · click to follow" : ""}</span>`;
			tip.style.opacity = 1;
			tip.style.transform = `translate(${e.clientX + 14}px,${e.clientY - 34}px)`;
			hero.style.cursor = "pointer";
		} else {
			tip.style.opacity = 0;
			hero.style.cursor = "";
		}
	});
	hero.addEventListener("pointerleave", () => {
		tmx = tmy = 0;
		hoverStall = null;
		tip.style.opacity = 0;
	});
	hero.addEventListener("click", (e) => {
		if (dragged || e.target.closest("a,button")) return;
		aim(e);
		const h = ray.intersectObjects(
			stalls.map((s) => s.hit),
			false,
		)[0];
		if (h) {
			const s = h.object.userData.stall;
			if (!collect(s, "you")) s.pulse = 1;
			return;
		}
		const hs = spiritAt(e.clientX, e.clientY);
		if (hs) {
			hs.happyT = 1.5;
			showBubble(hs, "heart", 1.6);
			if (spot.on) {
				followSpirit(hs);
				log(`following <s>${hs.nm}</s> the ${hs.sp.name}`, true);
			}
			return;
		}
		if (ray.ray.intersectPlane(ground, hitP)) {
			const wet = inWater(hitP.x, hitP.z);
			if (wet) {
				spawnRiverLantern(hitP.x, hitP.z);
				log("you floated a <em>lantern</em> on the water", true);
			} else {
				wishLantern(
					V(hitP.x, inMap(hitP.x, hitP.z) ? 0.4 : -0.35, hitP.z),
				);
				log("you released a <em>wish lantern</em>", true);
			}
		}
		if (RM) render();
	});

	let hudT = 0;
	function updateHud(dt) {
		shownCoins = lerp(shownCoins, coins, Math.min(1, dt * 5));
		if ((hudT -= dt) > 0) return;
		hudT = 0.1;
		hudEl.coins.textContent = Math.round(shownCoins);
		hudEl.spirits.textContent = spirits.filter(
			(S) => S.state !== "ascend",
		).length;
		hudEl.happy.textContent =
			Math.round((100 * (served + 1)) / (served + unhappy + 1)) + "%";
		hudEl.clock.textContent = clockStr(cycT);
		hudEl.night.textContent = nightNo;
		hudEl.bar.style.width = ((cycT / CYCLE) * 100).toFixed(1) + "%";
		const ph =
			cycT < NIGHT_END
				? ["festival open", ""]
				: cycT < DAWN_END
					? ["dawn · closing", "dawn"]
					: ["market closed", "day"];
		if (hudEl.phase.textContent !== ph[0]) {
			hudEl.phase.textContent = ph[0];
			hudEl.phase.className = "cz-ph " + ph[1];
		}
	}

	function step(dt) {
		T += dt;
		const prev = cycT;
		if (!LINEUP) cycT += dt;
		if (prev < NIGHT_END && cycT >= NIGHT_END) onDawn();
		if (prev < DAWN_END && cycT >= DAWN_END) onDay();
		if (cycT >= CYCLE) {
			cycT -= CYCLE;
			onNight();
		}
		NF = nightFactor(cycT);
		spawnTick(dt);
		updateBoat(dt);
		updateDrum(dt);
		for (const s of stalls) updateStall(s, dt);
		for (let i = spirits.length - 1; i >= 0; i--) {
			const S = spirits[i];
			updateSpirit(S, dt);
			if (S.dead) {
				disposeSpirit(S);
				spirits.splice(i, 1);
			}
		}
		updateRiverLanterns(dt);
		updateParade(dt);
		updateBalls(dt);
		updateKites(dt);
		updateFx(dt);
		updateFireworks(dt);
		updateWorld(dt);
		updateSky(dt);
		drawSpiritFx();
		if (LINEUP) updateLineup(dt);
		drawChars(dt);
		updateSpot(dt);
	}
	function render() {
		updateCamera(1 / 60);
		updateLabels(1 / 60);
		useBloom ? composer.render() : renderer.render(scene, camera);
		renderSpot();
	}

	let raf = 0,
		last = 0,
		visible = true,
		perfN = 0,
		perfSum = 0;
	function frame(now) {
		raf = requestAnimationFrame(frame);
		const dt = clamp((now - last) / 1000, 0, 0.05);
		last = now;
		step(dt);
		builderTick(dt);
		tour(dt);
		updateCamera(dt);
		updateLabels(dt);
		updateHud(dt);
		useBloom ? composer.render() : renderer.render(scene, camera);
		renderSpot();
		perfSum += dt;
		if (++perfN === 120) {
			const avg = perfSum / perfN;
			perfN = 0;
			perfSum = 0;
			if (avg > 1 / 32) {
				if (PR > 1) {
					PR = 1;
					renderer.setPixelRatio(1);
					composer.setPixelRatio(1);
					resize();
					spot.every = 2;
				} else if (useBloom) {
					useBloom = false;
					spot.every = 3;
				}
			}
		}
	}
	function start() {
		if (!raf && !RM && visible && !document.hidden) {
			last = performance.now();
			raf = requestAnimationFrame(frame);
		}
	}
	function stop() {
		cancelAnimationFrame(raf);
		raf = 0;
	}
	const czIO = new IntersectionObserver(([en]) => {
		visible = en.isIntersecting;
		visible ? start() : stop();
	});
	czIO.observe(hero);
	czCleanup.push(() => czIO.disconnect());
	const czVis = () => (document.hidden ? stop() : start());
	document.addEventListener("visibilitychange", czVis);
	czCleanup.push(() =>
		document.removeEventListener("visibilitychange", czVis),
	);
	let rt;
	const czResize = () => {
		clearTimeout(rt);
		rt = czLater(() => {
			resize();
			if (RM) render();
		}, 120);
	};
	addEventListener("resize", czResize);
	czCleanup.push(() => removeEventListener("resize", czResize));

	// ---------- boot ----------
	// start in the season Japan is in right now (or ?season=winter), then move on every few days
	{
		const q = new URLSearchParams(location.search).get("season"),
			i = SEASONS.findIndex((s) => s.name === q),
			mo = new Date().getMonth();
		setSeason(
			i >= 0 ? i : mo < 2 || mo > 10 ? 3 : Math.floor((mo - 2) / 3),
			true,
		);
	}
	if (LINEUP) setupLineup();
	resize();
	seed(false);
	coins = shownCoins = 90;
	NF = 1;
	for (let i = 0, n = innerWidth < 700 ? 18 : 46; i < n; i++) {
		const S = spawnSpirit("gate"),
			last = S.path[S.path.length - 1];
		S.root.position.copy(strollSpot());
		S.alpha = 1;
		if (last) S.path = planPath(S.root.position, last, S.lat);
	}
	for (let i = 0; i < 9; i++) {
		const S = spawnSpirit("gate");
		leaveTasks(S);
		S.state = "dance";
		S.ang = (i / 9) * Math.PI * 2;
		S.t = rand(4, 16);
		S.alpha = 1;
		S.path = [];
		dancers.push(S);
	}
	for (let i = 0; i < 16; i++) {
		const p = flow.at(rand(0, flow.len - 3));
		spawnRiverLantern(p.x + rand(-0.9, 0.9), p.z + rand(-0.9, 0.9));
	}
	for (let i = 0; i < 7; i++) {
		const a = rand(0.5, 5.6);
		spawnRiverLantern(
			POND.x + Math.cos(a) * 3.6,
			POND.z + Math.sin(a) * 3.6,
		);
	}
	log("night 1 · lanterns lit, festival open", true);
	const FFW = +new URLSearchParams(location.search).get("ff") || 0;
	skipping = true;
	for (let i = 0; i < FFW * 30; i++) {
		step(1 / 30);
		builderTick(1 / 30);
	}
	skipping = false;
	if (RM) {
		for (let i = 0; i < 600; i++) step(1 / 30);
		settle();
		updateHud(1);
	} else start();
	$("msg").remove();

	let czDead = false;
	return {
		destroy() {
			if (czDead) return;
			czDead = true;
			stop();
			czCleanup.forEach((f) => f());
			czTimers.forEach(clearTimeout);
			czTimers.clear();
			scene.traverse((o) => {
				if (o.geometry) o.geometry.dispose();
				for (const m of [].concat(o.material || [])) {
					for (const k in m)
						if (m[k] && m[k].isTexture) m[k].dispose();
					m.dispose();
				}
			});
			if (spot.rt) spot.rt.dispose();
			composer.passes.forEach((p) => p.dispose && p.dispose());
			composer.dispose();
			renderer.dispose();
			renderer.forceContextLoss();
			renderer.domElement.remove();
		},
	};
}
