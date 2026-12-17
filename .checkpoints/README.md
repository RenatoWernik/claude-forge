# Checkpoints de agentes

Cada agente de longa duração (orquestrador, implementador, merge, pesquisa) grava aqui `<papel>-<tarefa>.md` depois de cada etapa, sobrescrevendo o anterior, no formato de `forge/continuidade/modelo-checkpoint.md`:
- o bloco `## ESTADO` no topo (fase, próximo passo exato, processos em segundo plano);
- os 5 itens da retoma: âmbito e decisões; estado da tarefa e a próxima; estado da árvore; comandos de verificação e resultados; perguntas, riscos e aprovações pendentes.

O checkpoint do orquestrador (`.checkpoints/<orquestrador.nome>.md`, nome em `forge.config.json`) recebe linhas só pelo `node forge/continuidade/checkpoint.mjs "<texto>"`, que põe a hora do relógio; o portão barra a escrita à mão.

Quem retoma um agente interrompido (quota, energia, reinício) lê o checkpoint dele antes de qualquer outra coisa e confere o `git status` real antes de agir. Os ficheiros ficam fora do git porque podem citar caminhos locais; o estado durável vai para os commits e para as issues.
