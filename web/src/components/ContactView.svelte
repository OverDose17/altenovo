<script lang="ts">
	import SectionPage from "./SectionPage.svelte";

	// same channels, names and order as the CLI's `contact` command (src/utils/commands.ts)
	const email = "ignatiusgian17@gmail.com";
	const channels = [
		{
			key: "email",
			value: email,
			href: `mailto:${email}`,
			note: "write to me",
		},
		{
			key: "linkedin",
			value: "linkedin.com/in/giancalyasutandi",
			href: "https://linkedin.com/in/giancalyasutandi",
			note: "work history",
		},
		{
			key: "github",
			value: "github.com/OverDose17",
			href: "https://github.com/OverDose17",
			note: "code",
		},
	];

	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	async function copyEmail() {
		try {
			await navigator.clipboard.writeText(email);
			copied = true;
			clearTimeout(timer);
			timer = setTimeout(() => (copied = false), 1800);
		} catch {
			location.href = `mailto:${email}`; // no clipboard access: open the mail app instead
		}
	}
</script>

<SectionPage
	name="contact"
	title="Contact"
	intro="Building something, hiring, or just want to talk shop? Pick whichever channel suits you."
	boxed={false}
>
	<div class="ct-term" role="group" aria-label="Ways to reach me">
		<div class="ct-bar" aria-hidden="true">
			<i></i><i></i><i></i>
			<span>guest@altenovo: ~/contact</span>
		</div>

		<div class="ct-body">
			<p class="ct-cmd"><span class="ct-ps">$</span> contact</p>

			<ul class="ct-list">
				{#each channels as c (c.key)}
					<li class="ct-row">
						<span class="ct-key">{c.key}</span>
						<a
							class="ct-link"
							href={c.href}
							target={c.key === "email" ? undefined : "_blank"}
							rel={c.key === "email"
								? undefined
								: "noopener noreferrer"}
						>
							<span class="ct-val">{c.value}</span>
							<span class="ct-note"
								>{c.note} {c.key === "email" ? "→" : "↗"}</span
							>
						</a>
						{#if c.key === "email"}
							<button
								type="button"
								class="ct-copy"
								class:done={copied}
								onclick={copyEmail}
								aria-label="Copy email address"
								>{copied ? "copied ✓" : "copy"}</button
							>
						{/if}
					</li>
				{/each}
			</ul>

			<p class="ct-cmd ct-last" aria-hidden="true">
				<span class="ct-ps">$</span> <i class="ct-cur"></i>
			</p>
		</div>
	</div>

	<p class="ct-hint">
		Prefer the terminal? Switch to <b>CLI</b> at the top and type
		<code>contact</code>.
	</p>
	<p class="ct-sr" aria-live="polite">
		{copied ? "Email address copied" : ""}
	</p>
</SectionPage>

<style>
	/* a terminal window in the same panel style as the city's HUD cards */
	.ct-term {
		margin-top: 2.5rem;
		overflow: hidden;

		background: rgba(15, 17, 18, 0.74);
		border: 1px solid #3c3836;
		border-radius: 10px;
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
	}

	.ct-bar {
		display: flex;
		align-items: center;
		gap: 0.45rem;

		padding: 0.6rem 1rem;

		background: #1d2021;
		border-bottom: 1px solid #3c3836;

		color: #a89984;
		font-size: 0.75rem;
	}

	.ct-bar i {
		width: 0.6rem;
		height: 0.6rem;

		border-radius: 50%;
		background: #504945;
	}

	.ct-bar i:first-child {
		background: #fb4934;
	}

	.ct-bar i:nth-child(2) {
		background: #fabd2f;
	}

	.ct-bar i:nth-child(3) {
		background: #8ec07c;
	}

	.ct-bar span {
		margin-left: 0.5rem;
	}

	.ct-body {
		padding: 1.25rem 1.5rem 1.4rem;
	}

	.ct-cmd {
		margin: 0 !important;
		line-height: 1.6;

		color: #ebdbb2 !important;
	}

	.ct-ps {
		color: #8ec07c;
	}

	.ct-list {
		margin: 0.9rem 0 1rem;
		padding: 0;

		list-style: none;
	}

	.ct-row {
		display: grid;
		grid-template-columns: 6.5rem 1fr auto;
		align-items: center;
		gap: 0.75rem;

		padding: 0.15rem 0;
	}

	.ct-key {
		padding-left: 1rem;

		color: #a89984;
	}

	.ct-link {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
		min-width: 0;

		margin: 0 -0.6rem;
		padding: 0.55rem 0.6rem;

		border: 1px solid transparent;
		border-radius: 8px;

		color: #ebdbb2;
		text-decoration: none;

		transition:
			border-color 0.2s ease,
			background 0.2s ease;
	}

	.ct-val {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.ct-note {
		flex-shrink: 0;

		color: #665c54;
		font-size: 0.8rem;

		transition: color 0.2s ease;
	}

	.ct-link:hover,
	.ct-link:focus-visible {
		background: rgba(250, 189, 47, 0.06);
		border-color: #504945;
		outline: none;
	}

	.ct-link:hover .ct-val,
	.ct-link:focus-visible .ct-val {
		color: #fabd2f;
	}

	.ct-link:hover .ct-note,
	.ct-link:focus-visible .ct-note {
		color: #8ec07c;
	}

	.ct-copy {
		padding: 0.25rem 0.65rem;

		background: transparent;
		border: 1px solid #504945;
		border-radius: 6px;

		color: #a89984;
		font: inherit;
		font-size: 0.75rem;

		cursor: pointer;
		transition:
			color 0.2s ease,
			border-color 0.2s ease;
	}

	.ct-copy:hover,
	.ct-copy:focus-visible {
		border-color: #8ec07c;
		color: #8ec07c;
		outline: none;
	}

	.ct-copy.done {
		border-color: #8ec07c;
		color: #8ec07c;
	}

	.ct-cur {
		display: inline-block;
		width: 0.55rem;
		height: 1.05rem;

		vertical-align: -0.15rem;
		background: #8ec07c;

		animation: ct-blink 1.1s steps(1) infinite;
	}

	@keyframes ct-blink {
		50% {
			opacity: 0;
		}
	}

	.ct-hint {
		margin-top: 1.5rem !important;

		color: #a89984 !important;
		font-size: 0.85rem;
	}

	.ct-hint b {
		color: #fabd2f;
	}

	.ct-hint code {
		padding: 0.1rem 0.4rem;

		background: #1d2021;
		border: 1px solid #3c3836;
		border-radius: 4px;

		color: #8ec07c;
		font-size: 0.85em;
	}

	.ct-sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}

	/* phones: the value drops under its name */
	@media (max-width: 560px) {
		.ct-body {
			padding: 1rem 1rem 1.2rem;
		}

		.ct-row {
			grid-template-columns: 1fr auto;
			row-gap: 0;

			padding: 0.4rem 0;
		}

		.ct-key {
			grid-column: 1 / -1;
			padding-left: 0;

			font-size: 0.8rem;
		}

		.ct-note {
			display: none;
		}

		.ct-val {
			font-size: 0.82rem;
			white-space: normal;
			overflow-wrap: anywhere;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.ct-cur {
			animation: none;
		}
	}
</style>
