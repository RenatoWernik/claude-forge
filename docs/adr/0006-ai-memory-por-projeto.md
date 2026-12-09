# ADR-0006: ai-memory por projeto: `install-hooks --scope project`, porta nova, sem token

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não.

## Contexto
- Decisão 8 do brief e regra global: cada projeto tem o seu ai-memory (servidor, porta e pasta de dados próprios, hooks de sessão e MCP), instalado com `ai-memory.exe install-hooks --agent claude-code` no âmbito do projeto, conferido com `ai-memory doctor`, numa porta nova que nunca é uma das dos servidores que já existem.
- O Forge v1 fazia o contrário: escrevia ele os hooks e **nunca** corria `install-hooks`/`install-mcp`, porque embutiam o token (`v1:scripts/memoria.mjs`, comentário do topo).
- O ADS tem os hooks escritos no `settings.json` versionado, com o caminho do binário, a pasta de dados e a porta (`ads:.claude/settings.json`), e um hook `SessionStart` que garante o servidor (`ads:.claude/hooks/ai-memory-garantir.ps1`).
- O `--help` do `install-hooks` do ai-memory 3.3.0 (lido a 07/12): `--scope project` escreve o `.claude/settings.local.json` da raiz do git (ignorado); `--data-dir`, `--server-url`; `--project-strategy repo-root` junta as worktrees no mesmo projeto; o token só é embutido com `--auth-token`.

## Opções
1. **`install-hooks --apply --agent claude-code --scope project --data-dir <pasta> --server-url http://127.0.0.1:<porta> --project-strategy repo-root`**, sem `--auth-token`; MCP no `.mcp.json` local; servidor garantido no `SessionStart`; `ai-memory doctor` no fim.
2. Escrever os hooks à mão, como o v1.
3. Hooks no `settings.json` versionado, como o ADS.

## Recomendação
Opção 1.

## Porquê
É o que a regra global pede, e a razão do v1 (o token) desaparece sem `--auth-token` com o servidor em loopback. O `--scope project` põe tudo num ficheiro ignorado (nada de caminhos da máquina no git, o problema do v1 #88). O `repo-root` evita um projeto de memória por worktree.

## Consequências
- A porta escolhe-se livre e fora de `portas_proibidas` do perfil do responsável e das portas já registadas por outros projetos.
- Não verificado ainda: o comportamento do `install-hooks` com várias worktrees e o que o `doctor` confere (o P17 mede com um binário falso e uma vez com o real, se o perfil o autorizar).
- Se o servidor um dia exigir autenticação, a decisão volta a abrir (o token teria de ir para um ficheiro ignorado e nunca para a saída).
- Decisão do orquestrador de 09/12 (pacote de robustez, R10): o prazo de cada comando do ai-memory no hook `SessionStart` (`nucleo/memoria/ai-memory-garantir.mjs`) é 1,5 s por omissão e muda-se com `FORGE_AI_MEMORY_COMANDO_MS`; o comportamento por omissão não muda. Prova: o teste «FORGE_AI_MEMORY_COMANDO_MS» de `nucleo/testes/ai-memory-garantir.test.mjs`.
