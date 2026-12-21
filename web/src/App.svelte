<script lang="ts">
	import Input from "./components/Input.svelte";

	import Ps1 from "./components/Ps1.svelte";
	import History from "./components/History.svelte";
	import MatrixRain from "./components/MatrixRain.svelte";
	import GuiView from "./components/GuiView.svelte";
	import BlogView from "./components/BlogView.svelte";
	import ContactView from "./components/ContactView.svelte";
	import AboutView from "./components/AboutView.svelte";
	import ServicesView from "./components/ServicesView.svelte";
	import ProjectsView from "./components/ProjectsView.svelte";
	import { onMount, type Component } from "svelte";
	import { matrixActive } from "./stores/matrix";

	let uiStyleActive = true;

	// pages with their own URL; every other path shows the city
	const pages: Partial<Record<string, Component>> = {
		"/blog": BlogView,
		"/contact": ContactView,
		"/about": AboutView,
		"/services": ServicesView,
		"/projects": ProjectsView,
	};
	const path = location.pathname.replace(/\/+$/, "") || "/";
	const Page = pages[path];

	// top bar links: a /#hash link flies the city camera to that district, the rest are pages
	const links = [
		{ href: "/#home", label: "Home" },
		{ href: "/projects", label: "Projects" },
		{ href: "/services", label: "Services" },
		{ href: "/about", label: "About" },
		{ href: "/blog", label: "Blog" },
		{ href: "/contact", label: "Contact" },
	];

	// always land on the city, not on a restored scroll position or a #hash in the URL
	const initialSection = location.hash.slice(1);
	if ("scrollRestoration" in history) history.scrollRestoration = "manual";
	if (location.hash)
		history.replaceState(null, "", location.pathname + location.search);
	window.scrollTo(0, 0);

	// a #district link followed from a page (e.g. Home clicked on /blog) flies there once the city has loaded
	onMount(() => {
		// on narrow phones the menu scrolls: start with the current page in view
		document
			.querySelector(".gui-nav a.active")
			?.scrollIntoView({ block: "nearest", inline: "nearest" });
		if (
			!initialSection ||
			Page ||
			!document.referrer.startsWith(location.origin)
		)
			return;
		const tryVisit = (n: number) => {
			const label = document.querySelector<HTMLAnchorElement>(
				`.cz-district[href="/#${initialSection}"]:not(.off)`,
			);
			if (label) label.click();
			else if (n > 0) setTimeout(() => tryVisit(n - 1), 500);
		};
		tryVisit(20);
	});

	// on the city, a /#hash link hands over to the district label (the game moves the camera);
	// on a page there is no city, so the link falls through to /#hash
	function goToDistrict(event: MouseEvent) {
		const { hash } = event.currentTarget as HTMLAnchorElement;
		const label =
			hash &&
			document.querySelector<HTMLAnchorElement>(
				`.cz-district[href="/${hash}"]`,
			);
		if (!label) return;
		event.preventDefault();
		window.scrollTo({ top: 0, behavior: "smooth" });
		label.click();
	}
</script>

<svelte:head>
	<title>ALTENOVO</title>
</svelte:head>

{#if $matrixActive && !uiStyleActive}
	<MatrixRain />
{/if}

<div class="app">
	<main class="main-content">
		<div class="view-switch view-switch-panel">
			{#if uiStyleActive}
				<nav class="gui-nav" aria-label="Sections">
					{#each links as link (link.href)}
						<a
							href={link.href}
							class:active={link.href === path}
							aria-current={link.href === path
								? "page"
								: undefined}
							on:click={goToDistrict}>{link.label}</a
						>
					{/each}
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
			{#if Page}
				<Page />
			{:else}
				<GuiView />
			{/if}
		{:else}
			<!-- terminal -->
			<section class="terminal">
				<History />

				<Ps1 />

				<Input />
			</section>
		{/if}
	</main>
</div>
