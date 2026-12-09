---
name: forge-doctor
description: Confere a instalação do Forge v2 no projeto atual (forge doctor) e, se o utilizador pedir, volta a escrever os hooks (forge sync-hooks).
---
Só chama o CLI do Forge (ADR-0001).

1. Corre `node "${CLAUDE_PLUGIN_ROOT}/bin/forge.mjs" doctor <pasta do projeto>`.
2. Mostra ao utilizador cada linha `FAIL` e `AVISO` com a correção que ela traz. Saída 0 = tudo bem (os avisos não mudam a saída); 1 = falta algo.
3. Um FAIL de «hooks do Claude Code» corrige-se com `node "${CLAUDE_PLUGIN_ROOT}/bin/forge.mjs" sync-hooks <pasta do projeto>`, só com o sim do utilizador; os outros, com o comando da correção.
