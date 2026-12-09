# Changelog

As versões do Forge v2. Cada entrada nomeia o pacote do plano (`PLANO.md`, no repositório privado de desenvolvimento) que a trouxe.

## [2.0.2] - 2026-12-09

A CI do Forge passa em qualquer runner Linux, e o oráculo do `forge aterrar` deixou de dar falsos vermelhos.

- Preparação das stacks na CI: o perfil de stack ganha o campo opcional `ci_acoes`, com as ações oficiais do GitHub e as versões do perfil (emenda à ADR-0020). Python, Ruby e PHP instalam-se por `actions/setup-python`, `ruby/setup-ruby` e `shivammathur/setup-php`, fixadas por SHA no job `prova-stacks`. Antes, os `ci_preparacoes` instalavam pelo apt pacotes com a versão no nome (`python3.12-venv`, `ruby3.2`, `php8.3-cli`), que só existem na Ubuntu 24.04, e a CI falhava no `ubuntu-latest` (26.04). O `evals/prova-stack.mjs` recusa agora esses pacotes. Teste: `node --test evals/testes/ci-acoes.test.mjs`.
- `forge.yml`: o disparo à mão aceita o input `runner` (por exemplo `ubuntu-latest`, para provar fora do runner de `vars.FORGE_RUNNER`), e a corrida dele não cancela a do push no mesmo ramo.
- Oráculo «nada mudou» do `forge aterrar` (#12, #14): compara a árvore sem o `.git` e o estado do git que tem significado (HEAD, refs, `config --local`, hooks ativos, índice por `ls-files -s`, `info/`), e já não os bytes do `.git`, que o próprio git reescreve sozinho (stat do índice, `maintenance.lock`, gc). Testes: `node --test nucleo/testes/aterrar.test.mjs evals/testes/prova-aterrar.test.mjs`.

## [2.0.1] - 2026-12-09

O `forge aterrar` respeita o que o projeto já tem (os defeitos apareceram ao aterrar o Forge num projeto real), e a versão prepara a publicação.

- `AGENTS.md` e `CLAUDE.md` que já existem: o aterrar junta o fluxo do Forge num bloco `<!-- forge:inicio -->` … `<!-- forge:fim -->` no fim. A corrida seguinte só substitui esse bloco, e o texto fora dele fica byte a byte. O `forge init` continua a escrever os ficheiros inteiros quando faltam.
- Hooks do git combinados: o modelo `.githooks/pre-commit` passou a ter o bloco do Forge entre `# forge:inicio` e `# forge:fim`, sem `exec`. Com `forge aterrar --juntar-hooks`, esse bloco entra logo a seguir ao shebang do hook do projeto, porque um hook que acaba em `exit 0` nunca correria um bloco posto no fim. O `forge doctor` aceita um hook do projeto com o bloco atual. Um bloco antigo é substituído, e o pre-commit inteiro da 2.0.0 conta como do Forge. As correções do doctor nunca sugerem um comando que tire o hook do projeto.
- `forge doctor` «hooks do Claude Code»: deixou de dar um falso FAIL quando o `settings.json` do projeto tem os eventos por outra ordem (por exemplo, `SessionStart` primeiro). A junção compara agora evento a evento.
- `.gitignore`: uma linha do modelo que ignoraria ficheiros que o projeto já versiona (por `git ls-files`) não entra. O mapa, o aviso do init e uma nota no doctor dizem qual foi.
- `.claude/settings.json` versionado: os caminhos da máquina que já estavam no ficheiro antes do Forge dão um AVISO, não um FAIL. Um caminho acrescentado depois do Forge continua a dar FAIL (ADR-0014).
- Clone novo: a cópia em uso do portão (`.forge/hooks/portao/`) continua fora do git (ADR-0013), e o lançador usa o `forge/portao/` do checkout enquanto ela falta. O doctor manda correr os comandos do próprio projeto, sem precisar do CLI do Forge: `node forge/hooks-claude.mjs`, `node forge/hooks-git/instalar-hooks.mjs` e a cópia do checkpoint do orquestrador.
- CI do próprio Forge: um PR vindo de um fork corre sempre no `ubuntu-latest`, nunca no runner de `vars.FORGE_RUNNER` (preparação da versão pública; ADR-0007). Teste: `node --test scripts/testes/workflow-forge.test.mjs`.
- Modelos de texto reescritos (mistura D da comparação dos modelos): o `AGENTS.md` segue a orientação oficial, com os princípios e a tabela «Regras e o que as impõe» (cada regra ao lado do teste, hook ou script que a garante; as 5 que são só texto têm as issues `virar-checagem` #15 a #19); os passos do orquestrador passam a `docs/agents/processo-orquestrador.md`, que o `forge init` e o `forge aterrar` instalam; a Ronda 0 (`forge/motor/check-ticket.mjs`) e o registo de entrega E2E passam ao agente `desenvolvedor` (e ao espelho do Codex, gerado de novo). A forma dos princípios e da tabela vem do pstack (MIT, no `NOTICE.md`). Testes: `node --test nucleo/testes/modelos-oraculo.test.mjs` (os 150 trechos e as 36 frases da v2.0.0, 0 em falta), `nucleo/testes/modelos.test.mjs`, `nucleo/testes/aterrar.test.mjs`, `nucleo/testes/init-minimo.test.mjs`.
- As ações do GitHub ficam fixadas por SHA no `forge.yml` e nos workflows modelo; o `suite.yml` modelo tem a mesma guarda de fork.
- O perfil de exemplo do responsável passa a fictício (`perfis/exemplo-responsavel/`).
- `scripts/exportar-publico.mjs`: a árvore pública de uma versão, sem os ficheiros internos (lista de exclusão explícita), num repositório com um commit; recusa conteúdo de negócio pela lista `scripts/termos-de-negocio.json`.
- Licença MIT (`LICENSE`, «Copyright (c) 2026 RenatoWernik»), também no `plugin.json`; os créditos de terceiros continuam no `NOTICE.md`.
- Repositório público: [RenatoWernik/claude-forge](https://github.com/RenatoWernik/claude-forge) (`homepage` e `repository` no `plugin.json`). Projeto da comunidade, não oficial, sem ligação à Anthropic; o plugin e os comandos continuam a chamar-se `forge`.

## [2.0.0] - 2026-12-09

Primeira versão do Forge v2: o método de fábrica de software (Spec Kit + skills do Matt Pocock + Ponytail, um implementador novo por ticket, merge verificado, portão determinístico, CI na nuvem, métricas DORA), instalável num projeto novo ou existente de qualquer stack. Repositório privado e sem licença própria (ADR-0018).

### Instalação e configuração

- `forge.config.json` do projeto e os dois perfis: o do responsável (fora do repositório, `FORGE_RESPONSAVEL` ou `.forge/responsavel.json` na pasta do utilizador) e o de stack, com validador mínimo de JSON Schema e esquemas instalados com o núcleo (P02).
- `forge init` e `forge doctor` mínimos, projeto de rascunho e o teste de instalação na CI; daqui em diante cada pacote prova-se instalado (P03b).
- Instalador completo: proposta do perfil de stack pelo detetor, `--perfil`, `--sim`, `--catalogo`, `--modelo <papel>=<modelo>` (ADR-0017), `sync-hooks`, rótulos do `gh`, ai-memory, plugin e skills; o `forge doctor` confere cada perfil instalado e avisa (sem erro) comandos por preencher, ferramentas fora do PATH, variante desatualizada e formatos por verificar (P21, P21b).
- Camadas de skills e plugins no projeto (a do núcleo e a do responsável), `specify init`, humanizer, corpus do portão (P21b).
- `forge aterrar`: o Forge num repositório existente, com o mapa de verificação (`docs/agents/mapa-de-verificacao.md`) antes de instalar; nunca substitui um ficheiro do projeto e recusa o `--aplicar` enquanto houver conflitos (P22).
- Plugin do Claude Code com as skills `forge-init`, `forge-aterrar` e `forge-doctor`, que só chamam o CLI (ADR-0001; P21, P25).

### Agnóstico à stack (ADR-0020)

- Motor sem linguagem: formatos `codigo`, `tap` e `resumo` declarados no perfil; regra contra o verde falso (contagens não lidas nunca dão verde); o específico de ferramenta passa a ganchos do perfil (P19a).
- Portão e floor-guard sem linguagem, com os dados da stack no perfil (`fasquias`, `portao_dados`); o 4.º verificador, `scripts/verificar-agnostico.mjs`, na CI e no `pre-push`, com a lista de pendentes a só encolher (P19b).
- Perfis só de dados com a lista fechada de ganchos (`nucleo/ganchos.mjs`); catálogo de 11 perfis (`node-ts`, `python`, `go`, `rust`, `jvm`, `dotnet`, `ruby`, `php`, `dart`, `elixir` e `generico`); detetor `nucleo/detetor.mjs` com um corpus de 26 casos e um teste de propriedade de 200 árvores; lista de pendentes do agnóstico a 0 (P19c-1).
- Monorepos: `perfil_stack` em lista `[{ perfil, pasta, variante }]`, carregador único `nucleo/perfis-stack.mjs`, manifesto das suítes e mapa gerados com um grupo por pasta, formato por variante e por conteúdo, compose dos perfis juntos; teste ponta a ponta do `suite.mjs` num monorepo com perfil só de dados (P19c-2).

### Motor

- Checkpoints e retoma pelo `forge.config.json` (P03).
- Suítes afetadas e mapa, com corpus genérico e oráculo sintético (P05).
- Executor com vagas partilhadas pela máquina, em cascata, e ganchos do perfil (P04); robustez do motor provada com os 27 ataques do Forge v1 como testes de falhas injetadas e de propriedade (P04b); recolha das unidades órfãs quando o motor morre, com um lançador por unidade em POSIX (P04c) e pela identidade PID + hora de criação no Windows (P04d).
- Falhas conhecidas pela configuração (uma lista que só encolhe) e flaky genérico (P06).
- Merge verificado numa worktree descartável com as suítes afetadas pela união dos dois lados, cadeado por worktree, complemento Windows seletivo (P10a); retoma, ordem fail-fast, lotes prontos e `--destacado` (P10b); entrada da fila, replay do fail-fast e medida de heurísticas (P11); pilotos `mv-grupo` e `mv-patchid`, desligados (P12, ADR-0015).
- Suíte completa em Node (`suite.mjs`, ADR-0003), preflight do núcleo e do perfil, porta do banco de testes (P14a); limpeza dos ambientes de teste, cache de dependências e guarda de recursos (P14b).

### CI

- CI do próprio Forge no runner `vars.FORGE_RUNNER` (P01, ADR-0007); a suíte falha também quando há testes saltados ou por fazer (`scripts/testes-sem-saltados.mjs`).
- Matriz, resumo, `mv-ci` (despacho direto sobre a branch empurrada) e `suite-ci`, com o workflow modelo `suite.yml` para os projetos (P13); `testes-ci` para os alvos dos implementadores e o aviso do `FORGE_RUNNER` no `forge doctor` (P13b); alvos na forma genérica por dona, sem nada a correr no PC (P13c).

### Portão

- Lançador `portao-forge.mjs`, motor de regras, regras universais e do método, corpus e orçamento de latência (P07, ADR-0013, ADR-0019).
- Floor-guard com os trailers `Limiar-revisto` e `Prompt-revisto`, regra da tabela de achados no push de um lote, fasquias dos lotes (P08).
- Replay sobre os comandos reais, inventário de exemplos, pre-commit de segredos, hooks do git e segredos de teste barrados no push (P09).

### Continuidade e memória

- Vigia de agentes parados pelos efeitos, espera-corrida no SubagentStop, handoff aos 85/90 % de contexto, retoma no SessionStart e batimentos (P16).
- ai-memory por projeto: `forge memoria --plano|--aplicar`, hooks com `--scope project`, sem token, servidor garantido no SessionStart (P17, ADR-0006).

### Processo, guias e observatório

- Modelos de texto: `AGENTS.md` com o fluxo genérico, `CLAUDE.md`, constituição, agentes `desenvolvedor` e `merge` com o espelho do Codex, `compat.json` com as versões lidas (P18, ADR-0016).
- Guias: ferramentas, cloud e sandbox, evidências e formulários, infraestrutura e escala, estrutura de pastas (P23).
- Observatório opcional, desligado por omissão, com guarda de escrita (P24, ADR-0010).

### Fecho do lote, métricas e entrega

- DORA desde o primeiro lote, entrega E2E, contador de achados do fecho e `check-ticket` (P15); a DORA conta os tickets que entram por fast-forward (P15b).
- Entrega em produção por adaptador: `cloud-run` (por omissão), `fly`, `railway`, `render`, `vps` e `outro`; escolha por opção, variável, configuração do projeto ou perfil do responsável; reverter numa falha depois de publicar; DORA de entregas (P20); workflow pelo `ramos.principal` e relatórios com `include-hidden-files` (P20b).
- Perfil completo `web-python-ts` (FastAPI + Next.js + Postgres em Docker) no esquema declarativo, com janelas e prefixo do E2E (P19); projeto exemplo e job `perfil-web-python-ts` real na CI, formatos `pytest` e `playwright` verificados com saídas reais, JUnit do Playwright na raiz e modo lote provado (P19-CI).

### Provas

- Evals sem modelo e o plugin real instalado e testado na CI (P25).
- Matriz de prova por stack: 10 projetos (8 stacks, um monorepo e uma stack desconhecida) pelo fluxo `forge init` → `forge doctor` → lote de 3 tickets; 7 formatos com `verificado: true` a partir de saídas reais (`go-test`, `cargo-test`, `pytest`, `maven`, `dotnet-test`, `rspec`, `phpunit`) (P25b).
- Prova do `forge init`: um lote de 2 tickets pelo fluxo inteiro no job `prova-lote`, com uma NOVA FALHA real de integração corrigida e a DORA conferida por um oráculo fechado (P26a).
- Prova do `forge aterrar` num repositório Go existente, no job `prova-aterrar`: o mapa sem `--aplicar` só acrescenta um ficheiro, o `--aplicar --sim` deixa os ficheiros do projeto byte a byte iguais, os testes originais continuam verdes e um ticket entra no lote pelo merge verificado (P26b).
- README final, este CHANGELOG e o teste `scripts/testes/readme.test.mjs` (cada comando do README existe) (P26c).

### Correções da auditoria e robustez

- Portão: uma crase dentro de aspas duplas já não confunde as regras de deitar fora e de merge em lote; o `forge init` não substitui em silêncio um `.githooks/pre-commit` ou um `core.hooksPath` existentes; o init leva a LICENSE do material adaptado e o humanizer; todo o processo filho lança-se com a janela escondida, com checagem no portão; os achados A2 e M4 da auditoria; campo `janelas` do perfil e exceção de terceiros no verificador agnóstico.
- Testes de tempo por condição com prazo; `mv-grupo` com limpeza garantida.

### Limites conhecidos

- Sem comando `update` para o `forge/` de um projeto.
- Nenhum adaptador de entrega correu contra uma cloud real; os registos de entrega só chegam à DORA com o artefacto descarregado à mão.
- O despacho real pelo `mv-ci`/`testes-ci` num repositório GitHub descartável fica por provar.
- A prova do aterrar não tem um controlo vermelho em Go (a NOVA FALHA está provada no P26a), e há um intermitente conhecido no `aterrar.test` quando a manutenção automática do git corre a meio (o `maintenance.lock` aparece durante o hash da árvore).
- Fora da matriz: Dart/Flutter, Elixir, as variantes pnpm, yarn, bun, uv, poetry e gradle, os formatos `vitest`, `jest` e `bun-test`, e o Windows.
