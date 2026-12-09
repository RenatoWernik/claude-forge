# Forge v2

O Forge é uma fábrica de software para o Claude Code (e para o Codex). Instala num projeto um método de trabalho completo e leva-o da ideia à produção:

ideia → grilling → spec (Spec Kit) → tickets em grafo de bloqueios → um implementador novo por ticket → merge verificado → CI → fecho do lote → produção.

Funciona com qualquer stack. Num projeto novo entra com `forge init`; num repositório que já existe, com `forge aterrar`. Um detetor lê o projeto e propõe o perfil de stack, e nada é escrito sem a tua confirmação.

**Estado: v2.0.1.** Licença MIT ([`LICENSE`](LICENSE)); os créditos do material de terceiros estão no [`NOTICE.md`](NOTICE.md). Repositório público: [RenatoWernik/claude-forge](https://github.com/RenatoWernik/claude-forge), exportado do repositório privado de desenvolvimento com um histórico novo e limpo (ADR-0018). As novidades de cada versão estão no [`CHANGELOG.md`](CHANGELOG.md).

> Projeto da comunidade, não oficial, sem ligação à Anthropic. «Claude» e «Claude Code» são marcas da Anthropic; o Forge é um plugin feito por um utilizador.

## O que o Forge instala

O núcleo é copiado para `forge/` dentro do projeto (ADR-0002). É só Node com a biblioteca padrão e nunca nomeia uma linguagem: o que é de uma stack vem do perfil. Tem cinco partes:

| Parte | O que faz | Exemplos (caminho no projeto) |
|---|---|---|
| Processo | `AGENTS.md`, `CLAUDE.md`, constituição, agentes `desenvolvedor` e `merge` (espelhados para o Codex), decisões e velocidade em `docs/agents/` | gerados de [`modelos/`](modelos/) |
| Motor | executor com vagas partilhadas pela máquina, suítes afetadas, merge verificado numa worktree descartável, lotes, falhas conhecidas, flaky, suíte completa, despacho para a CI | `forge/motor/executor.mjs`, `forge/motor/merge-verificado.mjs`, `forge/motor/suite.mjs` |
| Portão | hook PreToolUse com as regras universais e as do método, floor-guard com os trailers `Limiar-revisto` e `Prompt-revisto`, pre-commit de segredos, replay sobre os comandos reais | `forge/portao/portao-forge.mjs`, `forge/hooks-git/segredos-no-commit.mjs` |
| Continuidade | checkpoints por agente, handoff aos 85–90 % de contexto, retoma numa sessão nova, vigia de agentes parados, ai-memory por projeto | `forge/continuidade/checkpoint.mjs`, `forge/continuidade/vigia-parados.mjs` |
| Métricas | DORA desde o primeiro lote, contador de achados do fecho, `check-ticket` antes de entregar | `forge/motor/dora.mjs`, `forge/motor/fecho-achados.mjs`, `forge/motor/check-ticket.mjs` |

Há ainda um observatório opcional, desligado por omissão: uma sessão só de leitura que observa as corridas e propõe casos para o portão ([`observatorio/`](observatorio/), ADR-0010).

O que acontece em cada fase do fluxo (spec, tickets, implementação, merge, fecho do lote, entrega) está no `AGENTS.md` que o `forge init` escreve no projeto, a partir de [`modelos/AGENTS.md`](modelos/AGENTS.md).

## Requisitos

- Node ≥ 22, git e o Claude Code (o Codex também serve: os agentes são espelhados).
- O `gh` autenticado para as issues, os rótulos e a CI. A conta vem do perfil do responsável.
- As ferramentas da tua stack (por exemplo `go`, `cargo` ou `mvn`). O `forge doctor` avisa as que faltam no PATH.
- O Docker só quando o perfil o pede (o `web-python-ts` usa-o para o banco de testes).

## Instalar

### Como plugin do Claude Code (ADR-0001)

```
claude plugin marketplace add RenatoWernik/claude-forge   # ou a pasta de um clone
claude plugin install forge@forge --scope user
```

O plugin traz três skills, e cada uma só chama o CLI:

- `/forge:forge-init` instala o Forge no projeto atual;
- `/forge:forge-aterrar` põe-no num repositório que já existe;
- `/forge:forge-doctor` confere a instalação e, com o teu sim, reescreve os hooks.

### Pelo CLI

O CLI é o `bin/forge.mjs`. Não há binário global: neste README, `forge <comando>` quer dizer `node <pasta do Forge>/bin/forge.mjs <comando>`.

```
node bin/forge.mjs init <pasta> [--nome <nome>] [--perfil <nome>[@<pasta>]] [--sim] [--modelo <papel>=<modelo>] [--catalogo <pasta>] [--forcar-hooks]
node bin/forge.mjs aterrar <pasta> [--aplicar] [--sim] [--perfil <nome>[@<pasta>]] [--modelo <papel>=<modelo>] [--transcricoes <pasta>] [--juntar-hooks]
node bin/forge.mjs doctor <pasta> [--catalogo <pasta>]
node bin/forge.mjs sync-hooks <pasta>
node bin/forge.mjs memoria --plano
node bin/forge.mjs memoria --aplicar --raiz <pasta>
```

Saídas: 0 feito (os avisos não mudam a saída); 1 algo em falta, um conflito ou um erro, sempre com a correção; 2 uso errado ou proposta por confirmar.

## Os dois modos de entrada

**Projeto novo: `forge init <pasta>`.** Sem `forge.config.json`, o init mostra primeiro a proposta: o perfil de stack que o detetor encontrou e um modelo por papel (ADR-0017). Só escreve depois de um «s» no terminal ou com `--sim`. Sem terminal e sem `--sim`, sai 2 e imprime a proposta. Para mudar a proposta usa `--perfil <nome>[@<pasta>]` (repetível, um por pasta num monorepo) e `--modelo <papel>=<modelo>` (papéis: orquestrador, implementador, merge, revisores). Os passos têm «Pular se», por isso uma corrida interrompida retoma, e a segunda corrida não muda nenhum ficheiro. Um `forge/` de outra versão nunca é sobrescrito.

**Projeto existente: `forge aterrar <pasta>`.** Sem `--aplicar`, só escreve `docs/agents/mapa-de-verificacao.md`. O mapa diz o que o projeto já tem (stack, testes, CI, hooks), o que falta, o que se instala e por que ordem, os conflitos e os casos propostos para o portão (com `--transcricoes <pasta>`, lidos das transcrições do Claude Code). O aterrar nunca substitui um ficheiro do projeto: enquanto houver um conflito, o `--aplicar` recusa sem instalar nada. Resolvidos os conflitos, `--aplicar --sim` instala. Ao que o projeto já tem, o Forge só junta o que é dele, entre marcas:
- o `AGENTS.md` e o `CLAUDE.md` recebem o fluxo do Forge num bloco `<!-- forge:inicio -->` … `<!-- forge:fim -->` no fim. A corrida seguinte só substitui esse bloco, e o texto fora dele fica byte a byte.
- com `--juntar-hooks`, o `.githooks/pre-commit` do projeto (um script sh) recebe o bloco do Forge (`# forge:inicio` … `# forge:fim`) logo a seguir ao shebang. O resto do hook fica como estava, e o `forge doctor` aceita-o.
- uma linha do `.gitignore` do Forge que ignoraria ficheiros que o projeto já versiona não entra. O mapa e o doctor dizem qual foi.

Num clone novo, o que fica fora do git (o `core.hooksPath` e a cópia em uso do portão) repõe-se com `node forge/hooks-git/instalar-hooks.mjs` e `node forge/hooks-claude.mjs`, que é o que o doctor manda correr. Até lá, o portão usa o `forge/portao/` do checkout.

Nos dois casos acaba-se com `forge doctor <pasta>`, que imprime uma linha `ok`, `FAIL` ou `AVISO` por item, cada uma com a correção.

## O detetor e os perfis de stack

Um perfil de stack é uma pasta de dados em [`perfis/stack/`](perfis/stack/) (ADR-0004, ADR-0020): `perfil.json` com os comandos por variante, os formatos de saída dos testes, a deteção, as fasquias do floor-guard, os dados do portão e as preparações da CI, mais o `suites.json` e o `mapa-suites.json` modelo. Código só entra pelos ganchos de uma lista fechada (`nucleo/ganchos.mjs`). O verificador `verificar-agnostico` garante que o núcleo nunca nomeia uma linguagem.

O detetor (`forge/detetor.mjs`) percorre as pastas até 4 níveis abaixo da raiz, salta o que o `.gitignore` e os perfis mandam ignorar e devolve um perfil por pasta com a variante e os avisos. Nunca escreve e dá sempre a mesma resposta. Um monorepo fica com uma lista `perfil_stack` no `forge.config.json`, e o manifesto das suítes e o mapa ganham um grupo por pasta.

O catálogo tem 11 perfis base (10 ecossistemas e o `generico`) e um perfil completo:

| Perfil | Variantes que o detetor reconhece |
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
| `generico` | qualquer projeto que o detetor não reconheça: os comandos ficam por preencher, o `forge doctor` avisa e o executor sai 2 com a correção até estarem preenchidos |
| `web-python-ts` | o perfil completo: FastAPI + Next.js + Postgres em Docker, com o servidor do E2E, o leitor do flaky do Playwright, o portão de Python e de TypeScript e a entrega em produção |

Os perfis base trazem os testes e a CI. O E2E, o seletor fino das suítes e a entrega só existem completos no `web-python-ts`.

## A matriz de prova

Cada formato de saída de testes só passa a `verificado: true` quando há uma saída real versionada que o prova (em `perfis/stack/<perfil>/saidas/`). A CI corre quatro provas:

- **`prova-stacks`**: 10 projetos mínimos em [`exemplos/stacks/`](exemplos/stacks/), cada um pelo fluxo `forge init --sim` → `forge doctor` → um lote de prova com 3 tickets. Os tickets t1 e t2 entram pelo merge verificado com as contagens exatas do executor. O t3 traz um teste que falha e tem de ser recusado como NOVA FALHA. Depois vêm o fecho e o ensaio lote → principal.

  | Projeto | Formato | Verificado |
  |---|---|---|
  | `node-ts` (npm) | `tap` (do núcleo) | sim |
  | `python` (pip) | `pytest` | sim |
  | `go` | `go-test` | sim |
  | `rust` | `cargo-test` | sim |
  | `jvm` (maven) | `maven` | sim |
  | `dotnet` | `dotnet-test` | sim |
  | `ruby` | `rspec` | sim |
  | `php` | `phpunit` | sim |
  | `monorepo` (`go` em `api/` + `node-ts` em `web/`) | um perfil por pasta | sim |
  | `desconhecida` | `generico` | o doctor sai 0 com os avisos e o executor sai 2 |

- **`perfil-web-python-ts`**: o [`exemplos/projeto-minimo-web`](exemplos/projeto-minimo-web/) com pytest, Next.js e Playwright reais, mais a paridade entre o JUnit e as contagens do executor. Daqui saem os formatos `pytest` e `playwright` verificados.
- **`prova-lote`**: um projeto novo pelo fluxo inteiro, com uma spec, dois tickets em paralelo, uma NOVA FALHA real de integração corrigida pelo implementador, o fecho do lote, o merge na principal e a DORA conferida por um oráculo fechado. Os papéis de modelo são simulados, sem chamadas pagas; os scripts do Forge correm todos a sério.
- **`prova-aterrar`**: um repositório Go que já existe, com história própria, CI própria e testes ([`evals/prova-aterrar/`](evals/prova-aterrar/)). O `forge aterrar` sem `--aplicar` só acrescenta o mapa de verificação (o hash da árvore inteira confirma-o). Com `--aplicar --sim`, os ficheiros versionados do projeto ficam byte a byte iguais, o `forge doctor` sai 0 e os testes originais continuam verdes. Depois, um ticket entra no lote pelo merge verificado, com os comandos dos agentes a passar pelo portão.

Fora da matriz (só reconhecidos pelo detetor): Dart/Flutter, Elixir e as variantes pnpm, yarn, bun, uv, poetry e gradle. Os formatos `vitest`, `jest` e `bun-test` estão declarados mas continuam `verificado: false`. A matriz corre só em Linux; o Windows tem o job `instalacao-windows`, que confere a instalação.

## CI e o runner (Ubicloud)

O workflow do Forge ([`.github/workflows/forge.yml`](.github/workflows/forge.yml)) e o `suite.yml` que o `forge init` instala no projeto correm no runner da variável do repositório `FORGE_RUNNER`, com `ubuntu-latest` como recurso (ADR-0007). Para correr na Ubicloud, instala a app da Ubicloud na conta ou na organização do GitHub e define a variável:

```
gh variable set FORGE_RUNNER --body ubicloud-standard-2
```

O `forge doctor` avisa quando o repositório é privado e a variável não existe. O despacho de uma corrida para a CI fica a cargo do motor (`forge/motor/mv-ci.mjs` no merge verificado, `forge/motor/testes-ci.mjs` para os alvos de um implementador). Assim, os testes pesados correm na CI e o PC fica para o ciclo curto.

A CI do próprio Forge corre `node scripts/testes-sem-saltados.mjs`, que falha também quando há testes saltados ou por fazer, e os 4 verificadores do repositório (ver abaixo). Um PR vindo de um fork corre sempre no `ubuntu-latest`, nunca no runner de `FORGE_RUNNER`, e sem segredos (`pull_request`, permissões só de leitura).

## O que é de cada utilizador

As preferências de quem manda no projeto ficam num perfil do responsável, fora do núcleo e fora do repositório do projeto (ADR-0005). O ficheiro é o do caminho em `FORGE_RESPONSAVEL`, se a variável existir, ou `.forge/responsavel.json` na pasta do utilizador; sem nenhum dos dois, vale o padrão neutro. O perfil guarda a língua das explicações, as perguntas por formulário ou no chat, o disco das instalações, as portas proibidas, as pastas de cache e de validação, a conta do `gh`, o runner da CI, o teto de prova, o kit do portão, o número máximo de trabalhos pesados e as camadas de skills e plugins (ADR-0011). O [`perfis/exemplo-responsavel/`](perfis/exemplo-responsavel/) mostra um perfil fictício com todos os campos e é a única pasta do Forge com caminhos de máquina.

**Adaptadores de entrega por utilizador** (ADR-0009). A entrega em produção corre por um adaptador. O Forge traz seis em `nucleo/entrega/adaptadores/`: `cloud-run` (por omissão), `fly`, `railway`, `render`, `vps` e `outro` (um esqueleto com os comandos por preencher). A escolha segue esta ordem: `--adaptador`, depois `FORGE_ENTREGA_ADAPTADOR` (que o workflow gerado fixa), depois `entrega.adaptador` no `forge.config.json`, depois `entrega.adaptador` no perfil do responsável, e por fim `cloud-run`. Um adaptador do projeto em `entrega/adaptadores/<nome>/` ganha ao do Forge. A entrega só corre com `FORGE_ENTREGA_ATIVA=1`; uma falha depois de publicar reverte para a imagem anterior, e cada entrega fica registada para a DORA.

## Privacidade

- Nada global: o Forge nunca instala nada global nem cria tarefas agendadas. O que é da máquina fica em `.claude/settings.local.json` e em `.forge/`, que o git ignora (ADR-0014). O `.claude/settings.json` versionado só usa `${CLAUDE_PROJECT_DIR}`.
- O ai-memory é por projeto, com pasta e porta próprias, num servidor em loopback e sem token, por isso nenhum token fica em ficheiros (ADR-0006).
- O pre-commit recusa segredos no commit, e o portão barra no push os segredos de teste.
- O perfil do responsável (nome, contas, caminhos) nunca entra no repositório do projeto.
- Na CI, os evals correm sem modelo e as provas simulam os papéis de modelo: 0 chamadas pagas.
- Neste repositório, o `verificar-dados-pessoais` corre na CI e no `pre-push` e recusa e-mails, ids de contas, segredos e caminhos da máquina, também nas mensagens dos commits; o `pre-push` recusa ainda um autor sem o e-mail noreply do GitHub.

## O que a v2.0 não faz

- Não há `update`: atualizar o `forge/` de um projeto para outra versão ainda não tem comando, e o init recusa sobrescrever um núcleo de outra versão.
- Perfis completos (E2E, seletor fino, entrega) só para o `web-python-ts`. Os outros perfis trazem testes e CI.
- Nenhum adaptador de entrega correu ainda contra uma cloud real (todos `verificado: false`; o doctor avisa). Os registos de entrega só chegam à DORA com o artefacto da CI descarregado à mão.
- O despacho real pelo `mv-ci` e pelo `testes-ci` num repositório GitHub descartável ainda não foi provado; a prova do lote corre o executor no próprio runner.
- O processo v3, o gauntlet, o crítico e o tester ficam no Forge v1.
- Não há JUnit XML genérico, níveis leve/completo da instalação, nem o Windows na matriz.
- A documentação, as mensagens e os modelos estão em português; o inglês fica para depois (ADR-0012).

## Para quem trabalha neste repositório

- Ativa os hooks do git uma vez por clone: `git config core.hooksPath .githooks`. O `pre-push` corre o verificador de dados pessoais e o agnóstico.
- Testes: `node scripts/testes-sem-saltados.mjs` (Node ≥ 22, só a biblioteca padrão; 0 falhados e 0 saltados). Um ficheiro de cada vez: `node --test <ficheiro>`.
- Os 4 verificadores têm de sair limpos:
  - `node scripts/verificar-dados-pessoais.mjs`: nada de e-mails, ids de contas, segredos ou caminhos da máquina (só em `perfis/exemplo-responsavel/`);
  - `node scripts/verificar-especificos.mjs`: nada do negócio do projeto de origem, só o mecanismo;
  - `node scripts/verificar-notice.mjs`: material de terceiros sempre declarado no [`NOTICE.md`](NOTICE.md);
  - `node scripts/verificar-agnostico.mjs`: o núcleo nunca nomeia uma linguagem. A lista de pendentes ([`scripts/agnostico-pendentes.json`](scripts/agnostico-pendentes.json)) está vazia e só pode encolher.
- Um teste que passe a falhar, a ser saltado ou a ter a fasquia baixada precisa de um commit com o trailer `Limiar-revisto`, que o floor-guard confere.
- Limite aceite do portão: uma worktree sem `.forge/hooks/` corre as regras do portão do próprio ramo (as do checkout dela), não as da `main`.
- O plano, os pacotes e o «como ficou» de cada um (`PLANO.md`) e o que se portou de onde (`docs/tabela-de-ambito.md`) ficam só no repositório privado de desenvolvimento; a versão pública exporta-se com `node scripts/exportar-publico.mjs`. As decisões: [`docs/adr/`](docs/adr/). Os guias (ferramentas, cloud e sandbox, evidências e formulários, infraestrutura, estrutura de pastas): [`guias/`](guias/).
- As referências `#N` nos comentários, nos testes e na documentação (ex.: `#548`) apontam para issues do repositório privado de desenvolvimento, não para as issues deste repositório.
