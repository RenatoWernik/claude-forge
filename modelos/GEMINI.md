@AGENTS.md

## Antigravity / Gemini
- As regras do projeto vivem em `AGENTS.md` (importado acima por `@AGENTS.md`); os papéis e regras de subagentes ficam em `.claude/agents/` (`desenvolvedor`, `merge`) e no espelho `.codex/agents/`. Leia o papel correspondente e siga as skills aplicáveis lendo o `SKILL.md` de cada uma.
- Os modelos por papel constam do `forge.config.json`; siga o modelo da sessão ou o indicado pelo orquestrador ao delegar subagentes.
- Comandos longos correm em segundo plano, aguardando notificação sem polling ativo.
- ai-memory: confira `forge doctor` antes de contar com a memória entre sessões. Para ligar o `ai-memory` neste provedor, use `ai-memory --agent antigravity-cli` (no Antigravity não existem hooks de `SessionEnd` nem `SubagentStop`).
- Hooks: o `.agents/hooks.json` traz o hook `PreToolUse` do Forge (`forge/portao/portao-agy.mjs`, sincronizado por `forge/hooks-agy.mjs` com comando relativo a `.agents/`, sem caminhos da máquina), lendo a cópia em uso do portão (`.forge/hooks/portao/`). `forge sync-hooks` volta a escrevê-lo a partir do núcleo; `forge doctor` diz o que falta, com a correção.
- As skills e documentos do método instalam-se pelo `forge init`; o que depender da máquina é reportado pelo `forge doctor`.
