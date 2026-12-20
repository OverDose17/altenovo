<script lang="ts">
	import { onMount, type Snippet } from "svelte";
	import "./city.css";
	import map from "./map.json";

	// Full-screen hero with the Altenovo Festival City playing behind it.
	// The hero copy (title, tagline…) is passed in as children.
	let { children }: { children?: Snippet } = $props();

	let root: HTMLDivElement | undefined = $state();

	// district labels link to page sections; scroll there smoothly, like the top bar does
	function goToSection(event: MouseEvent) {
		const { hash } = event.currentTarget as HTMLAnchorElement;
		const target = hash && document.getElementById(hash.slice(1));
		if (!target) return;
		event.preventDefault();
		target.scrollIntoView({ behavior: "smooth", block: "start" });
	}

	onMount(() => {
		let scene: { destroy(): void } | undefined;
		let cancelled = false;

		// three.js and the sim load as a separate chunk, after the page has rendered
		import("./engine.js")
			.then(({ createCityScene }) => {
				if (!cancelled && root) scene = createCityScene(root);
			})
			.catch((err) =>
				console.warn("city background: 3D scene unavailable", err),
			);

		// switching to the CLI view unmounts this component: stop the loop and free the GPU
		return () => {
			cancelled = true;
			scene?.destroy();
		};
	});
</script>

<div class="cz-root" bind:this={root}>
	<div
		class="cz-sim"
		id="cz-sim"
		role="img"
		aria-label="A live 3D festival city plays itself in the background: glowing spirits shop along lantern-lit streets, cross red bridges, dance around a drum stage and float lanterns down the canal, below a castle and a pagoda on a hill."
	></div>

	<header class="cz-hero" id="cz-hero">
		<div class="cz-copy">
			{@render children?.()}
		</div>

		<nav class="cz-districts" aria-label="City districts">
			{#each map.districts as d (d.id)}
				<a
					class="cz-district off"
					href={d.route}
					data-district={d.id}
					onclick={goToSection}>{d.label}</a
				>
			{/each}
		</nav>

		<div class="cz-zoom" role="group" aria-label="City view">
			<button type="button" id="cz-zoomIn" aria-label="Zoom in">+</button>
			<button type="button" id="cz-zoomOut" aria-label="Zoom out"
				>−</button
			>
			<button
				type="button"
				id="cz-zoomReset"
				aria-label="Show the whole city">⌂</button
			>
			<button type="button" id="cz-seasonNext" aria-label="Next season"
				>❀</button
			>
		</div>

		<div class="cz-hud" aria-hidden="true">
			<div class="cz-row">
				<span class="cz-demo">AUTOPLAY</span>
				<span
					><i id="cz-season"></i> · <b id="cz-clock">18:00</b> · night
					<b id="cz-night">1</b></span
				>
			</div>
			<div class="cz-bar"><i id="cz-bar"></i></div>
			<div class="cz-row">
				<span class="cz-stats">
					<span
						><i class="cz-coin" id="cz-coinIcon"></i><b
							id="cz-coins">0</b
						></span
					>
					<span>✦ <b id="cz-spirits">0</b></span>
					<span>♥ <b id="cz-happy">100%</b></span>
				</span>
				<span class="cz-ph" id="cz-phase">market open</span>
			</div>
			<ul class="cz-log" id="cz-log"></ul>
		</div>

		<div class="cz-spot idle" aria-hidden="true">
			<div class="cz-spot-h">
				<span class="cz-demo">SPOTLIGHT</span><span>click a spirit</span
				>
			</div>
			<div class="cz-spot-v" id="cz-spotV"></div>
			<div class="cz-spot-f">
				<div><b id="cz-spotName">…</b><span id="cz-spotSp"></span></div>
				<div id="cz-spotDo">waiting for the first visitor</div>
				<div id="cz-spotX">&nbsp;</div>
			</div>
		</div>

		<div class="cz-guide" aria-hidden="true">
			<b>SPIRIT GUIDE</b>nine visitors of the festival town · each one
			idles, walks, dances and waves, then tries on a new colour
		</div>

		<p class="cz-msg" id="cz-msg">lighting the festival…</p>
	</header>

	<div id="cz-cursor" aria-hidden="true">
		<svg width="22" height="24" viewBox="0 0 22 24">
			<path
				d="M3 2 L3 18 L7.2 14.2 L10.2 21 L13 19.7 L10 13.2 L15.6 13 Z"
				fill="#8ec07c"
				stroke="#1d2021"
				stroke-width="1.5"
				stroke-linejoin="round"
			/>
		</svg>
		<span>AUTO</span>
	</div>
	<div id="cz-tip" aria-hidden="true"></div>
</div>
