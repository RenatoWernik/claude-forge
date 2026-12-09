# ADR-0005: Perfil do responsável: formato, localização e conteúdo

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não. O perfil deriva-se das regras globais e das memórias; o P02 mostra-o em `perfis/exemplo-responsavel/` e o responsável só o confirma.

## Contexto
Decisão 6 do brief: as preferências do responsável ficam fora do núcleo, num perfil configurável. Hoje estão nas regras globais do utilizador e nas memórias (língua, explicações com termos técnicos, perguntas por formulário salvo no grilling, humanizer, disco E:, portas a evitar, teto de prova, kit do portão).

## Opções de localização
1. **Ficheiro do utilizador fora de qualquer repositório** (ex.: na pasta de configuração do Forge do utilizador), com `FORGE_RESPONSAVEL` para apontar outro; o projeto só guarda, se quiser, sobreposições sem dados pessoais.
2. Dentro de cada projeto (versionado): espalha caminhos e preferências pessoais pelos repositórios.
3. Só nas regras globais do Claude Code: o Codex e os scripts não as leem.

## Formato proposto (JSON validado por `nucleo/esquemas/responsavel.schema.json`)
`lingua`, `explicacoes` (skill e regra dos termos técnicos), `perguntas` (`formulario` | `chat`, e as exceções, ex.: grilling no chat), `escrita` (skill de humanizar e o que proíbe), `disco` (onde instalar, caches), `portas_proibidas`, `pastas` (cache, validação, transcrições de sessões, dados do ai-memory), `gh` (conta), `teto_de_prova` (custo máximo de chamadas pagas por ticket), `kit_portao`, `pesados_max` (trabalhos pesados em paralelo), `regras_ux` (opcional). O P02 acrescentou `nome`, `ci` (runner dos projetos novos, «tudo na CI»), `agentes` (`model_no_lancamento`) e `skills_e_plugins` (pedido do responsável de 07/12: a lista das skills, plugins e MCP dele, camada b, e os domínios que nunca entram, camada c; a camada a, do núcleo, fica em `nucleo/skills-nucleo.json`, ver a ADR-0011); o P14b acrescentou `recursos` (os limites da guarda de recursos; null desliga uma medida) e o P14a `recursos.min_disco_gb` (o disco livre mínimo do executor e do preflight; `FORGE_MIN_DISCO_GB` sobrepõe-se; padrão 30) e passou a ler as `portas_proibidas` na escolha da porta do banco de testes; a lista que manda é a do esquema.

## Recomendação
Localização 1; o padrão neutro (sem perfil) pergunta no chat, em inglês ou na língua do sistema, sem formulários, sem disco fixo.

## Porquê
Os caminhos e as preferências são da pessoa, não do projeto; o mesmo perfil serve a todos os projetos dela e a nenhum dos outros.

## Consequências
- `perfis/exemplo-responsavel/` é a única pasta do Forge v2 com caminhos de máquina (o verificador de dados pessoais só ali os aceita).
- (v2.0.1) O exemplo passa a fictício («Alex Exemplo», conta `exemplo`, caminhos genéricos) para a versão pública; o perfil real de cada responsável fica fora do repositório (`.forge/responsavel.json` ou `FORGE_RESPONSAVEL`). Os testes da memória evitam as portas do exemplo e as portas em uso; quem os corre pode juntar as dos servidores da máquina dele com `FORGE_TESTES_PORTAS_PROIBIDAS` (ex.: `4790,49374`).
- O núcleo lê o perfil por `nucleo/perfil.mjs` (P02); nenhuma frase de preferência fica no núcleo.
