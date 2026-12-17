# ADR-0001: Distribuição como plugin do Claude Code que chama um CLI em Node

- Estado: **aceite** (2026-12-07; formulário do responsável de 07/12 21:34, pergunta 5, resposta «confirmo»)
- Data: 2026-12-07
- Pergunta ao responsável: sim, confirmar ou mudar (pergunta 6); a publicação está na ADR-0018.

## Contexto
O Forge v1 é um plugin do Claude Code num marketplace dentro do próprio repositório (`v1:.claude-plugin/`). O brief pede `forge init` e `forge aterrar`, e que funcione também com o Codex. As regras proíbem instalações globais.

## Opções
1. **Plugin do Claude Code + CLI Node (`bin/forge.mjs`)**: as skills do plugin (`/forge:init`, `/forge:aterrar`, `/forge:doctor`, `/forge:update`) só chamam o CLI; o CLI também corre sozinho (`node <forge>/bin/forge.mjs init`), por isso o Codex e a CI o usam sem o plugin.
2. Pacote npm (`npx forge init`): exige publicar no npm e uma rede no momento da instalação; um `npm i -g` seria uma instalação global.
3. Repositório-modelo do GitHub («Use this template»): não serve para aterrar num projeto existente nem para atualizar.

## Recomendação
Opção 1.

## Porquê
É o que o v1 já faz e o responsável já usa; o CLI isolado serve ao Codex e à CI (P25 testa a instalação nos dois sistemas); nada fica global (o plugin vive na pasta de plugins do utilizador, o núcleo é copiado para o projeto).

## Consequências
- O P21 cria `.claude-plugin/` e `skills/forge-*` só com instruções que chamam o CLI.
- O CLI só usa a biblioteca padrão do Node ≥ 22 (sem `npm install`).
