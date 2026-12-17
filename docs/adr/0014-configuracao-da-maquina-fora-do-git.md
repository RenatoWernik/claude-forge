# ADR-0014: Configuração da máquina fora do que se versiona

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não.

## Contexto
No projeto anterior o `settings.json` versionado tem o caminho do binário do ai-memory, a pasta de dados, a porta e o caminho do portão (`projeto-anterior`). No v1 a issue #88 regista que `.mcp.json` e `settings.local.json` versionados recebiam caminhos da máquina.

## Opções
1. **Versionado só o que serve a todas as máquinas**: `.claude/settings.json` com `${CLAUDE_PROJECT_DIR}` (lançador do portão, espera-corrida, limpar-testes); ignorado pelo git: `.claude/settings.local.json` (ai-memory, escrito pelo `install-hooks --scope project`), `.mcp.json` (escrito pelo instalador com o servidor do ai-memory desse projeto, como no v1), `.forge/`. Limite: um projeto que queira versionar servidores MCP partilhados não o pode fazer no `.mcp.json`; nesse caso o instalador junta-os a partir de `forge.config.json` (por medir quando aparecer o primeiro caso).
2. Como o projeto anterior.

## Recomendação
Opção 1.

## Porquê
O repositório fica igual em qualquer máquina; o verificador de dados pessoais passa; um clone novo funciona depois de `forge init` (que escreve os ficheiros locais).

## Consequências
- O `.gitignore` modelo inclui os ficheiros locais (como o deste repositório).
- O `forge doctor` confere que os ficheiros locais existem e que nenhum versionado tem caminhos absolutos.
