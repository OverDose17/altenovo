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

Two years building regulated data systems for customs, tax, and bonded
inventory, where incorrect data carries legal and financial
consequences. I own systems end to end in Python, Django, and
PostgreSQL: architecture, delivery, and the production support that
comes after.

Most of what I know came from constraints rather than scale. We ship to
client-controlled Windows servers with no continuous deployment, so the
engineering has to absorb what the pipeline can't. When our per-client
branching model was about to break under a new category of customer, I
replaced it with layered directories and a build-time assembler that
composes the right code for each client.

I've mentored 6 interns. CS degree from Beihang University in Beijing.
I work in English, Mandarin, and Indonesian.

Type 'projects' to see what I have built, or 'contact' to get in touch.`,

	projects: () => `altenovo.com
  This site. Svelte, TypeScript and three.js, self-hosted as a Docker
  container behind nginx, built and published by GitHub Actions.
  Write-up of a three-fault debugging session:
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
  Svelte 5, TypeScript, Vite, Tailwind CSS v4, Bootstrap 5, three.js

The 3D city:
  Low-poly models built in code, a crowd routed by hand-written A*
  over a JSON street map, day/night and four seasons. It loads as a
  separate chunk after the page renders, so it never blocks first paint.

Hosting:
  Docker image -> nginx -> my own x86 server

Deploy:
  GitHub Actions. A pull request type-checks and builds; a merge to
  main builds a multi-stage Docker image (type-check, build, nginx)
  and publishes it to GHCR. The server pulls that image and runs it
  under compose, with a healthcheck on /healthz.`,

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
