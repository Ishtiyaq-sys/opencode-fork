# Opencode fork documentation

Opencode fork is the [OpenCode](https://github.com/anomalyco/opencode) coding agent with a harness around it. The harness decides how
each request is worked on (one agent, or helpers with their own skills), runs every agent command in a bubblewrap sandbox, and accepts a
result only after its own run of the project's checks passes, with an independent verifier for risky work. When something fails, it
classifies the failure and recovers, or parks it for you. These pages explain how to install it, use it, and understand what it does.

## Start here

1. [Getting started](getting-started.md): install, first launch, `/doctor`, a first task and `/report`.
2. [Fix a failing test](tutorials/fix-a-failing-test.md): the core loop in one real job.
3. [How the harness works](harness/overview.md): the layers and the life of one prompt.
4. [Commands](reference/commands.md) and [key bindings](reference/keybindings.md): keep these open while you learn.

## Get started

- [Getting started](getting-started.md)
- [Installation](installation.md): every setup step by hand
- [Usage overview](usage.md)

## Tutorials

- [Fix a failing test](tutorials/fix-a-failing-test.md)
- [Plan, then build a feature](tutorials/plan-then-build-a-feature.md)
- [Research with search](tutorials/research-with-search.md)
- [Run until a goal is met](tutorials/run-until-goal.md)
- [Use local models](tutorials/use-local-models.md)
- [Connect GitHub and apps](tutorials/connect-github-and-apps.md)
- [Automate a recurring job](tutorials/automate-a-recurring-job.md) (automations are Experimental)

## Harness concepts

- [Overview](harness/overview.md)
- [Verification](harness/verification.md)
- [Failures and recovery](harness/failures-and-recovery.md)
- [Orchestration](harness/orchestration.md)
- [Skills](harness/skills.md)
- [Safety](harness/safety.md)
- [Models and routing](harness/models-and-routing.md)
- [Memory and context](harness/memory-and-context.md)
- [Keel](harness/keel.md)
- [Companion](harness/companion.md)
- [`/evolve`](harness/evolve.md) (Experimental)
- [User guide](harness-guide.md): phone gateways, speed, memory and disk, and links to the pages above

## Reference

- [Commands](reference/commands.md)
- [Key bindings](reference/keybindings.md)
- [Settings](reference/configuration.md) (start with the short [configuration](configuration.md) intro)
- [Environment variables](reference/environment-variables.md)
- [Feature flags](reference/feature-flags.md)
- [Files and paths](reference/files-and-paths.md)
- [Command line](reference/cli.md)
- [OmniRoute](omniroute.md), [profiles](profiles.md), [Laptop Mode](laptop.md) (Experimental)

## Help

- [Troubleshooting](troubleshooting.md)
- [FAQ](faq.md)
- [Glossary](glossary.md)
- [Truth matrix](audit/TRUTH_MATRIX.md): every feature with its evidence, and what is missing
- [Security](../SECURITY.md)

Maintainer notes (plans, audits, release steps) are in [internal](internal/README.md).
