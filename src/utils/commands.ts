import packageJson from "../../package.json";

import { history } from "../stores/history";

const hostname = window.location.hostname;

export const commands: Record<
	string,
	(args: string[]) => Promise<string> | string
> = {
	help: () => `Available commands:

  about      who I am and what I work on
  projects   things I have built
  stack      what this site runs on
  contact    how to reach me
  banner     print the ALTENOVO banner
  clear      clear the screen  (or Ctrl+L)

Tab completes a command. Arrow keys walk through history.`,

	about: () => `Gian Calya Sutandi — backend engineer.

I build regulated data systems for customs, tax, and bonded inventory,
where incorrect data carries legal and financial consequences. Mostly
Python, Django, and PostgreSQL: architecture, delivery, and the
production support that comes after.

Most of what I know came from constraints rather than scale. We ship to
client-controlled servers with no continuous deployment, so the
engineering has to absorb what the pipeline can't.

CS degree from Beihang University in Beijing. I work in English,
Mandarin, and Indonesian.

Type 'projects' to see what I have built, or 'contact' to get in touch.`,

	projects: () => `altenovo.com
  This site. Svelte and TypeScript, self-hosted on a Raspberry Pi 3B+
  behind nginx and Cloudflare, deployed by a two-stage GitHub Actions
  pipeline. Write-up of a three-fault debugging session:
  github.com/OverDose17/altenovo/blob/main/docs/banner-bug-rca.md

Customs and trade compliance platforms  (PwC Indonesia, 2024 - present)
  A Django/PostgreSQL integration with Indonesia's national customs
  system, and a bonded inventory system for multinational manufacturers
  that I initiated and architected. Technical lead on the former.

PyTorch on DSP hardware  (Beihang, bachelor's dissertation)
  Ported the conv2d operator from GPU execution to the DSP compute
  nodes of a next-generation supercomputer, reimplementing the
  convolution kernel in C99.

SysY compiler  (Beihang)
  A compiler for a subset of C, in Java: lexer, parser, grammar
  analysis, and intermediate PCode generation.

More at github.com/OverDose17`,

	stack: () => `This site:
  Svelte 5, TypeScript, Vite, Tailwind CSS v4

Hosting:
  Raspberry Pi 3B+ -> nginx -> Cloudflare

Deploy:
  GitHub Actions. Type-check gate and production build on cloud
  runners, release through a self-hosted runner on the Pi, then a
  smoke test that fails the run instead of serving a broken build.
  The Pi never builds anything: 1 GB of RAM does not run the bundler.`,

	contact: () => `  email      ignatiusgian17@gmail.com
  linkedin   linkedin.com/in/giancalyasutandi
  github     github.com/OverDose17`,

	banner: () => `
     █████╗ ██╗   ████████╗███████╗███╗   ██╗ ██████╗ ██╗   ██╗ ██████╗
    ██╔══██╗██║   ╚══██╔══╝██╔════╝████╗  ██║██╔═══██╗██║   ██║██╔═══██╗
    ███████║██║      ██║   █████╗  ██╔██╗ ██║██║   ██║██║   ██║██║   ██║
    ██╔══██║██║      ██║   ██╔══╝  ██║╚██╗██║██║   ██║██║   ██║██║   ██║
    ██║  ██║███████╗ ██║   ███████╗██║ ╚████║╚██████╔╝╚██████╔╝╚██████╔╝
    ╚═╝  ╚═╝╚══════╝ ╚═╝   ╚══════╝╚═╝  ╚═══╝ ╚═════╝  ╚═════╝  ╚═════╝ v${packageJson.version}

    Type 'help' to see list of available commands.
    `,
	clear: () => {
		history.set([]);

		return "";
	},
};
