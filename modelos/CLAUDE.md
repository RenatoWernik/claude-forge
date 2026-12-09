@AGENTS.md

## Claude Code
- Subagentes em `.claude/agents/` (`desenvolvedor`, `merge`); o espelho do Codex fica em `.codex/agents/`, com os mesmos papéis e as mesmas regras. Delegue pelo nome.
- O modelo de cada subagente está no frontmatter dele (vem do `forge.config.json`); lance-o sem o parâmetro `model`.
- Skills pela ferramenta Skill; as que só o responsável invoca com `/` seguem-se lendo o `SKILL.md`.
- Busca no código: a ferramenta Grep (já é ripgrep).
- Comandos longos correm em segundo plano, com espera por condição; acabe a vez só sem corridas vivas.
- ai-memory: os hooks do projeto (`forge memoria`) já capturam a sessão; use as ferramentas `mcp__ai-memory__*` sem `workspace`/`project`.
- Hooks: o `.claude/settings.json` traz os do Forge (portão, contexto, retoma, ai-memory, limpeza das redes de teste, espera-corrida) só com `${CLAUDE_PROJECT_DIR}`; o que é da máquina fica no `.claude/settings.local.json`. `forge sync-hooks` volta a escrevê-los a partir do núcleo e refresca a cópia em uso do portão (`.forge/hooks/portao/`) da ponta da principal (o SessionStart também o corre); `forge doctor` diz o que falta, com a correção.
- As skills e os plugins do método (as duas camadas) instalam-se pelo `forge init` (plugins no `.claude/settings.json`, Spec Kit, cópias em `.claude/skills/`); o que é só de conferir, o `forge doctor` avisa quando falta.
