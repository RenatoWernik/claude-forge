# Perfil de exemplo do responsável (fictício)

`responsavel.json` é um perfil **fictício** («Alex Exemplo», conta `exemplo`, caminhos em `/home/exemplo`). Mostra todos os campos que o perfil do responsável aceita (ADR-0005) com valores plausíveis. Não é o perfil de nenhuma pessoa. É a única pasta do Forge v2 que pode ter caminhos de máquina (o `scripts/verificar-dados-pessoais.mjs` só aqui os aceita).

Para usar um perfil: copiar para `<pasta do utilizador>/.forge/responsavel.json`, ou apontar `FORGE_RESPONSAVEL` para um ficheiro com o mesmo formato. O perfil real de cada pessoa fica fora do repositório (ADR-0014). Validar: `node nucleo/perfil.mjs`.

| Campo | Valor no exemplo | Para que serve |
|---|---|---|
| `lingua`, `explicacoes` | pt-PT; skill `explicar-com-exemplos`, termos técnicos mantidos e explicados | a língua e a forma das explicações do orquestrador |
| `perguntas` | formulário visual (Artifact com base de dados; noutros agentes, página local); imagens embutidas; o grilling no chat | como as decisões do responsável lhe chegam |
| `escrita` | `humanizer` 3.1.0, sem acrescentar factos | a skill de escrita para textos que pessoas leem |
| `disco` | `/home/exemplo` | onde se instalam ferramentas e caches |
| `portas_proibidas` | 3000, 5432, 49160 | portas de serviços que já correm na máquina; o Forge nunca as usa |
| `pastas.cache`, `pastas.validacao` | `/home/exemplo/forge/…` | caches de dependências e pastas de validação |
| `pastas.vagas` | `/home/exemplo/forge/vagas` | as vagas que os executores de todos os projetos Forge da máquina partilham (duas suítes de projetos diferentes nunca disputam a CPU). Cascata no executor: `FORGE_VAGAS_DIR` → `pastas.vagas` → `<checkout principal>/.forge/vagas` |
| `pastas.transcricoes` | a pasta dos projetos do Claude Code | fonte dos casos propostos para o portão |
| `pastas.ai_memory_*` | o binário do ai-memory e a pasta-mãe dos dados | memória por projeto (ADR-0006) |
| `gh.conta` | `exemplo` | a conta do `gh` usada nas issues e na CI |
| `entrega` | adaptador `cloud-run` | o adaptador de entrega por omissão (ADR-0009) |
| `ci` | `ubicloud-standard-2`; tudo o que puder corre na CI | o valor de `FORGE_RUNNER` nos projetos novos (ADR-0007) |
| `teto_de_prova` | US$ 1 por ticket e por corrida de evals | o limite das chamadas pagas de prova |
| `kit_portao` | `/home/exemplo/kit-portao` | a pasta de um kit de portão próprio |
| `pesados_max` | 2 | o máximo de trabalhos pesados em paralelo na máquina |
| `recursos` | 10 GB livres, commit ≤ 80 %, CPU ≤ 85 %, espera até 30 min | os limites da guarda de recursos antes de cada trabalho pesado |
| `agentes.model_no_lancamento` | `false` | se o orquestrador passa o parâmetro `model` ao lançar subagentes |
| `skills_e_plugins` | skills, plugins e MCP da pessoa (camada b) e os domínios fora (camada c); o inventário está em `inventario-skills.md` | o que o `forge init` confere ou instala além do núcleo (ADR-0011) |
| `regras_ux` | 3 regras | regras de interface que entram no `AGENTS.md` do projeto |

Fica de fora do perfil (é do processo, não da pessoa, e já está no núcleo ou nas ADRs): orquestração de subagentes, portão determinístico, ai-memory por projeto, checkpoints e handoffs.
