<script lang="ts">
	import altenovo from "../assets/altenovo.png";
	import CozyHero from "../lib/cozy/CozyHero.svelte";
</script>

<div class="gui-view">
	<CozyHero>
		<h1>ALTENOVO</h1>
		<p class="cz-tag">Building sharp, dependable software.</p>
		<p class="cz-line">
			<span>guest@altenovo</span>:~$ switch to CLI for the full terminal
			<i class="cz-cur"></i>
		</p>
	</CozyHero>

	<div class="gui-page">
		<nav class="gui-nav">
			<a href="#home">Home</a>
			<a href="#projects">Projects</a>
			<a href="#services">Services</a>
			<a href="#about">About</a>
		</nav>

		<main class="gui-content">
			<section id="home">
				<h2>Home</h2>
				<p>
					Welcome to ALTENOVO. This is the GUI view of the site —
					content coming soon.
				</p>
			</section>

			<section id="projects">
				<h2>Projects</h2>
				<p>A showcase of our work will live here.</p>
			</section>

			<section id="services">
				<h2>Services</h2>
				<p>What we offer will be detailed here.</p>
			</section>

			<section id="about">
				<h2>About</h2>
				<p>The story behind ALTENOVO.</p>
			</section>
		</main>
	</div>
</div>
