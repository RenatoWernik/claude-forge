# Forge v2

**Forge installs a working method for AI coding agents (Claude Code and Antigravity/Gemini; Codex mirror included) in your project. Most of the method's rules live in hooks, scripts and tests that enforce them.**

> Unofficial community project, not affiliated with Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic; Forge is a plugin made by a user.

## The problem

A coding agent writes fast, but it is hard to trust what it hands over. It can say it is done while tests are red, merge a branch that breaks main, run a command that deletes a volume, or lose the thread when its context fills up. A rule written in `CLAUDE.md` helps, but nothing makes the agent follow it.

## What Forge does

Forge takes a project from idea to production along a fixed flow:

idea → spec (Spec Kit) → tickets in a dependency graph → one fresh implementer per ticket → verified merge → CI → batch closing → production.

The verified merge joins each ticket into its batch in a throwaway worktree and runs only the suites affected by either side. It refuses a new failure (printed as NOVA FALHA): a red test only counts as pre-existing if it is on the destination's known-failures list or also fails there.

Since v2.1.0 the wait between a refusal and the next green run is code too:

- `forge pre-entrega <ramo> <lote>` lists, in seconds, every refusal the verified merge would give that needs no suite: the principal branch not yet in the batch, a lowered test bar, the delivery record (and a CI run older than the code), the batch tip not merged, a conflict, and numbers reused across open batches (decisions by default, migrations when you configure `pre_entrega.numeracoes`). The developer agent delivers only with exit 0.
- `forge fila` is the merge queue: one runner per repository, one merge at a time. A refused ticket goes back to the queue by itself when its branch gets a new commit. After the principal branch moves, the runner merges it into every open batch through the same verified merge.
- The delivery record no longer selects every suite, and a failed Windows test is retried in its original group. An isolated pass alone cannot clear a failure.

The gate is a PreToolUse hook. Before each command or edit an agent makes, it checks it against 13 rules plus the stack profile's own, then lets it through or blocks it with the reason. It blocks, for example, deleting databases, killing processes by name, skipping git hooks, throwing away uncommitted work and, on a push, lowering a test's bar without declaring it.

Continuity warns at 85% of the context and asks for the checkpoint and the handoff at 90%. A new session resumes without asking. A watcher judges each agent by its effects (commits, files, checkpoints); the status text the agent writes does not count.

The core is plain Node and never names a programming language. Everything stack-specific (commands, test output formats, gate rules) comes from a profile, and the detector proposes one profile per folder.

In a new project you start with `forge init`, which shows its proposal and writes only after your yes. In an existing repository, `forge aterrar` first writes only the verification map, and installs later with `--aplicar` if there are no conflicts.

## By the numbers

| What | Number |
|---|---|
| Rules and what enforces them | The installed `AGENTS.md` has a table of 14 rules, each with what enforces it. 10 are enforced by a hook, a script or a test; the other 4 still depend, wholly or partly, on text and are marked as such. |
| Stack profiles | 12 in `perfis/stack/`: 11 base profiles (10 ecosystems plus `generico`) and the complete `web-python-ts` profile. |
| Proven in CI | 10 minimal projects from `exemplos/stacks/` on every push. 9 go through the whole flow: `forge init --sim`, `forge doctor` and a batch of 3 tickets where the 3rd must be refused as a new failure. The 10th, a stack the detector does not know, must fall back to the `generico` profile, with the executor exiting 2 and printing the fix. |
| Forge's own tests | 1,700+ in CI, 0 failed and 0 skipped, run by `node scripts/testes-sem-saltados.mjs`, which also fails when a test is skipped. |
| Paid model calls in CI | 0: the evals run without a model and the proofs simulate the model roles. |

## Quick install

Claude Code:

```
claude plugin marketplace add RenatoWernik/claude-forge
claude plugin install forge@forge --scope user
```

Antigravity (`agy`):

```
git clone https://github.com/RenatoWernik/claude-forge
agy plugin install ./claude-forge
```

