# ADR-0021: Forge agnóstico a provedor de IA (Claude Code, Codex e Antigravity/Gemini)

- Estado: aceite (decisão do responsável, 2026-12-14).
- Data: 2026-12-14
- Pergunta ao responsável: não (decisão do responsável de suportar Claude Code, Codex e Antigravity/Gemini como provedores de primeira classe).
- Relacionadas: ADR-0013 (portão em uso e lançador), ADR-0014 (configuração da máquina fora do git), ADR-0016 (Codex), ADR-0019 (orçamento de latência dos hooks).

## Contexto

Até à ADR-0016, o Forge suportava nativamente Claude Code (`.claude/settings.json`, `.claude/agents/`, `CLAUDE.md`) e Codex (`AGENTS.md` canónico + `.codex/agents/`), mas o Antigravity/Gemini não tinha adaptador para o motor do portão (`nucleo/portao/portao.mjs`), nem sincronizador de hooks (`.agents/hooks.json`), nem instrução raiz (`GEMINI.md`).

No Antigravity, o contrato dos hooks `PreToolUse` difere do Claude Code em três pontos críticos:
1. O comando em `.agents/hooks.json` é uma string única executada com `cwd = <projeto>/.agents/`, não um par `command`/`args` com `${CLAUDE_PROJECT_DIR}`.
2. O payload `stdin` traz `toolCall.name` e `toolCall.args` com nomes de ferramentas e argumentos próprios (`run_command`, `write_to_file`, `write_file`, `replace_file_content`, `multi_replace_file_content`, `edit_file`, `sed_file`; `CommandLine`, `Path`, `TargetFile`, `AbsolutePath`, `file_path`).
3. O protocolo de saída `stdout` é protojson estrito com código de saída `0` obrigatório (`{"decision":"deny","reason":"..."}` ou `{"decision":"allow"}`, apenas com as chaves `decision` e `reason`): nos hooks de workspace do Antigravity, uma saída não-zero falha aberta em erro.

## Decisão

1. **Motor único no núcleo, adaptadores finos por provedor (mesmo processo Node, ADR-0019):**
   - `nucleo/portao/portao.mjs` permanece a fonte única das regras do portão.
   - `nucleo/portao/portao-forge.mjs` serve o Claude Code (`PreToolUse` por `exit 2` + `stderr`).
   - `nucleo/portao/portao-agy.mjs` serve o Antigravity/Gemini: importa `.forge/hooks/portao/portao.mjs` (ou, na sua falta, `forge/portao/portao.mjs`) no mesmo processo Node, traduz o payload `PreToolUse` do Antigravity para a entrada canónica do `decide()`, e devolve sempre código `0` com JSON estrito em `stdout` (`{"decision":"deny","reason":"..."}` ou `{"decision":"allow"}`). Motor ausente ou inválido bloqueia com `decision: "deny"` instruindo `forge sync-hooks`; `stdin` vazio ou JSON inválido devolve `{"decision":"allow"}` para nunca bloquear a sessão por erro de transporte.

2. **Contrato por provedor:**

| Provedor | Ficheiro de instruções | Agentes | Hooks do Forge | Cópia em uso do portão | Memória (`ai-memory`) |
|---|---|---|---|---|---|
| **Claude Code** | `CLAUDE.md` (`@AGENTS.md`) | `.claude/agents/*.md` | `.claude/settings.json` (`nucleo/hooks-claude.mjs`) com `${CLAUDE_PROJECT_DIR}` | `.forge/hooks/portao/` | `ai-memory --agent claude-code` |
| **Codex** | `AGENTS.md` (canónico) | `.codex/agents/*.toml` (espelho gerado) | Sem hooks nativos de `PreToolUse`; depende dos hooks do git e CI | N/A | N/A |
| **Antigravity / Gemini** | `GEMINI.md` (`@AGENTS.md`) | Lê `.claude/agents/` e `.codex/agents/` via `AGENTS.md` | `.agents/hooks.json` (`nucleo/hooks-agy.mjs`) com `node ../forge/portao/portao-agy.mjs` (`cwd = <projeto>/.agents`) | `.forge/hooks/portao/` (partilhada) | `ai-memory --agent antigravity-cli` |

3. **Ciclo de vida no CLI (`forge init`, `forge aterrar`, `forge sync-hooks`, `forge doctor`, `forge update`):**
   - `modelos/GEMINI.md` entra nos modelos de texto e em `JUNTA_BLOCO` (`<!-- forge:inicio --> ... <!-- forge:fim -->` no `forge aterrar`, sem apagar texto do projeto).
   - `nucleo/hooks-agy.mjs` gere `.agents/hooks.json` de forma idempotente, cobrindo as 7 ferramentas de execução e escrita (`run_command`, `write_to_file`, `write_file`, `replace_file_content`, `multi_replace_file_content`, `edit_file`, `sed_file`), preservando outros hooks nomeados do projeto e recusando sobrescrever JSON ou estrutura inválida (saída `1`).
   - `forge init` e `forge sync-hooks` sincronizam Claude Code e Antigravity; `forge doctor` verifica `hooks do Antigravity` (`.agents/hooks.json`, forma, presença do hook do Forge e ausência de caminhos absolutos da máquina segundo ADR-0014) e `GEMINI.md`; `forge update` atualiza `portao/portao-agy.mjs` e `hooks-agy.mjs` através do manifesto do núcleo.

## Limites conhecidos por provedor

- **Claude Code:** dentro de subagentes/teammates envia `agent_id` (ativando `principal-so-orquestrador` e `raiz-de-confianca`), mas processos externos (`claude -p`, terminal) não enviam `agent_id`.
- **Codex (ADR-0016):** sem hooks nativos de chamada de ferramenta; a proteção em tempo de execução depende dos hooks do git (`.githooks/pre-commit`, pre-push) e da CI.
- **Antigravity / Gemini:**
  - Não possui hooks `SessionEnd` nem `SubagentStop` (o `ai-memory` no modo `antigravity-cli` atualiza o handoff no evento de paragem de turno e o Forge não regista espera de subagente por hook).
  - Os hooks de workspace (`.agents/hooks.json`) falham abertos se o processo sair com código diferente de `0`; por isso `portao-agy.mjs` sai sempre com `0` e sinaliza bloqueio ou erro de carregamento do motor explicitamente via `{"decision":"deny","reason":"..."}`.
  - O comando de `.agents/hooks.json` corre com `cwd = <projeto>/.agents/` e sem variáveis como `${CLAUDE_PROJECT_DIR}`, exigindo caminho relativo (`node ../forge/portao/portao-agy.mjs`) para manter o ficheiro versionado livre de caminhos da máquina (ADR-0014).

## Consequências

- Todos os três provedores partilham `AGENTS.md` como fonte única do processo e o mesmo motor de regras `nucleo/portao/portao.mjs`.
- Projetos existentes que já tenham `GEMINI.md` ou `.agents/hooks.json` recebem o Forge via `forge aterrar --aplicar` sem perder instruções nem hooks próprios.
