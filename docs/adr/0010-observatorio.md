# ADR-0010: Observatório opcional, só de leitura

- Estado: **aceite** (2026-12-07; formulário do responsável de 07/12 21:34, pergunta 3, resposta a): papel do Forge, desligado por omissão)
- Data: 2026-12-07
- Pergunta ao responsável: sim (pergunta 4: se o observatório é uma peça do Forge ou continua a ser a sessão externa que já existe).

## Contexto
Decisão 7 do brief: uma sessão externa que observa e propõe melhorias. Hoje é a sessão GCP Workshop, que lê o projeto anterior e escreve casos e propostas fora do repositório (`pedido-forge.md`). Não há ficheiros desse papel no projeto anterior.

## Opções
1. **Agente e skill `observador` no Forge**, desligados por omissão: só leitura do projeto, escreve em `observatorio/` (casos, propostas com risco e medida) e abre issues `virar-checagem` só com autorização.
2. Só um guia que explica como pôr uma sessão externa a observar.

## Recomendação
Opção 1, desligada por omissão.

## Porquê
Um papel com ferramentas restritas no código (só leitura + uma pasta) é uma checagem; um guia é só uma frase.

## Consequências
- P24. O observador nunca muda código nem processo: propõe; o orquestrador decide.
- (P24, 08/12) A restrição é a guarda `nucleo/observatorio/guarda.mjs`, ligada como hook PreToolUse no frontmatter do agente. O Codex não tem hooks por agente, por isso o observador não tem espelho em `.codex/agents/` (exceção à ADR-0016) até haver uma forma de o confinar lá.
