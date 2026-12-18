<script lang="ts">
	import Input from "./components/Input.svelte";

	import Ps1 from "./components/Ps1.svelte";
	import History from "./components/History.svelte";
	import altenovo from "./assets/altenovo.png";
	import { Navbar, NavbarToggler } from "@sveltestrap/sveltestrap";
	import MatrixRain from "./components/MatrixRain.svelte";
	import GuiView from "./components/GuiView.svelte";
	import { matrixActive } from "./stores/matrix";

	let isOpen = false;
	let uiStyleActive = true;

	const toggle = () => {
		isOpen = !isOpen;
	};

	$: if (uiStyleActive) isOpen = false;

	// always land on the hero (the game), not on a section from a #hash or a restored scroll position
	if ("scrollRestoration" in history) history.scrollRestoration = "manual";
	if (location.hash) history.replaceState(null, "", location.pathname + location.search);
	window.scrollTo(0, 0);

	// section links scroll smoothly without putting #section in the URL
	function goToSection(event: MouseEvent) {
		const id = (event.currentTarget as HTMLAnchorElement).hash.slice(1);
		const target = document.getElementById(id);
		if (!target) return;
		event.preventDefault();
		target.scrollIntoView({ behavior: "smooth", block: "start" });
	}
</script>

<svelte:head>
	<title>ALTENOVO</title>
</svelte:head>

{#if $matrixActive && !uiStyleActive}
	<MatrixRain />
{/if}

<div class:sidebar-open={isOpen} class="app">
	<!-- Navigation -->
	<aside class="sidebar">
		<div class="sidebar-header">
			<a href="/">
				<img src={altenovo} alt="ALTENOVO" class="sidebar-logo" />
			</a>
		</div>

		<nav>
			<a href="/">home</a>
			<a href="/">projects</a>
			<a href="/">services</a>
			<a href="/">about</a>
		</nav>
	</aside>

	<!-- Main -->
	<main class="main-content">
		<!-- sidebar-->

		<div class="view-switch view-switch-panel">
			{#if uiStyleActive}
				<nav class="gui-nav" aria-label="Sections">
					<a href="#home" on:click={goToSection}>Home</a>
					<a href="#projects" on:click={goToSection}>Projects</a>
					<a href="#services" on:click={goToSection}>Services</a>
					<a href="#about" on:click={goToSection}>About</a>
				</nav>
			{/if}
			<span class="view-switch-label" class:active={!uiStyleActive}
				>CLI</span
			>
			<label class="switch">
				<input
					type="checkbox"
					bind:checked={uiStyleActive}
					aria-label="Toggle between CLI and UI style"
				/>
				<span class="slider round"></span>
			</label>
			<span class="view-switch-label" class:active={uiStyleActive}
				>UI</span
			>
		</div>

		{#if uiStyleActive}
			<GuiView />
		{:else}
			<Navbar color="dark" dark class="terminal-navbar">
				<NavbarToggler
					aria-label="Toggle navigation"
					onclick={toggle}
				/>
			</Navbar>

			<!-- terminal -->
			<section class="terminal">
				<History />

				<Ps1 />

				<Input />
			</section>
		{/if}
	</main>
</div>
