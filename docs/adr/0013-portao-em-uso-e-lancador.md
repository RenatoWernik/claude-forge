# ADR-0013: Portão em uso: lançador versionado + cópia em `.forge/hooks/`; portão em falta barra

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não.

## Contexto
- No ADS o `settings.json` chama uma cópia do portão numa pasta da máquina fora do repositório, porque a cópia principal do repositório nem sempre está na ponta da `main` (`ads:tools/hooks/portao-poteto.mjs`, comentário do topo).
- Se o ficheiro que o hook chama não existir, o `node` sai com 1 (módulo não encontrado), que para o Claude Code é um erro que não barra: o portão fica desligado sem aviso.
- O portão do ADS deixa passar em erro interno (linha 22: «Qualquer erro interno deixa passar (nunca prende o trabalho)»), salvo o floor-guard (ilegível = barrado).

## Opções
1. **`forge/portao/lancador.mjs` versionado** (pequeno e estável), chamado com `${CLAUDE_PROJECT_DIR}`: corre a cópia em uso de `.forge/hooks/` (refrescada por `forge sync-hooks` a partir da ponta da `main`), senão a do repositório, e se faltarem as duas barra com «portão em falta: corra forge sync-hooks». Erros internos das regras continuam a deixar passar, como no ADS.
2. Chamar a cópia do repositório diretamente (sem cópia em uso): uma worktree num ramo antigo corre regras antigas.
3. Cópia numa pasta da máquina, como o ADS: caminhos da máquina na configuração.

## Recomendação
Opção 1.

## Porquê
Resolve o problema do ADS sem caminhos da máquina e fecha o buraco do portão em falta. O fail-open das regras mantém-se porque um portão que prende o trabalho por um bug próprio é pior do que uma regra que falha uma vez (é a escolha medida do ADS).

## Consequências
- `.forge/hooks/` num clone novo está vazio: o lançador usa a cópia do repositório até ao primeiro `forge sync-hooks` (o `forge init` e o `SessionStart` correm-no).
- O P07 testa, com o processo real do lançador, os três casos (em uso, só repositório, nenhum) e o motor com erro de sintaxe; «motor em falta → saída 2, bloqueia» é critério testado, não inferência.

## Emenda (09/12, issue #18, opção B aprovada pelo responsável): o portão sabe se corre num subagente
A regra «commit e push no principal só pelo orquestrador» era só texto quanto a quem faz (`modelos/AGENTS.md`, tabela «Regras e o que as impõe»). O portão passa a impô-la com a regra `principal-so-orquestrador` (`nucleo/portao/regras/nucleo.mjs`).

**Discriminador: `agent_id`, nunca `agent_type`.** A documentação dos hooks (code.claude.com/docs/en/hooks, «Common input fields», lida a 09/12) diz que `agent_id` é o «unique identifier for the subagent or in-process teammate the hook fires in», e que `agent_type` está «present when the session uses `--agent` or the hook fires inside a subagent». Por isso o `agent_type` sozinho também aparece numa sessão principal lançada com `--agent`.

**Prova empírica** (Claude Code 2.1.337, Windows, `claude -p`, `PreToolUse` com matcher `Bash`, a entrada crua do hook gravada em cada chamada; ids encurtados):

| campo | sessão principal | subagente `general-purpose` | agente custom `merge` |
|---|---|---|---|
| `session_id`, `transcript_path`, `cwd`, `permission_mode`, `effort` | iguais nos três | iguais | iguais |
| `prompt_id` | d8900e51… | d8900e51… | 131ccb2d… (herdado do turno; não identifica o agente) |
| `agent_id` | ausente | af99668… | aabe105… |
| `agent_type` | ausente | `general-purpose` | `merge` |

O `agent_id` do `PreToolUse` é o mesmo do `SubagentStart` desse subagente. O `transcript_path` não distingue: é o da sessão principal nos três.

**A regra.** Com `agent_id` na entrada, barra o `git commit` com o HEAD no principal (`ramos.principal`) e o `git push` cujo destino é o principal: refspec explícito (`main`, `HEAD:main`, `x:refs/heads/main`, `:main`, `--delete main`), push solto ou com `HEAD` a partir do principal, `--all`, `--mirror`, `--branches` e um destino com glob. Um `checkout`/`switch` antes, no mesmo comando, decide o ramo. Um diretório, ramo ou destino que não se resolve (expansão, crase, aspa por fechar) barra. Um ramo que o git não consegue ler num repositório também barra (`bloqueiaEmErro`). Vale em Bash e PowerShell (o matcher do portão já era `Bash|PowerShell|Edit|Write|MultiEdit`), também com o git embrulhado em `cmd /c`, `sh -c`, `bash -c` ou `powershell -Command`. Sem `agent_id`, deixa passar. A mensagem diz ao subagente para fazer commit e push só no ramo dele e pedir ao orquestrador que integre.

**Oráculo:** `node --test nucleo/testes/portao-principal.test.mjs` (os comandos barrados e os permitidos nas duas ferramentas, o agente de merge, a sessão principal com e sem `--agent`, `ramos.principal` diferente de `main`, o git que falha, o hook real) e os casos #18 do `nucleo/portao/corpus.json`. O corpus ganha os campos `entrada`, `ramo`, `so_regra` (compara só o veredito da `regra` do caso; sem ele, o do portão inteiro, como antes) e `{principal}`. O custo no caminho quente fica no orçamento da ADR-0019: sem `agent_id` a regra sai antes de ler o comando.

**Limites declarados** (não cobertos pela regra nem pela prova):
- um processo à parte não traz `agent_id`: um terminal, outro `claude -p` lançado por um subagente, o Codex ou um script que faz o push por fora. O que entra no principal continua a ser lido pelo portão no push (achados, floor-guard, segredos de teste);
- `git merge`, `cherry-pick`, `revert`, `am` ou `rebase` com o HEAD no principal local, e `gh pr merge`, não são commit nem push e passam;
- um orquestrador que corra ele próprio como subagente (com `agent_id`) é barrado de propósito;
- o `cd` dentro de um subshell (`(cd x && git commit -m y)`) não muda o diretório que o portão lê (lê o cwd); um destino explícito no push dentro do subshell barra na mesma;
- a prova correu só subagentes em segundo plano, com o matcher `Bash`, em `-p`: ficaram por medir a ferramenta PowerShell, subagentes em primeiro plano, `isolation: worktree`, subagentes aninhados, teammates de agent teams e a sessão com `--agent`, que a documentação descreve.
