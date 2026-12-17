# Changelog

As versões do Forge v2. Cada entrada nomeia o pacote do plano (`PLANO.md`, no repositório privado de desenvolvimento) que a trouxe.

## [2.3.3] - 2026-12-17

Higienização da árvore pública, exclusão das listas privadas de termos de negócio e endurecimento do exportador e do verificador de dados pessoais (`T23`).

- **Exportação pública limpa e verificadores (`T23`):** `scripts/exportar-publico.mjs` passa a excluir `scripts/termos-de-negocio.json`, `scripts/verificar-especificos.mjs` e o respetivo teste da árvore pública, adiciona verificação de de-ofuscação, `verificarTexto`, validação de autor *noreply* e verificação da mensagem de *commit*, e usa *fallback* vazio seguro quando a lista privada não existe no repositório público; `scripts/verificar-dados-pessoais.mjs` amplia `segredo-atribuido` para variáveis com prefixos/sufixos; `.github/workflows/forge.yml` e `nucleo/testes/apoio/oraculos-de-texto.mjs` guardam a ausência dos ficheiros privados em público; e referências internas residuais em comentários, testes e `NOTICE.md` foram neutralizadas. Testes: `node --test scripts/testes/exportar-publico.test.mjs scripts/testes/verificar-dados-pessoais.test.mjs scripts/testes/readme.test.mjs`.

## [2.3.2] - 2026-12-16

Endurecimento da seleção de suítes afetadas, portão em comandos remotos, leitura de formatos com códigos ANSI e preparação local de CI (`T22`).

- **`afetadas.mjs`, portão SSH/Codespace, `vitest` ANSI/`falha_id` e `mv-ci.mjs` (`T22`):** `nucleo/motor/afetadas.mjs` passa a ignorar pastas declaradas em `detecao.ignorar` dos perfis e verifica `isFile()` antes de ler ficheiros (evitando `EISDIR` mantendo o núcleo agnóstico); `nucleo/portao/comandos.mjs` e `nucleo/portao/regras/nucleo.mjs` passam a desembrulhar comandos em `gh codespace ssh` e `ssh` e a barrar `pkill -f` amplos preservando caminhos específicos; `nucleo/motor/formatos.mjs` acrescenta `semAnsi()` antes de casar resumos e `perfis/stack/node-ts/perfil.json` declara `falha_id` para `vitest`; e `nucleo/motor/executor.mjs` (`prepararManifesto`) + `nucleo/motor/mv-ci.mjs` preparam o manifesto também antes dos complementos `@windows` e das unidades locais quando `semDependencias(w)` é verdadeiro. Teste: `node --test nucleo/testes/achados-f6-t22.test.mjs`.

## [2.3.1] - 2026-12-16

Timeouts e fecho de ligações `keep-alive` no `ai-memory`, validação posicional estrita em `identidade-agente` (`T21`), resultados reais da Etapa 1 e suporte a GitHub Codespaces.

- **Timeouts, drenagem HTTP e `identidade-agente` (`T21`, `T20#1`):** fecho de ligações `keep-alive` (`connection: 'close'` e `res.body?.cancel?.()`) mais diagnóstico `ETIMEDOUT` em `nucleo/memoria/ai-memory.cjs`, `SUBCOMANDO_TIMEOUT_MS = 30000` em `nucleo/memoria/memoria.mjs`, `MEMORIA_TIMEOUT_MS = 60000` e tratamento de `ETIMEDOUT` no passo `ai-memory` em `bin/forge.mjs`, e rejeição de segundo argumento posicional ou opção desconhecida em `identidade-agente` (`nucleo/motor/risco.mjs`). Teste: `node --test nucleo/testes/memoria-timeout-t21.test.mjs`.
- **Resultados da Etapa 1 e ambiente em nuvem:** publicação dos resultados medidos da Etapa 1 em `docs/resultados-ensaios.md` e `README.md`, e adição de `.devcontainer/devcontainer.json` para desenvolvimento e testes em GitHub Codespaces.

## [2.3.0] - 2026-12-15

Identidade dedicada dos agentes em *worktrees* (`T20`), endurecimento da verificação de risco e E2E (`T17`, `T19`), adaptadores de entrega e desacoplamento do núcleo (`T18`).

