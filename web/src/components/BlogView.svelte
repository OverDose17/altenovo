<script lang="ts">
	import { onMount } from "svelte";

	// shape the separate blog backend is expected to return from GET {API}/posts
	interface Post {
		slug: string;
		title: string;
		summary: string;
		date: string; // ISO 8601
		tags?: string[];
	}

	// set VITE_BLOG_API_URL (e.g. in .env) once the backend exists; until then the page shows the empty state
	const apiUrl: string | undefined = import.meta.env.VITE_BLOG_API_URL;

	let posts: Post[] = [];
	let status: "idle" | "loading" | "error" = apiUrl ? "loading" : "idle";

	onMount(async () => {
		if (!apiUrl) return;
		try {
			const res = await fetch(`${apiUrl.replace(/\/$/, "")}/posts`);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			posts = await res.json();
			status = "idle";
		} catch (err) {
			console.error("blog: failed to load posts", err);
			status = "error";
		}
	});

	const formatDate = (iso: string) =>
		new Date(iso).toLocaleDateString("en-GB", {
			day: "numeric",
			month: "short",
			year: "numeric",
		});
</script>

<svelte:head><title>Blog · ALTENOVO</title></svelte:head>

<div class="gui-view">
	<div class="gui-page blog-page">
		<main class="gui-content">
			<header class="blog-header">
				<p class="blog-kicker">~/blog</p>
				<h1>Blog</h1>
				<p>Notes on what I build, break and learn along the way.</p>
			</header>

			{#if status === "loading"}
				<p class="blog-empty">Loading posts…</p>
			{:else if status === "error"}
				<p class="blog-empty">
					Couldn't load posts right now. Try again later.
				</p>
			{:else if posts.length === 0}
				<div class="blog-empty">
					<span class="blog-prompt">$</span> ls posts/<br />
					<span class="blog-dim"
						>No posts yet. The first one is on its way.</span
					>
				</div>
			{:else}
				<ul class="blog-list">
					{#each posts as post (post.slug)}
						<li class="blog-item">
							<time datetime={post.date}
								>{formatDate(post.date)}</time
							>
							<h2>{post.title}</h2>
							<p>{post.summary}</p>
							{#if post.tags?.length}
								<ul class="blog-tags">
									{#each post.tags as tag}<li>
											#{tag}
										</li>{/each}
								</ul>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</main>
	</div>
</div>
