# Inventário de skills, plugins e MCP do responsável (exemplo fictício)

Um inventário como o que o responsável faz na máquina dele antes de preencher `skills_e_plugins` no perfil. Lê-se só nomes, versões, origens e licenças (nunca conteúdo de `.env` nem tokens):
- skills do utilizador: a pasta de skills do Claude Code (e as ligações instaladas pelo skills CLI; origem e commit lidos do `.skill-lock.json` de cada pasta);
- plugins: a cache de plugins do Claude Code, `installed_plugins.json`, `known_marketplaces.json`, e `enabledPlugins` do `settings.json` do utilizador;
- MCP do utilizador: os nomes em `mcpServers` do `.claude.json` (sem argumentos nem variáveis);
- Spec Kit: `uv tool list` e o `direct_url.json`/licença do pacote `specify-cli`; ai-memory: `ai-memory --version` e a licença da pasta de instalação.

O que o `forge init` faz com cada camada está em `nucleo/skills.mjs`: a camada (a) e a (b) juntam-se; «instalar-no-projeto» escreve só no repositório do projeto e exige versão fixada e licença conhecida; «conferir» só verifica e avisa.

## (a) Processo do núcleo: igual para todos (`nucleo/skills-nucleo.json`)

| Nome | Tipo | Fonte | Versão | Licença | Ação |
|---|---|---|---|---|---|
| mattpocock-skills | plugin | mattpocock-skills@mattpocock (github mattpocock/skills) | 1.3.2 | MIT | instalar-no-projeto |
| specify-cli | cli | github github/spec-kit, tag v1.4.1 (commit 4b570b6) | 1.4.1 | MIT | conferir |
| spec-kit | skill | `specify init` no projeto | 1.4.1 | MIT | instalar-no-projeto |
| ponytail | plugin | ponytail@ponytail (github DietrichGebert/ponytail) | 5.3.3 | MIT | instalar-no-projeto |
| humanizer | skill | blader/humanizer 3.1.0 (`terceiros/skills/humanizer/`) | 3.1.0 | MIT | instalar-no-projeto |
| ai-memory | mcp | binário + servidor por projeto (ADR-0006) | 3.3.0 | MIT | instalar-no-projeto |

## (b) Do responsável: só pelo perfil dele (`responsavel.json`, `skills_e_plugins.responsavel`)

| Nome | Tipo | Fonte | Versão | Licença | Ação |
|---|---|---|---|---|---|
| explicar-com-exemplos | skill | skill do utilizador (autoria do responsável) | 1.0.0 | do responsável | conferir |
| ui-ux-pro-max | skill | github nextlevelbuilder/ui-ux-pro-max-skill | 4255c21 | MIT | conferir |
| hallmark | skill | github nutlope/hallmark | 2.0.0 (db9a8a1) | MIT | conferir |
| guia-de-design-local | skill | skill do utilizador (origem não registada) | — | por confirmar | conferir |
| grilling | skill | plugin mattpocock-skills@mattpocock | 1.3.2 | MIT | conferir |
| playwright | mcp | npm @playwright/mcp | — | por confirmar | conferir |

## (c) Domínio: nunca entram no Forge (`dominios_fora`: marketing, ads, seo, shopify, copy)

Skills de um domínio de negócio (ex.: `copywriting`, `*-meta-ads`, `seo-*`, `shopify-*`) ficam fora das camadas (a) e (b): o Forge é o método de engenharia, não o negócio de um projeto.

## Achados do inventário (para o responsável decidir)

1. **Sem versão fixada:** o MCP do Playwright e a `guia-de-design-local` não têm versão nem licença registadas; ficam em «conferir».
2. **Versões diferentes por âmbito:** quando um plugin tem uma versão no utilizador e outra num projeto, o `forge init` fixa no projeto a versão da camada (a).