- **Identidade dedicada dos agentes em *worktrees* (`T20`, `M5`):** `configurarIdentidadeAgente` e o subcomando `identidade-agente <worktree>` em `nucleo/motor/risco.mjs` (mantendo o módulo *standalone*) configuram `extensions.worktreeConfig true` e `user.name`/`user.email` próprios apenas na *worktree* ligada, recusando colisão com o `revisor` da política; `doctorRisco` em `bin/forge.mjs` diagnostica políticas inválidas ou conflitos de identidade em máquina única; `docs/confiabilidade.md` e os modelos de agentes documentam a preparação da *worktree* e o limite da chave privada Ed25519. Teste: `node --test nucleo/testes/identidade-agente-m5-t20.test.mjs`.
- **Seguimentos de risco, configuração e entrega E2E (`T19`, `T14#1`, `T14#2`, `T17#1`):** `listaImportada` em `nucleo/motor/risco.mjs` suporta declarações `from . import ...` (linha única, aliases, continuação `\`, comentários `#` e blocos multi-linha) e `__init__.<ext>` em `resolveNaArvore`; `problemasDaEntregaE2E` em `nucleo/config.mjs` rejeita *globs* e caminhos mal formados dentro de `entrega_e2e`; `nucleo/motor/entrega-e2e.mjs` uniformiza normalização de caixa e `./` também fora de `casa()`. Teste: `node --test nucleo/testes/seguimentos-t14-t17-t19.test.mjs`.
- **Adaptadores de primeira publicação, desacoplamento e PT-PT (`T18`, `M15`, `B3`, `B4`):** suporte seguro a `@ausente` na primeira publicação em `vps`, `fly`, `railway` e `render` mantendo comportamento *fail-closed* para erros de CLI ou ambiente; desacoplamento de `VERCEL_*`/`interface.sh` do núcleo movido para `entrega.interface` no perfil `web-python-ts` (`ADR-0020`); consistência PT-PT em mensagens e guias. Teste: `node --test nucleo/testes/entrega-m15-b3-b4-t18.test.mjs`.
- **Herança da principal, portão autônomo no push e seguimentos (`T17`, `M4`, `B2`, `T14#3`, `T15#1`):** exclusão justa da herança legítima da principal via `merge-tree --write-tree` + `diff` com fallback fechado em `risco.mjs`; regra autônoma `risco-push.mjs` no portão (inclusive a partir de subpastas); `semAutor` exigindo autor e *committer* preenchidos; `IMPORTA_MOD_REL` agnóstico. Teste: `node --test nucleo/testes/hardening-m4-b2-t17.test.mjs`.

## [2.2.2] - 2026-12-15

Endurecimento da verificação de risco e E2E (`T14`, `T15`, `T16`), documentação empírica dos ensaios e diagrama atualizado (`F1`).

- **Endurecimento de risco e E2E (`T14`, `T15`):** normalização de caminhos insensível a caixa, barras repetidas e `./` em `nucleo/motor/risco.mjs` e `nucleo/motor/entrega-e2e.mjs` (`M1`), rejeição de *globs* mal formados na política (`M2`), `apoios` lidos apenas do destino (`M7`), recusa incondicional de clone raso em `verificar()` (`M11`), checagem de autoria por *committer* além de autor (`B1`), validação de `forge/suites.json` contra o destino para `prova_local` (`M6`) e proteção de apoios transitivos importados por `testes_aceitacao` mantendo `risco.mjs` *standalone* (`M9`). Testes: `node --test nucleo/testes/hardening-risco-e2e-t14.test.mjs nucleo/testes/hardening-m6-m9-t15.test.mjs`.
- **Conflito no lote, concorrência da CI e token de interface (`T16`):** `nucleo/motor/pre-entrega.mjs` antecipa o bloqueio de separação entre código crítico e teste protegido antes da integração no lote (`M10`), `modelos/.github/workflows/suite.yml` isola execuções `workflow_call` com `-call-<run_id>` para não cancelar corridas da principal (`B5`), e `perfis/stack/web-python-ts/entrega/interface.sh` lê `VERCEL_TOKEN` via ambiente sem passá-lo em `--token` (`B6`). Testes: `node --test nucleo/testes/hardening-m10-b5-b6-t16.test.mjs nucleo/testes/workflow-suite.test.mjs perfis/stack/web-python-ts/testes/entrega.test.mjs`.
- **Documentação, descrições e diagrama (`F1`):** descrições atualizadas nos manifestos e no `README.md`, diagrama `docs/diagrama/forge.json` e SVGs regenerados cobrindo Antigravity, `forge fila`, `forge pre-entrega`, `prova-e2e.mjs` e `risco.mjs`, e publicação de `docs/resultados-ensaios.md` com os resultados medidos com vs sem Forge e os respetivos limites.

## [2.2.1] - 2026-12-14

Correção da guarda de entrada de CLI/scripts quando invocados através de junções no Windows ou symlinks (`nucleo/principal.mjs`, `bin/` e `nucleo/`).

- **Guarda `ehPrincipal()` (`nucleo/principal.mjs`):** o loader ESM do Node resolve `import.meta.url` para o `realpath` canónico, enquanto `process.argv[1]` mantém o caminho original com a junção (por exemplo na instalação de plugins em Windows). Antes, a comparação direta devolvia falso e o `bin/forge.mjs` saía com código 0 sem executar `main()`. Agora os 52 pontos de entrada de `bin/` e `nucleo/` usam `ehPrincipal(import.meta.url)` com desempate por `realpathSync.native()`. Teste e oráculo fechado: `node --test nucleo/testes/principal.test.mjs`.

## [2.2.0] - 2026-12-14

Confiabilidade da verificação, prova E2E, suporte nativo a Antigravity/Gemini e controlos do portão e do executor (`T5a`, `T5b`, `T6`, `T8`, `T9`, `T10`, `T11`, `T12`, `T13`, `M3`, `M13`).

- **Suporte nativo a Antigravity/Gemini (`T11`, ADR-0021):** manifesto `.antigravity-plugin/plugin.json`, adaptador `PreToolUse` `nucleo/portao/portao-agy.mjs`, gestor `nucleo/hooks-agy.mjs` para `.agents/hooks.json`, modelo `modelos/GEMINI.md`, integração em `forge init`, `forge aterrar`, `forge doctor` e `forge sync-hooks`, e `skills/` adaptadas para Claude Code e Antigravity. Testes: `node --test nucleo/testes/hooks-agy.test.mjs nucleo/testes/portao-agy.test.mjs`.
- **Verificação independente de ações críticas e raiz de confiança (`T5a`, `T5b`):** assinatura Ed25519 vinculada à chave do destino em `forge.risco.json` (`bin/assinar.mjs`), núcleo do verificador crítico por construção, `ci_run` obrigatório em cenários críticos, regra `raiz-de-confianca` no portão a barrar forja local, gravação e verificação de vereditos via `git notes` (`refs/notes/forge-vereditos`) e modelo `.github/workflows/risco.yml` (`node base/forge/motor/risco.mjs verificar`). Testes: `node --test nucleo/testes/risco.test.mjs nucleo/testes/t5b-raiz-ci.test.mjs nucleo/testes/portao-raiz-de-confianca.test.mjs`.
- **Provas E2E, `forge update` e guardas de risco (`T13`, `M12`, `M13`, `M14`):** `forge update` passa a tolerar diferenças apenas de fim de linha (`CRLF`/`LF`) em ficheiros do núcleo (`nucleo/testes/atualizar.test.mjs`), `nucleo/motor/prova-e2e.mjs` permite uma segunda prova E2E limpa no mesmo ticket sem `EEXIST` em `.git/forge/provas-e2e/<id>.json` (`nucleo/testes/prova-e2e-m12.test.mjs`), e 14 guardas de mutação cobrem `risco.mjs` (`nucleo/testes/risco-guardas-m14.test.mjs`).
- **Intermitentes, árvore limpa e pré-existente por unidade (`T6`, `T9`):** regra única para testes intermitentes com repetição em árvore limpa preservando dependências instaladas pelo `prepara`, bloco inteiro no `pytest`, escape `\uXXXX` em títulos `tap`, uma issue `flaky` por `id` na `CARGA` de múltiplas unidades, e classificação de falha pré-existente apenas por reprodução na mesma unidade (`nucleo/motor/merge-verificado.mjs`).
- **Portão de consumidores, `--continuar` no executor e modelo por rota (`T8`, `T10`, `T12`):** portão passa a exigir a frase de verificação dos consumidores ao lançar o implementador (`Agent`/`invoke_subagent`), `executor.mjs --continuar` reabre testes marcados como `erro` por arrasto de morte do motor, e `forge.config.json` ganha suporte opt-in a `modelos_por_rota` (`modeloParaRota()`). Testes: `node --test nucleo/testes/portao-frase-consumidores.test.mjs nucleo/testes/executor-robustez-morte.test.mjs nucleo/testes/modelos-por-rota.test.mjs`.

## [2.1.0] - 2026-12-10

Quatro alavancas contra o retrabalho do merge verificado, medidas num projeto real num dia de 25 recusas: o implementador corrigia uma recusa em ~16 min (mediana), mas da recusa ao verde iam 3 h 05, porque a espera estava na fila e não no código. Todas são código, com os casos de origem nos testes.

- **Fila de merges (L1):** `forge fila poe <ramo> <lote>`, `forge fila corre [--uma]` e `forge fila estado` (`nucleo/motor/fila.mjs`). Um só corredor por repositório e um merge de cada vez, pelo merge verificado com `--aplicar`, e o lote empurrado quando fica verde. Um ticket recusado volta à fila sozinho quando o ramo dele recebe um commit novo. Depois de cada avanço da principal, o corredor junta-a em cada lote aberto, pelo mesmo merge verificado. O estado fica em `.forge/fila/estado.json` (escrita atómica), o log em `.forge/fila/fila.log` (UTF-8), e um item de um corredor morto volta à espera. Antes de cada merge correm as checagens baratas do pre-entrega: o que falha é recusado em segundos e a fila passa ao seguinte. A principal nunca é empurrada; em modo direto a fila não se usa. Teste: `node --test nucleo/testes/fila.test.mjs`.
- **Pré-entrega (L2):** `forge pre-entrega <ramo> <lote>` (`nucleo/motor/pre-entrega.mjs`) lista de uma vez, sem correr suítes, as recusas que o merge verificado daria: a principal por juntar no lote, o floor-guard, o registo de entrega (com o `ci_run` anterior ao código que mudou), a ponta do lote por juntar, o conflito (`git merge-tree`, git ≥ 2.38) e as numerações repetidas. As numerações vêm de `pre_entrega.numeracoes` no `forge.config.json` (por omissão, as decisões `## D-<n>` do `docs/agents/decisoes.md`; uma regra com `pasta` lê o número no nome dos ficheiros, por exemplo as migrações) e conferem-se contra o destino, a principal e todos os lotes abertos. O agente `desenvolvedor` (Claude Code e Codex) só entrega com saída 0. O merge verificado corre as mesmas checagens primeiro, todas de uma vez, sem a ponta do lote (o lote avança enquanto o ticket espera na fila) e sem o merge-tree (o conflito continua a sair 1, com a prova); o `--grupo` confere as numerações à entrada. Teste: `node --test nucleo/testes/pre-entrega.test.mjs` (os 11 casos de origem e as colisões).
- **Suítes afetadas (L3):** o registo de entrega `<entrega_e2e.pasta>/<ticket>.json` (com `entrega_e2e.ligado`) já não liga todas as suítes: conta como uma pasta neutra. No caso de origem, um diff só de scripts mais o registo corria as 35 suítes em vez de 1 ou 2 (~1 300 min de CI em 5 corridas). Teste: `node --test nucleo/testes/afetadas-entrega-744.test.mjs`.
- **Complemento Windows (L4):** o complemento `<x>@windows` do merge verificado repete isolados, até 2 vezes, os seus testes vermelhos antes de os dar como falha, em qualquer formato que se isole (tap, ou um formato do perfil com o gancho `isolar`). Um teste que passa na repetição é FLAKY (issue `flaky`, linha `INTERMITENTE`), nunca NOVA FALHA; o que falha nas 3 tentativas continua vermelho. `FORGE_REPETIR=0` desliga, como no executor. No caso de origem foram 74 min de recusas falsas, cada uma por um teste que depois passou isolado. Teste: `node --test nucleo/testes/complemento-repetir-745.test.mjs`.

## [2.0.3] - 2026-12-09

O `forge aterrar` é idempotente: uma 2.ª corrida num projeto onde o Forge já está não muda nada (os defeitos apareceram ao reaplicar o Forge num projeto real).

- Idempotência (#21): `aterrar --aplicar` duas vezes deixa a mesma árvore (ficheiros e estado do git), com ou sem `AGENTS.md` do projeto e com um pre-commit do projeto junto pelo `--juntar-hooks`. O mapa de verificação reescreve-se no fim do `--aplicar` com o projeto já instalado, e o passo «modelos de texto» do mapa só planeia o bloco para os ficheiros a que o `--aplicar` o juntaria (antes, planeava-o também para o `AGENTS.md` que o próprio Forge escrevera inteiro). O `AGENTS.md` e o `CLAUDE.md` escritos inteiros pelo Forge levam na última linha a marca `<!-- forge: ficheiro escrito inteiro pelo Forge; … -->`: com ela, o aterrar deixa o ficheiro como está, mesmo editado pelo projeto (nunca lhe junta o bloco, nunca apaga a edição). Os escritos pela 2.0.0–2.0.2, sem a marca, contam como do Forge enquanto forem iguais ao modelo renderizado. Teste: `node --test nucleo/testes/aterrar-idempotente.test.mjs`.
- `--juntar-hooks` (#20): a saída diz o que fez (o bloco do Forge entrou no `.githooks/pre-commit` do projeto, a seguir ao shebang) e já não diz que guardou uma cópia em `.githooks/pre-commit.antes-do-forge`, que nesse caminho não existe. Teste: cada caminho citado nas mensagens do aterrar e do doctor existe depois da corrida, com `--juntar-hooks` e com `--forcar-hooks` (`node --test nucleo/testes/aterrar-respeita.test.mjs`).
- Portão, regra nova `principal-so-orquestrador` (#18, emenda à ADR-0013): dentro de um subagente ou teammate (a entrada do hook traz `agent_id`; o `agent_type` sozinho não conta, porque também vem numa sessão com `--agent`) barra o `git commit` com o HEAD no principal e o `git push` para o principal (refspec, `HEAD`, push solto, `--all`, `--mirror`, `--delete`), em Bash e PowerShell, também embrulhado. A sessão principal passa. Limite: um push de um processo à parte (terminal, outro `claude -p`, Codex) não traz `agent_id`. O corpus do portão ganha os campos `entrada`, `ramo`, `so_regra` e `{principal}`. Teste: `node --test nucleo/testes/portao-principal.test.mjs`.
- Achados da revisão do README, cada um com o teste que o apanhava antes da correção:
  - `forge doctor <pasta> --catalogo <pasta>`, que o uso e o README ofereciam, saía 2. Passa a funcionar: o detetor que confere a variante de cada perfil recebe esse catálogo antes do do Forge, como no `init`. Teste: `node --test nucleo/testes/doctor.test.mjs`.
  - Texto de uso e parsers: o uso do `forge.mjs` não tinha o `--nome` do `aterrar`, e o bloco «Pelo CLI» do README não tinha o `--nome`, o `--catalogo` e o `--forcar-hooks` dele. Um teste confere, para cada subcomando e cada texto de uso (o do `forge.mjs`, o do `aterrar`, o do `memoria` e o do README), que o uso nomeia exatamente as opções que o parser aceita. Teste: `node --test nucleo/testes/cli-uso.test.mjs`.
  - As correções do `init` (núcleo de outra versão) e do `doctor` (núcleo alterado) mandavam correr `forge update`, que não existe. Agora dizem o caminho real: apagar `forge/` e correr o `forge init` desta versão, perdendo as alterações locais em `forge/`. O mesmo teste confere que cada `forge <comando>` das fontes é um comando do CLI, e o `init-minimo` segue a correção e chega a um núcleo bom. Testes: `node --test nucleo/testes/cli-uso.test.mjs nucleo/testes/init-minimo.test.mjs`.
  - Entrega: o `reverter` do adaptador `render` nunca corria, porque o motor só reverte para a imagem anterior e só o `atual` a escreve. O `render` passa a marcar no registo a etiqueta `producao` da imagem publicada, como o `railway`, e o `atual` lê-a. O contrato recusa agora um `reverter` que usa `$FORGE_ENTREGA_ANTERIOR` sem `atual`. O `outro` é um esqueleto e não tinha o defeito: o `atual` continua opcional, e a descrição diz quando é preciso. Nenhum adaptador foi corrido contra a cloud real (`verificado: false`). Teste: `node --test nucleo/testes/adaptadores.test.mjs`.
  - `docs/agents/processo-orquestrador.md` mandava fazer com `--aplicar` todo o merge verificado, incluindo lote → principal, que o script recusa. A secção passa a ter um comando por direção: lote → principal é um ensaio sem `--aplicar`, e o merge no principal é do orquestrador. Um teste passa cada invocação citada nos modelos, em cada direção que a linha lhe dá, pelo parser e pelas recusas do próprio script (`recusaDaCombinacao`, exportada). Teste: `node --test nucleo/testes/modelos.test.mjs`.
  - O modelo da constituição punha o `speckit-converge` depois da suíte completa, no princípio VI e no «Fluxo de trabalho». Agora segue a ordem do `AGENTS.md`: `code-review` + `ponytail-review` + `speckit-converge`, depois o implementador dos achados e a suíte. Um teste confere a ordem em cada modelo que descreve o fecho. Teste: `node --test nucleo/testes/modelos.test.mjs`.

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
