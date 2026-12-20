<script lang="ts">
	import CityHero from "../lib/city/CityHero.svelte";
</script>

<div class="gui-view">
	<CityHero>
		<h1>ALTENOVO</h1>
		<p class="cz-tag">Building sharp, dependable software.</p>
		<p class="cz-line">
			<span>guest@altenovo</span>:~$ switch to CLI for the full terminal
			<i class="cz-cur"></i>
		</p>
	</CityHero>

	<div class="gui-page">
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

			<section id="contact">
				<h2>Contact</h2>
				<p>
					<a href="mailto:ignatiusgian17@gmail.com">Email</a> ·
					<a href="https://linkedin.com/in/giancalyasutandi"
						>LinkedIn</a
					>
					·
					<a href="https://github.com/OverDoze17">GitHub</a>
				</p>
			</section>
		</main>
	</div>
</div>
