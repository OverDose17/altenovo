<script lang="ts">
	import { onMount, type Snippet } from "svelte";
	import "./cozy.css";

	// Full-screen hero with the cozy_background(4) festival town playing behind it.
	// The hero copy (title, tagline…) is passed in as children.
	let { children }: { children?: Snippet } = $props();

	let root: HTMLDivElement | undefined = $state();

	onMount(() => {
		let scene: { destroy(): void } | undefined;
		let cancelled = false;

		// three.js and the sim load as a separate chunk, after the page has rendered
		import("./engine.js")
			.then(({ createCozyScene }) => {
				if (!cancelled && root) scene = createCozyScene(root);
			})
			.catch((err) =>
				console.warn("cozy background: 3D scene unavailable", err),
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
		aria-label="A live 3D festival town plays itself in the background: glowing spirits shop at lantern-lit stalls, cross a red bridge, dance around a drum tower and float lanterns down the river while fireworks burst."
	></div>

	<header class="cz-hero" id="cz-hero">
		<div class="cz-copy">
			{@render children?.()}
		</div>

		<div class="cz-hud" aria-hidden="true">
			<div class="cz-row">
				<span class="cz-demo">AUTOPLAY</span>
				<span
					><b id="cz-clock">18:00</b> · night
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
