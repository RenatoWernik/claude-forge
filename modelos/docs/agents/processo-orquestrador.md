# Processo do orquestrador: código, merge e fecho do lote

Detalhe dos passos 4 a 6 do `AGENTS.md` («Orquestrador»). As saídas de cada comando estão na tabela «Comandos do Forge e as suas saídas» do `AGENTS.md`.

## 4. Orquestração do código (skill `implement-spec`, à letra)
- Um ramo de integração por lote (`{{config:ramos.prefixo_lote}}<nome>`, a partir de `{{config:ramos.principal}}`); draft PR para `{{config:ramos.principal}}` depois do 1.º merge.
- Exploração opcional por um subagente, com as notas fora do repositório.
- Um subagente implementador novo por ticket da fronteira, em worktree própria sobre o ramo de integração, em segundo plano. A comunicação faz-se por ponteiros (spec, tickets, commits), não pela conversa.
- O subagente de merge (agente `merge`) junta cada ticket no ramo de integração, e a fronteira nova lança mais implementadores.

### Merge verificado
Todo o merge passa pelo merge verificado, com o comando da direção:

| Direção | Comando |
|---|---|
| ticket → lote, lote → lote, principal → lote | `node forge/motor/merge-verificado.mjs <origem> <destino> --aplicar` (o verde avança o ramo de lote local) |
| lote → principal | `node forge/motor/merge-verificado.mjs <origem> <destino>`, sem `--aplicar`: é o ensaio, e o verde não avança o principal (com `--aplicar` sai 2). O merge no principal é do orquestrador (passo 7 do fecho). |

Um `git merge` direto num ramo de lote fica de fora (o portão barra-o).
- Com `ambiente` no manifesto, o merge corre dentro do ambiente de testes da worktree: o mesmo comando, depois de `node forge/motor/suite.mjs --so-ambiente --`. Para ticket → lote: `node forge/motor/suite.mjs --so-ambiente -- node forge/motor/merge-verificado.mjs <origem> <destino> --aplicar`. Sem isso, sai 4.
- Usa uma worktree descartável e corre as suítes afetadas pela união dos dois lados.
- Um vermelho só é «pré-existente» se estiver na lista `{{config:manifesto.falhas}}` ou se se reproduzir no destino. Uma falha ao nível da unidade só é «pré-existente» pela lista, nunca por reprodução.
- Com o `origin` no GitHub e o `gh` com sessão, as suítes correm na CI (o workflow `.github/workflows/suite.yml`, despachado pelo `forge/motor/mv-ci.mjs`) e no PC só o complemento das unidades que a CI salta. `--ci` exige a CI; `--local` nunca a usa.
- O merge do último ticket de um lote leva também `--lote-pronto`, que regista o lote em `.forge/lotes-prontos.json`.
- O orquestrador chama-o com `--destacado`: o laço corre num processo à parte e volta já com o log e o registo (`.forge/merge-verificado/execucoes/`, com `fim` e `codigo` quando acabar), para um reinício da sessão não matar as horas de corrida.
- Uma corrida que morreu retoma pelas unidades já acabadas na mesma árvore (`--sem-retoma` força tudo).
- As suítes correm pela ordem do histórico, com fail-fast na 1.ª NOVA FALHA confirmada (`--sem-fail-fast` corre tudo).

### Depois de cada merge no principal
Junte o principal em cada ramo de lote aberto, também pelo merge verificado; registe a junção no checkpoint e mande um vermelho ao implementador ativo desse lote antes do ticket seguinte.

