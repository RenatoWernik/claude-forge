---
name: forge-aterrar
description: Instala o Forge v2 num repositório que já existe (forge aterrar), sem substituir ficheiros do projeto. Use quando o utilizador pedir para pôr o Forge num projeto existente ou para ver o que o Forge mudaria nele. Mapeia testes de um sistema legado antes de adotar Forge em produção, preservando a CI atual e as convenções do repositório.
---
Só chama o CLI do Forge (ADR-0001); não escreve nada por conta própria.

Para o caminho do CLI: no Claude Code usa `"${CLAUDE_PLUGIN_ROOT}/bin/forge.mjs"`; no Antigravity ou noutro provedor sem essa variável, usa `<pasta deste plugin>/bin/forge.mjs` (dois níveis acima deste `SKILL.md`).

1. Corre `node "<pasta do plugin>/bin/forge.mjs" aterrar <pasta do projeto>` (sem `--aplicar`). Só escreve `docs/agents/mapa-de-verificacao.md`: o que o projeto já tem (stack, testes, CI, hooks), o que falta, o que se instala e por que ordem, os conflitos e os casos para o portão. Se o utilizador tiver as transcrições do Claude Code noutro sítio, acrescenta `--transcricoes <pasta>`.
2. Mostra o mapa ao utilizador: a proposta do perfil de stack, os conflitos e as propostas de regra do portão. Não decide por ele.
3. Cada conflito (um ficheiro do projeto que o Forge substituiria, como hooks do git próprios) resolve-o o utilizador, com a correção que o mapa dá; enquanto existir, o `--aplicar` recusa sem instalar nada. Para um `.githooks/pre-commit` próprio (sh), a correção é `--juntar-hooks`: o bloco do Forge entra logo a seguir ao shebang e o resto do hook fica byte a byte. Nunca proponha `--forcar-hooks` sem o utilizador o pedir, porque troca o hook dele pelo do Forge. `AGENTS.md`, `CLAUDE.md` e `GEMINI.md` no projeto recebem o fluxo do Forge num bloco no fim, sem conflito, e os hooks do Antigravity (`.agents/hooks.json`) seguem a mesma preservação.
4. Com o sim dele, corre de novo com `--aplicar --sim` (ou `--perfil <nome>[@<pasta>]` e `--modelo <papel>=<modelo>` para mudar a proposta). Os passos têm «Pular se»: correr de novo retoma.
5. Depois, `node "<pasta do plugin>/bin/forge.mjs" doctor <pasta>` e mostra as linhas FAIL e AVISO com a correção de cada uma.

Saídas do aterrar: 0 feito; 1 conflito ou erro (a mensagem diz a correção); 2 uso errado ou proposta por confirmar.
