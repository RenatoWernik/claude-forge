# ADR-0018: Licença e publicação do Forge v2; substituição do Forge v1

- Estado: **aceite** (2026-12-07; formulário do responsável de 07/12 21:34, pergunta 4, resposta a) + i): privado e sem licença até à v2.0.0; e-mail noreply do GitHub nos commits a partir de agora)
- Data: 2026-12-07
- Pergunta ao responsável: sim (pergunta 5, com o e-mail do autor nos commits).

## Contexto
O repositório é privado. O Forge v1 é público e tem uma release 1.0.0. O brief diz «se ficar muito bom, substitui o Forge original». O material de terceiros que se incluir (humanizer MIT; texto adaptado das skills do Matt Pocock, MIT) exige atribuição no `NOTICE.md` em qualquer caso.

## Opções
1. **Privado e sem licença própria até à v2.0.0**; depois da prova do P26a/b, decidir: tornar público com licença MIT e mover para o repositório do Forge original como v2, ou manter privado.
2. Público já, com licença MIT.
3. Privado para sempre.

## Recomendação
Opção 1.

## Porquê
Publicar antes de provar repete o problema do v1 (release sem medição, issues por fechar). A atribuição de terceiros fica certa desde o primeiro ficheiro incluído, seja qual for a escolha.

## Consequências
- O e-mail dos commits deste repositório passou a ser o noreply do GitHub (configuração local do repositório, feita pelo orquestrador a 07/12); os commits anteriores ficam como estão.
- O `NOTICE.md` nasce no P01; a decisão de publicar volta ao responsável no fim do P26c.
- (09/12, v2.0.1) Decisão do responsável: licença MIT («Copyright (c) 2026 RenatoWernik», `LICENSE` na raiz e `license` no `plugin.json`) e publicação no repositório `RenatoWernik/claude-forge`, a partir de um histórico novo gerado por `scripts/exportar-publico.mjs`. Este repositório continua privado e é o de desenvolvimento; o plugin continua a chamar-se `forge`.