## 5. Fecho do lote, por esta ordem
1. `code-review` + `ponytail-review` + `speckit-converge` sobre o ramo de integração, com os revisores no modelo `{{config:modelos.revisores}}`.
2. O revisor grava os achados em `{{config:achados.pasta}}/fecho-<lote>/achados.md` com a tabela `| Achado | Uma checagem existente o apanharia? | Issue {{config:achados.rotulo}} |`: «sim» com o comando da checagem entre crases; «não» com `#N` de uma issue com o rótulo `{{config:achados.rotulo}}` e o caso de origem. O portão barra o push para `{{config:ramos.principal}}` que traz um lote sem essa tabela, ou com um «não» sem issue.
3. Rendimento da revisão: `node forge/motor/fecho-achados.mjs contador <lote>` dá a linha `fecho <lote>: achados N, só a revisão M`, que vai para o checkpoint pelo `forge/continuidade/checkpoint.mjs` (o checkpoint do orquestrador não se escreve à mão). Com 3 fechos seguidos a 0 só da revisão, `node forge/motor/fecho-achados.mjs sequencia` sai 1: proponha ao responsável reduzir a revisão. `verificar <lote>` dá a mesma validação do portão.
4. Os achados e as tarefas que o `converge` acrescentar fazem-se num único implementador novo.
5. A suíte completa 1× (é o que a `implement` manda: «full test suite once at the end»), só por `node forge/motor/suite.mjs`, chamado de novo com `--continuar` enquanto a saída for 3. O script:
   - recusa a suíte de um lote quando outro está pronto (saída 5; ver a suíte conjunta);
   - prepara o ambiente de testes da worktree (valores sintéticos, o gancho do perfil, a porta);
   - corre o preflight: uma falha de ambiente sai 4 em segundos, com a correção;
   - corre o executor do Forge, que tem vagas partilhadas pela máquina. A suíte corre sempre por ele, nunca em blocos à mão.
   - Só o ambiente, para um comando de teste: `node forge/motor/suite.mjs --so-ambiente -- <comando>`. Limpar os contentores e as redes de teste da worktree: `--limpar`.
   - Com a CI, a suíte completa corre lá (`node forge/motor/suite.mjs --ci`, que chama o `forge/motor/suite-ci.mjs`, com as mesmas saídas e o mesmo `--continuar`) e no PC só o complemento.
   - Uma falha volta ao mesmo implementador, e repetem-se só os afetados (`node forge/motor/executor.mjs --afetadas`).
6. Suíte conjunta: `node forge/motor/lotes-prontos.mjs verificar` (saída 1) recusa a suíte de um lote quando outro está pronto há menos de 2 h e sem suíte, salvo `--sozinho "<motivo>"` (o motivo fica escrito em `.forge/lotes-prontos.json`). Se dois ou mais lotes ficam prontos com menos de 2 h de diferença, corre UMA suíte num ramo `integracao-<data>` (o principal e esses lotes, pelo merge verificado), com a entrada no checkpoint. Um vermelho atribui-se ao lote dono pelas suítes afetadas de cada um; verde dá um `merge --no-ff` por lote no principal, pela ordem do ramo.
7. O PR fica pronto. O orquestrador faz o merge em `{{config:ramos.principal}}` (varrimento de segredos antes, `git add` só com caminhos explícitos), fecha os tickets e limpa as worktrees, cada uma por `node forge/motor/limpar-testes.mjs --fechar <pasta-da-worktree>`, corrido de outra worktree. Isso apaga os contentores e as redes de teste dessa worktree (volumes ficam), desfaz as ligações às caches de dependências e só remove a worktree, sem `--force`, se nada sobrar.
8. No fecho de cada lote, `node forge/motor/limpar-testes.mjs --fechar-integradas` fecha as worktrees já integradas e lista as sujas e as por integrar, que ficam.

## 6. Velocidade
Cada ticket regista em `{{config:dora.velocidade}}` o lançamento, a entrega do implementador, o merge na integração, o fim do lote e o merge no principal, mais os defeitos que escaparam (bugs depois do merge). O merge verificado de um lote no principal (verde) escreve no mesmo ficheiro, entre marcadores, as métricas DORA desse lote e o JSON delas (`forge/motor/dora.mjs`; sem fonte, «sem dados», nunca um número). Commitam-se com o merge.

## Modo direto
Com `"modo": "direto"` no `forge.config.json` (ADR-0008 do Forge) não há ramo de lote. O merge verificado ensaia cada ticket contra o principal sem `--aplicar` (nunca avança o principal), e o orquestrador faz o merge depois do verde, sem lotes prontos nem suíte conjunta. O portão desliga as regras de lote.
