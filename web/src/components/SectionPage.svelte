<script lang="ts">
	import type { Snippet } from "svelte";

	// Shared layout for the section pages (Projects, Services, About, Contact), styled like the blog.
	// Their content is a placeholder until the backend serves it.
	let {
		name,
		title,
		intro,
		children,
	}: { name: string; title: string; intro: string; children?: Snippet } =
		$props();
</script>

<svelte:head><title>{title} · ALTENOVO</title></svelte:head>

<div class="gui-view">
	<div class="gui-page blog-page">
		<main class="gui-content">
			<header class="blog-header">
				<p class="blog-kicker">~/{name}</p>
				<h1>{title}</h1>
				<p>{intro}</p>
			</header>
			<div class="blog-empty">
				{@render children?.()}
			</div>
		</main>
	</div>
</div>
