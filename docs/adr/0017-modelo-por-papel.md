# ADR-0017: Modelo por papel detetado e confirmado na instalação

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não.

## Contexto
O projeto anterior fixa os modelos por papel no texto (orquestrador Opus high, implementador Sonnet high, `projeto-anterior`). O v1 entrevistava o utilizador sobre os modelos. As referências (`ref:cursor-plugins/pstack/skills/setup-pstack`) detetam os modelos disponíveis e pedem confirmação. Há um hook global na máquina do responsável que impede passar o parâmetro `model` ao lançar subagentes (brief).

## Opções
1. **O `forge init` deteta os modelos disponíveis, propõe um por papel (orquestrador, implementador, merge, revisores) e grava a escolha confirmada em `forge.config.json`**; os modelos dos agentes vão no frontmatter de `.claude/agents/*.md`, não no lançamento.
2. Fixar no modelo do `AGENTS.md`, como o projeto anterior.

## Recomendação
Opção 1.

## Porquê
Os modelos mudam e variam por conta; pôr o modelo no frontmatter respeita o hook que barra o parâmetro `model`.

## Consequências
- P21 (deteção e confirmação), P18 (agentes com o modelo da configuração).