Then, in your project, run `/forge:forge-init` (`forge-init` in Antigravity) for a new project or `/forge:forge-aterrar` (`forge-aterrar` in Antigravity) for an existing repository. The skill shows the proposal (the stack profile and one model per role), writes only after your yes and finishes with `/forge:forge-doctor` (`forge-doctor`). Requirements and the CLI are under [Install](#install), and what v2.0 does not do yet under [What v2.0 does not do](#what-v20-does-not-do).

**Status: v2.3.3.** MIT license ([`LICENSE`](LICENSE)); third-party credits are in [`NOTICE.md`](NOTICE.md). Public repository: [RenatoWernik/claude-forge](https://github.com/RenatoWernik/claude-forge), exported from the private development repository with a fresh, clean history (ADR-0018). What changed in each version is in [`CHANGELOG.md`](CHANGELOG.md).

## Reliability and verification controls (v2.2.0)

See [the migration and verification guide](docs/confiabilidade.md) before upgrading an existing Forge installation or configuring critical-action verification (`forge.risco.json`), E2E proofs (`entrega_e2e`), and CI verdict verification (`git notes`). Existing installations must review generated workflows, profiles, and instructions separately after `forge update <pasta> --aplicar`.

## How it works

<img alt="How Forge works: the path of a ticket from install to delivery, with the gate, the verified merge and its exits, CI, continuity and memory, and the optional observatory" src="docs/diagrama/forge-escuro.svg" width="880">

The drawing shows every part at a high level: the files, the commands, and the main decisions and exit codes. The thick blue line is the path of a ticket; dashed boxes are optional parts. Paths are this repository's; in an installed project `nucleo/` becomes `forge/` (for example `nucleo/motor/executor.mjs` runs as `forge/motor/executor.mjs`). The drawing is generated from `docs/diagrama/forge.json` by `node scripts/desenhar-diagrama.mjs`, and the test `scripts/testes/diagrama-svg.test.mjs` checks that it is up to date, that every path, command and option in it exists, and that its text has a contrast of at least 4.5:1.

## What Forge installs

The core is copied to `forge/` inside the project (ADR-0002). It is plain Node with the standard library and never names a programming language: anything stack-specific comes from the profile. It has five parts:

| Part | What it does | Examples (path in the project) |
|---|---|---|
| Process | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, the constitution, the `desenvolvedor` and `merge` agents (mirrored for Codex), decisions and velocity in `docs/agents/` | generated from [`modelos/`](modelos/) |
| Engine | an executor with slots shared by the machine, affected suites, the verified merge in a throwaway worktree, batches, E2E proofs, signed CI risk verification (`git notes`), flaky tests, the full suite | `forge/motor/executor.mjs`, `forge/motor/merge-verificado.mjs`, `forge/motor/risco.mjs`, `forge/motor/prova-e2e.mjs`, `forge/motor/suite.mjs`, `forge/principal.mjs` |
| Gate | PreToolUse hooks for Claude Code and Antigravity (`.agents/hooks.json`), consumer-phrase & trust-root rules, the floor-guard with `Limiar-revisto` and `Prompt-revisto`, a secrets pre-commit, replay | `forge/portao/portao-forge.mjs`, `forge/portao/portao-agy.mjs`, `forge/hooks-git/segredos-no-commit.mjs` |
| Continuity | checkpoints per agent, a warning at 85% of the context and a handoff at 90%, resuming in a new session, a watcher for stalled agents, ai-memory per project | `forge/continuidade/checkpoint.mjs`, `forge/continuidade/vigia-parados.mjs` |
| Metrics | DORA from the first batch, a counter of the findings at each batch closing, `check-ticket` before handing over | `forge/motor/dora.mjs`, `forge/motor/fecho-achados.mjs`, `forge/motor/check-ticket.mjs` |

There is also an optional observatory, off by default: a read-only session that watches the runs and proposes cases for the gate ([`observatorio/`](observatorio/), ADR-0010).

What happens in each phase of the flow (spec, tickets, implementation, merge, batch closing, delivery) is in the `AGENTS.md` that `forge init` writes into the project, from [`modelos/AGENTS.md`](modelos/AGENTS.md).

## Measured results (with vs without Forge)

Empirical trials run between December 12 and December 15, 2026 measured exactly **where Forge prevents real failures** and **where its overhead does not pay off**. Full tables, sources and limits are in [the trial results report](docs/resultados-ensaios.md).

### Where Forge measurably wins

| Failure class tested | Without Forge | With Forge (`v2.3.x`) | Measured effect |
|---|---|---|---|
| **Missed caller/consumer updates** (`336` lightweight Haiku runs, 8 tasks) | **3/48 (6.3%)** baseline; `8/48` with TDD phrase alone | **45/48 (93.8%)** with `PreToolUse`-enforced consumer prompt (`US$ 0.31`) | **`15×` pass-rate jump** (`0/8` to `8/8` on `estoque-fefo`, Fisher `p = 0.00016`) |
| **Broken parallel merges & regressions** (5-task integration + parallel pair, Sonnet) | `0/5` TDD; no automated merge or regression gate | **8/8 broken parallel merges blocked** without moving destination; **4/4 planted regressions blocked**; **4/5** TDD | Caught multi-ticket integration breakage and ambiguous specs before landing |
| **Rule enforcement & CI stack parity** (multi-ticket offline trial + CI matrix) | Direct commits to `main`, `0` independent reviews | **4/4 expected blocks** in `forge/portao/portao-agy.mjs` probes; **4/4** Round-1 reviews; **10/14** rules enforced in code; **9/9** known stacks catching a failing 3rd ticket in CI | Enforces gates even when agent instructions fail, on every push |

### When Forge is (and isn't) worth the overhead

- **Use Forge for:** multi-ticket batches, parallel subagents, codebases with coupled modules/consumers, weaker/cheaper implementer models (`modelos_por_rota`), and any branch protected by CI/review gates where silent regressions or `--no-verify` shortcuts are unacceptable.
- **Skip the heavy loop for:** small, unambiguous 1-file tasks or short offline slices using a top-tier model (`inherit`/Sonnet). In our ceiling-effect controls, a strong single session already scored **36/36** (1-file Sonnet) and **50/50** (4-ticket offline slice in **7.38 min** vs **34.94 min** with 12 subagents, separate worktrees and independent reviews). Earlier trials also proved that pasting long markdown guides alone raised cost (**4.04×** on 1-file tasks, **2.41×** on guides) without improving accuracy, which is why Forge enforces critical checks through deterministic hooks (`PreToolUse`, `forge/motor/merge-verificado.mjs`) rather than prose rules alone.
- **Scope limits:** The multi-ticket offline trial ran on ~7,700 tracked files across 2 coupled Node/TypeScript modules using local quota without per-token dollar accounting or live external server/database stacks.

## Requirements

- Node ≥ 22, git, and Claude Code or Antigravity (`agy`). The agents are mirrored in `.codex/agents/`, but Codex end-to-end proofs are not in CI yet (see [What v2.0 does not do](#what-v20-does-not-do)).
- `gh`, authenticated, for issues, labels and CI. The account comes from the owner profile.
- Your stack's tools (for example `go`, `cargo` or `mvn`). `forge doctor` warns about the ones missing from the PATH.
- Docker, only when the profile asks for it (`web-python-ts` uses it for the test database).

## Install

### As a Claude Code plugin (ADR-0001)

```
claude plugin marketplace add RenatoWernik/claude-forge   # or the folder of a clone
claude plugin install forge@forge --scope user
```

The plugin brings three skills, and each one only calls the CLI:

- `/forge:forge-init` installs Forge in the current project;
- `/forge:forge-aterrar` puts it into a repository that already exists;
- `/forge:forge-doctor` checks the installation and, after your yes, rewrites the hooks.

### As an Antigravity plugin (ADR-0021)

The repository also ships `.antigravity-plugin/plugin.json` for native Antigravity (`agy`) installation:

```
git clone https://github.com/RenatoWernik/claude-forge
agy plugin install ./claude-forge
```

In a project, `forge init`, `forge aterrar`, `forge doctor` and `forge sync-hooks` configure `GEMINI.md` and `.agents/hooks.json` (wired to `forge/portao/portao-agy.mjs`) alongside Claude Code's files. Use the `forge-init`, `forge-aterrar` and `forge-doctor` skills or the CLI directly.

### With the CLI

The CLI is `bin/forge.mjs`. There is no global binary: in this README, `forge <command>` means `node <Forge folder>/bin/forge.mjs <command>`. In the usage below, `<pasta>` is a folder, `<nome>` a name, and `<papel>=<modelo>` a role and its model.

```
node bin/forge.mjs init <pasta> [--nome <nome>] [--perfil <nome>[@<pasta>]] [--sim] [--modelo <papel>=<modelo>] [--catalogo <pasta>] [--forcar-hooks]
node bin/forge.mjs aterrar <pasta> [--aplicar] [--sim] [--nome <nome>] [--perfil <nome>[@<pasta>]] [--modelo <papel>=<modelo>] [--catalogo <pasta>] [--transcricoes <pasta>] [--juntar-hooks] [--forcar-hooks]
node bin/forge.mjs doctor <pasta> [--catalogo <pasta>] [--pronto-para testar|implementar]
node bin/forge.mjs update <pasta> [--aplicar]
node bin/forge.mjs sync-hooks <pasta>
node bin/forge.mjs memoria --plano
node bin/forge.mjs memoria --aplicar --raiz <pasta>
node bin/forge.mjs fila poe <ramo> <lote> [--lote-pronto] [--raiz <pasta>]
node bin/forge.mjs fila corre [--uma] [--intervalo <s>] [--raiz <pasta>]
node bin/forge.mjs fila estado [--raiz <pasta>]
node bin/forge.mjs pre-entrega <ramo> <lote> [--raiz <pasta>]
```

Exit codes: 0 done (warnings do not change it); 1 something missing, a conflict or an error, always with the fix; 2 wrong usage or a proposal waiting for confirmation.

## The two ways in

**New project: `forge init <pasta>`.** Without `forge.config.json`, init first shows the proposal: the stack profile the detector found and one model per role (ADR-0017). It writes only after an "s" (sim, yes) in the terminal or with `--sim`. With no terminal and no `--sim`, it exits 2 and prints the proposal. To change the proposal, use `--perfil <nome>[@<pasta>]` (repeatable, one per folder in a monorepo) and `--modelo <papel>=<modelo>` (roles: `orquestrador`, `implementador`, `merge`, `revisores`). Each step has a "skip if" check, so an interrupted run resumes and a second run changes no file. A `forge/` from another version is never overwritten.

**Existing project: `forge aterrar <pasta>`.** Without `--aplicar`, it writes only `docs/agents/mapa-de-verificacao.md`. The map says what the project already has (stack, tests, CI, hooks), what is missing, what gets installed and in which order, the conflicts, and the cases proposed for the gate (with `--transcricoes <pasta>`, read from Claude Code transcripts). aterrar never replaces a file of the project: while there is a conflict, `--aplicar` refuses and installs nothing. Once the conflicts are resolved, `--aplicar --sim` installs. To what the project already has, Forge only adds its own part, between markers:
- `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` get Forge's flow in a `<!-- forge:inicio -->` … `<!-- forge:fim -->` block at the end. The next run replaces only that block, and the text outside it stays the same, byte for byte.
- with `--juntar-hooks`, the project's `.githooks/pre-commit` (an sh script) gets Forge's block (`# forge:inicio` … `# forge:fim`) right after the shebang. The rest of the hook stays as it was, and `forge doctor` accepts it.
- a line of Forge's `.gitignore` that would ignore files the project already tracks is left out. The map and the doctor say which one.

On a fresh clone, what lives outside git (the `core.hooksPath` setting and the gate's working copy) is restored with `node forge/hooks-git/instalar-hooks.mjs` and `node forge/hooks-claude.mjs`, which is what the doctor tells you to run. Until then, the gate uses the `forge/portao/` of the checkout.

Both ways end with `forge doctor <pasta>`, which prints one `ok`, `FAIL` or `AVISO` (warning) line per item, each with the fix.

## The detector and the stack profiles

A stack profile is a data folder in [`perfis/stack/`](perfis/stack/) (ADR-0004, ADR-0020): `perfil.json` with the commands per variant, the test output formats, the detection, the floor-guard thresholds, the gate data and the CI preparations, plus template `suites.json` and `mapa-suites.json` files. Code only comes in through hooks from a closed list (`nucleo/ganchos.mjs`). The `verificar-agnostico` checker makes sure the core never names a programming language.

The detector (`forge/detetor.mjs`) walks the folders up to 4 levels below the root, skips what `.gitignore` and the profiles say to ignore, and returns one profile per folder with its variant and any warnings. It never writes and always gives the same answer. A monorepo gets a `perfil_stack` list in `forge.config.json`, and the suite manifest and the map get one group per folder.

The catalog has 11 base profiles (10 ecosystems plus `generico`) and one complete profile:

| Profile | Variants the detector recognizes |
|---|---|
| `node-ts` | npm, pnpm, yarn, bun |
| `python` | pip, uv, poetry |
| `go` | go |
| `rust` | rust (cargo) |
| `jvm` | maven, gradle |
| `dotnet` | dotnet |
| `ruby` | ruby (bundler) |
| `php` | php (composer) |
| `dart` | dart, flutter |
| `elixir` | elixir (mix) |
| `generico` | any project the detector does not recognize: the commands are left to be filled in, `forge doctor` warns, and the executor exits 2 with the fix until they are filled in |
| `web-python-ts` | the complete profile: FastAPI + Next.js + Postgres in Docker, with the E2E server, the Playwright flaky reader, the Python and TypeScript gate, and production delivery |

The base profiles bring the tests and the CI. E2E, the fine-grained suite selector and delivery only exist in full in `web-python-ts`.

## The proof matrix

A test output format only becomes `verificado: true` (verified) when a real, versioned output proves it (in `perfis/stack/<perfil>/saidas/`). CI runs four proofs:

- **`prova-stacks`**: 10 minimal projects in [`exemplos/stacks/`](exemplos/stacks/), each through the flow `forge init --sim` → `forge doctor` → a proof batch of 3 tickets. Tickets t1 and t2 go in through the verified merge with the executor's exact counts. t3 brings a failing test and must be refused as a NOVA FALHA (new failure). Then come the batch closing and the batch → main rehearsal.

  | Project | Format | Verified |
  |---|---|---|
  | `node-ts` (npm) | `tap` (from the core) | yes |
  | `python` (pip) | `pytest` | yes |
  | `go` | `go-test` | yes |
  | `rust` | `cargo-test` | yes |
  | `jvm` (maven) | `maven` | yes |
  | `dotnet` | `dotnet-test` | yes |
  | `ruby` | `rspec` | yes |
  | `php` | `phpunit` | yes |
  | `monorepo` (`go` in `api/` + `node-ts` in `web/`) | one profile per folder | yes |
  | `desconhecida` | `generico` | the doctor exits 0 with warnings and the executor exits 2 |

- **`perfil-web-python-ts`**: [`exemplos/projeto-minimo-web`](exemplos/projeto-minimo-web/) with real pytest, Next.js and Playwright, plus parity between JUnit and the executor's counts. The verified `pytest` and `playwright` formats come from here.
- **`prova-lote`**: a new project through the whole flow, with a spec, two tickets in parallel, a real integration NOVA FALHA fixed by the implementer, the batch closing, the merge into main and DORA checked by a closed oracle. The model roles are simulated, with no paid calls; all of Forge's scripts run for real.
- **`prova-aterrar`**: an existing Go repository with its own history, CI and tests ([`evals/prova-aterrar/`](evals/prova-aterrar/)). `forge aterrar` without `--aplicar` only adds the verification map (a hash of the whole tree confirms it). With `--aplicar --sim`, the project's tracked files stay the same byte for byte, `forge doctor` exits 0 and the original tests stay green. Then a ticket enters the batch through the verified merge, with the agents' commands going through the gate.

Outside the matrix (recognized by the detector only): Dart/Flutter, Elixir and the pnpm, yarn, bun, uv, poetry and gradle variants. The `vitest`, `jest` and `bun-test` formats are declared but still `verificado: false`. The matrix runs on Linux only; Windows has the `instalacao-windows` job, which checks the installation.

## CI and the runner (Ubicloud)

Forge's workflow ([`.github/workflows/forge.yml`](.github/workflows/forge.yml)) and the `suite.yml` that `forge init` installs in the project run on the runner named in the repository variable `FORGE_RUNNER`, with `ubuntu-latest` as the fallback (ADR-0007). To run on Ubicloud, install the Ubicloud app on the GitHub account or organization and set the variable:

```
gh variable set FORGE_RUNNER --body ubicloud-standard-2
```

`forge doctor` warns when the repository is private and the variable does not exist. Dispatching a run to CI is the engine's job (`forge/motor/mv-ci.mjs` in the verified merge, `forge/motor/testes-ci.mjs` for an implementer's targets). That way the heavy tests run in CI, and the PC is left for the short loop.

Forge's own CI runs `node scripts/testes-sem-saltados.mjs`, which also fails when tests are skipped or left as todo, and the repository's 4 checkers (see below). A pull request from a fork always runs on `ubuntu-latest`, never on the `FORGE_RUNNER` runner, and without secrets (`pull_request`, read-only permissions).

## What belongs to each user

The preferences of whoever runs the project live in an owner profile, outside the core and outside the project's repository (ADR-0005). The file is the one at the path in `FORGE_RESPONSAVEL` if that variable exists, or `.forge/responsavel.json` in the user's home folder; with neither, the neutral default applies. The profile holds the language of explanations, whether questions come as a form or in chat, the disk for installs, forbidden ports, the cache and validation folders, the `gh` account, the CI runner, the spending cap for paid proof calls, the gate kit, the maximum number of heavy jobs and the skill and plugin layers (ADR-0011). [`perfis/exemplo-responsavel/`](perfis/exemplo-responsavel/) shows a fictional profile with every field and is the only Forge folder with machine paths.

**Delivery adapters per user** (ADR-0009). Production delivery runs through an adapter. Forge ships six in `nucleo/entrega/adaptadores/`: `cloud-run` (the default), `fly`, `railway`, `render`, `vps` and `outro` (a skeleton with the commands left to fill in). The choice follows this order: `--adaptador`, then `FORGE_ENTREGA_ADAPTADOR` (which the generated workflow pins), then `entrega.adaptador` in `forge.config.json`, then `entrega.adaptador` in the owner profile, and finally `cloud-run`. A project adapter in `entrega/adaptadores/<nome>/` wins over Forge's. Delivery only runs with `FORGE_ENTREGA_ATIVA=1`; with manual dispatch, successful CI on the chosen commit and an independent reviewer. A rollback must pass its health check. See [the delivery guide](docs/entrega-segura.md).

## Privacy

- Nothing global: Forge never installs anything globally and never creates scheduled tasks. What is specific to the machine goes in `.claude/settings.local.json` and `.forge/`, which git ignores (ADR-0014). The versioned `.claude/settings.json` only uses `${CLAUDE_PROJECT_DIR}`.
- ai-memory is per project, with its own folder and port, on a loopback server with no token, so no token ends up in files (ADR-0006).
- The pre-commit refuses secrets in a commit, and the gate blocks test secrets on push.
- The owner profile (name, accounts, paths) never enters the project's repository.
- In CI, the evals run without a model and the proofs simulate the model roles: 0 paid calls.
- In this repository, `verificar-dados-pessoais` runs in CI and on `pre-push` and refuses e-mail addresses, account ids, secrets and machine paths, also in commit messages; `pre-push` also refuses an author without the GitHub noreply e-mail.

## What v2.0 does not do

- The update command covers the vendored core only. Profiles, generated workflows and local instructions need a separate review.
- Antigravity/Gemini (`GEMINI.md` and `.agents/hooks.json`) is supported per [`docs/adr/0021-provedor-agnostico-antigravity.md`](docs/adr/0021-provedor-agnostico-antigravity.md); Codex has `.codex/agents/` mirrors, without CI end-to-end proofs yet.
- Complete profiles (E2E, fine-grained selector, delivery) exist only for `web-python-ts`. The other profiles bring tests and CI.
- No delivery adapter has run against a real cloud yet (all are `verificado: false`; the doctor warns). Delivery records only reach DORA when the CI artifact is downloaded by hand.
- Real dispatch through `mv-ci` and `testes-ci` to a throwaway GitHub repository has not been proven yet; the batch proof runs the executor on the runner itself.
- Process v3, the gauntlet, the critic and the tester stay in Forge v1.
- There is no generic JUnit XML, no light or complete install levels, and no Windows in the matrix.
- The documentation, messages and templates are in Portuguese, apart from this README; English comes later (ADR-0012).

## Working on this repository

- Turn on the git hooks once per clone: `git config core.hooksPath .githooks`. The `pre-push` hook runs the personal-data checker and the agnostic checker.
- Tests: `node scripts/testes-sem-saltados.mjs` (Node ≥ 22, standard library only; 0 failed and 0 skipped). One file at a time: `node --test <file>`.
- The repository checkers must come out clean:
  - `node scripts/verificar-dados-pessoais.mjs`: no e-mail addresses, account ids, secrets or machine paths (except in `perfis/exemplo-responsavel/`);
  - `node scripts/verificar-notice.mjs`: third-party material always declared in [`NOTICE.md`](NOTICE.md);
  - `node scripts/verificar-agnostico.mjs`: the core never names a programming language. The pending list ([`scripts/agnostico-pendentes.json`](scripts/agnostico-pendentes.json)) is empty and can only shrink.
- A test that starts failing, gets skipped or has its bar lowered needs a commit with the `Limiar-revisto` trailer, which the floor-guard checks.
- An accepted limit of the gate: a worktree without `.forge/hooks/` runs the gate rules of its own branch (those of its checkout), not those of `main`.
- The plan, the packages and how each one ended up (`PLANO.md`), what was ported from where (`docs/tabela-de-ambito.md`), and the private business/project-specific denylist checkers stay only in the private development repository; the public version is exported with `node scripts/exportar-publico.mjs`. Decisions: [`docs/adr/`](docs/adr/). Guides (tools, cloud and sandbox, evidence and forms, infrastructure, folder structure): [`guias/`](guias/).
- `#N` references in comments, tests and documentation (for example `#548`) point to issues in the private development repository, not to this repository's issues.
