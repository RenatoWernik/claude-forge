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
