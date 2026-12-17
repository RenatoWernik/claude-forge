# ADR-0016: Codex: `AGENTS.md` canónico e agentes espelhados

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não.

## Contexto
O brief diz «para o Claude Code (e para o Codex)». O projeto anterior tem o `AGENTS.md` canónico (o `CLAUDE.md` importa-o com `@AGENTS.md`) e os mesmos papéis em `.claude/agents/` e `.codex/agents/` (nomes com `_` no Codex).

## Opções
1. **`AGENTS.md` canónico; `.codex/agents/` gerado a partir de `.claude/agents/`** pelo instalador, com um teste que confere que os dois dizem o mesmo.
2. Só Claude Code na v2.0.

## Recomendação
Opção 1.

## Porquê
É o arranjo que o projeto anterior já usa; um gerador com teste evita os dois lados divergirem.

## Consequências
- Os hooks do Claude Code não existem no Codex: o portão e a continuidade no Codex dependem das checagens no git (pre-commit, pre-push) e na CI. Fica escrito no guia como limite conhecido.
