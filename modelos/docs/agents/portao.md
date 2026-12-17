# Portão do projeto

O portão é um hook do Claude Code (`forge/portao/portao-forge.mjs`, ligado no `.claude/settings.json` pelo `forge sync-hooks`) que barra, antes de correr, os comandos que já custaram trabalho. Cada regra tem o caso de origem escrito no comentário dela, em `forge/portao/regras/nucleo.mjs` (as do núcleo) ou no módulo do perfil; a mensagem diz a correção ao agente no momento certo. Um erro interno de uma regra deixa passar; um portão em falta barra tudo («corra forge sync-hooks»).

| Regra | O que barra |
|---|---|
| `apagar-dados` | apagar bancos e volumes (`down -v`, `--volumes`, `docker volume rm`) |
| `prune-redes` | `docker network prune` e `docker system prune` |
| `matar-pelo-nome` | matar processos pelo nome (`taskkill /IM`, `pkill`, `killall`, `Stop-Process -Name`) |
| `git-sem-hooks` | saltar os hooks do git (`--no-verify`, `-c core.hooksPath=…`) |
| `deitar-fora-trabalho` | `git reset --hard`, `git clean -f`, `git checkout -- .`, `git restore .` fora das worktrees descartáveis |
| `merge-em-lote` | `git merge` direto num ramo de lote (no modo `lotes`) |
| `principal-so-orquestrador` | dentro de um subagente ou teammate (a entrada do hook traz `agent_id`): `git commit` com o HEAD no principal e `git push` para o principal (refspec, `HEAD`, push solto a partir do principal, `--all`, `--mirror`); a sessão principal passa |
| `checkpoint-a-mao` | escrever à mão no checkpoint do orquestrador |
| `fix-sem-checagem` | push de um `fix` sem teste nem linha `Checagem:` |

O floor-guard, a regra dos achados e os segredos de teste no push são ranhuras do mesmo portão; as regras da stack vêm do perfil de stack instalado (campo `portao` do `perfil.json`).

## Corpus

`node forge/portao/corpus.mjs` corre cada caso do corpus do núcleo (`forge/portao/corpus.json`) e dos casos do projeto (`docs/agents/portao-corpus.json`, se existir) pelo portão com a configuração e o perfil do projeto: saída 0 quando todos dão o veredito esperado, 1 com a lista dos que não dão. Uma regra nova do projeto entra com os seus casos (barrados e permitidos) em `docs/agents/portao-corpus.json`, na mesma forma: `{ "versao": 1, "casos": [{ "regra": "…", "ferramenta": "Bash", "comando": "…", "barra": true }] }`. O veredito é o do portão inteiro; com `"so_regra": true`, só o da `regra` do caso (independente das outras regras e do repositório). Campos opcionais: `entrada` (os outros campos da entrada do hook, por exemplo `agent_id` e `agent_type` de um subagente), `ramo` (o ramo do HEAD que as regras leem) e, no texto, `{orquestrador}` e `{principal}`.
