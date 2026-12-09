---
name: forge-init
description: Instala o Forge v2 no projeto atual (forge init). Use quando o utilizador pedir para instalar, configurar ou começar o Forge num projeto novo.
---
Só chama o CLI do Forge (ADR-0001); não escreve nada por conta própria.

1. Corre `node "${CLAUDE_PLUGIN_ROOT}/bin/forge.mjs" init <pasta do projeto>` sem `--sim`. Sem terminal, sai 2 e mostra a PROPOSTA: o perfil de stack (do detetor) e um modelo por papel.
2. Mostra a proposta ao utilizador e pergunta se a aceita. Não decide por ele.
3. Com o sim dele, corre de novo com `--sim`; para mudar, com `--perfil <nome>[@<pasta>]` e `--modelo <papel>=<modelo>` (papéis: orquestrador, implementador, merge, revisores).
4. Depois, `node "${CLAUDE_PLUGIN_ROOT}/bin/forge.mjs" doctor <pasta>` e mostra as linhas FAIL e AVISO com a correção de cada uma.

Saídas do init: 0 feito; 1 erro (a mensagem diz a correção); 2 uso errado ou proposta por confirmar.
