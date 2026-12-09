# NOTICE

O Forge v2 é um projeto do seu responsável, sob a licença MIT (`LICENSE`, na raiz). O método vem do ADS Claude, um projeto do mesmo responsável: o mecanismo copia-se sem atribuição de terceiros. O material de terceiros abaixo mantém a licença e o titular de origem.

O Forge v1 (commit `fb08180`) é também do mesmo responsável e está sob a licença MIT («Copyright (c) 2026 forge contributors»), cujo texto está em `nucleo/terceiros/forge-v1/LICENSE`. Partes dele foram adaptadas no núcleo: a junção dos hooks do Forge no `.claude/settings.json` (`nucleo/hooks-claude.mjs`, de `scripts/hooks.mjs`; P21), o executor (`nucleo/motor/executor.mjs`, cujo antepassado é o executor do v1, pela cópia do ADS; P04), os hooks de contexto e de retoma, o despertar depois da quota e o vigia de agentes parados (`nucleo/continuidade/contexto.mjs`, `retoma.mjs`, `batimento.mjs`, `vigia-parados.mjs`; P16), o ai-memory por projeto (`nucleo/memoria/memoria.mjs`, `start-ai-memory.mjs`, `ai-memory.cjs`, `ai-memory-garantir.mjs`; P17) e os ataques ao executor (testes do P04b).

As versões verificadas das dependências estão em `nucleo/skills-nucleo.json` (o único ficheiro de versões; ADR-0011).

Todo o material de terceiros **incluído** neste repositório tem aqui uma entrada: o caminho da pasta entre crases, a origem, a versão e a licença, e a pasta leva a licença original. `node scripts/verificar-notice.mjs` (na CI) falha se uma pasta com licença própria não estiver nesta lista.

O `forge init` leva cada licença com o material para o projeto: `docs/agents/LICENSE` ao lado dos textos adaptados, `.claude/skills/humanizer/LICENSE` com a skill e `forge/terceiros/forge-v1/LICENSE` com o núcleo (`node --test nucleo/testes/init-minimo.test.mjs` falha se uma pasta com licença em `modelos/` ou em `nucleo/` não chegar ao projeto com ela).

## Material de terceiros incluído

| Pasta | Origem | Versão | Licença |
|---|---|---|---|
| `modelos/docs/agents/` | `issue-tracker.md`, `triage-labels.md` e `domain.md` adaptados (traduzidos) dos modelos da skill `setup-matt-pocock-skills` de mattpocock/skills (Copyright (c) 2026 Matt Pocock), pela cópia do ADS | mattpocock-skills 1.3.2 | MIT (`modelos/docs/agents/LICENSE`) |
| `terceiros/skills/humanizer/` | skill humanizer 3.1.0 de blader/humanizer (Copyright (c) 2025 Siqi Chen), pela cópia do ADS Claude em `88dadca5` (`.claude/skills/humanizer/`); o `forge init` copia-a para `.claude/skills/humanizer/` do projeto (P21b, ADR-0011) | 3.1.0 | MIT (`terceiros/skills/humanizer/LICENSE`) |
| `nucleo/terceiros/forge-v1/` | a licença do Forge v1, para as partes adaptadas no núcleo listadas acima | Forge v1 `fb08180` | MIT (`nucleo/terceiros/forge-v1/LICENSE`) | 

## Adaptado sem texto copiado

O pstack, de Lauren Tan (github.com/cursor/plugins/tree/main/pstack; MIT License, Copyright (c) 2026 Lauren Tan; lido a 05/12/2026), deu a forma de duas partes dos modelos de texto que o `forge init` instala (mistura D da comparação dos modelos, 2.0.x): os princípios com o gatilho de cada um («Princípios. Cada um diz quando se aplica», no «Ficam sempre» de `modelos/AGENTS.md`; dos princípios do pstack, em particular «Encode Lessons in Structure») e a tabela «Regras e o que as impõe», que põe cada regra ao lado do teste, hook ou script que a garante e deixa à vista a que é «só texto» (da prática que o pstack descreve em «Make it yours»: uma tabela no ficheiro de instruções do agente que liga cada regra a quem a impõe). O texto é do Forge, escrito em português; nenhum ficheiro nem frase do pstack foi copiado, por isso a licença dele não vai com os modelos. Quem copiar texto do pstack acrescenta a pasta com a licença à secção de cima.

## Referências lidas, não incluídas

Estas fontes informam o desenho do Forge v2 (ver `PLANO.md`), mas nenhum ficheiro delas está no repositório. Quem incluir algum acrescenta-o à secção de cima.

| Fonte | Licença | Uso previsto |
|---|---|---|
| mattpocock-skills 1.3.2 (Matt Pocock) | MIT | dependência por plugin (ADR-0011) |
| ponytail 5.3.3 (DietrichGebert) | MIT | dependência por plugin (ADR-0011) |
| gauntlet-loop | CC BY 4.0 | fora do núcleo (D-0093); não entra |
| Spec Kit 1.4.1 (github/spec-kit) | MIT | dependência (`specify init` no projeto) |
| ai-memory 3.3.0 | MIT | dependência (binário do utilizador; ADR-0006) |
| addyosmani/agent-skills, pstack, noodle (referências baixadas a 05/12/2026) | ver o repositório de origem de cada um (pstack: MIT, Copyright (c) 2026 Lauren Tan) | só a forma de alguns mecanismos (instalação testada, evals, «Pular se», mapa de verificação); o que os modelos de texto adaptam do pstack está na secção de cima |
