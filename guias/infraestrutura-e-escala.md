# Infraestrutura e escala

O que é método no Forge para correr testes, bancos e suítes sem a máquina parar, e quando passar o trabalho para a CI ou para a nuvem.

## Local primeiro

- Tudo o que um agente precisa para trabalhar corre no PC: a aplicação em preview, o ciclo vermelho → verde de um teste, as suítes afetadas.
- A CI repete o que o PC corre e acrescenta o que precisa de Docker, browsers ou de muito tempo ([cloud-e-sandbox.md](cloud-e-sandbox.md)).

## Bancos de dados

- **Volume nomeado:** o banco da preview guarda os dados num volume nomeado do Docker, nunca numa pasta montada. Apagar volumes é barrado pelo portão.
- **Banco de testes próprio:** cada worktree tem o seu contentor de testes, com o nome `<prefixo>-teste-<worktree>`, criado a partir do compose do perfil de stack. Os testes nunca tocam no banco da preview.
- **Limpeza:** no fim do lote, os contentores e as redes de teste das worktrees integradas apagam-se; os volumes nunca.

## Vagas da máquina

- A suíte completa e o E2E correm só pelo executor do Forge (`node forge/motor/executor.mjs --todas`, ou `--afetadas` depois de uma falha). O executor tem vagas partilhadas por todos os projetos da máquina, por isso duas suítes nunca disputam a CPU.
- Outros trabalhos pesados (builds grandes, modelos locais) respeitam o máximo do perfil do responsável (`pesados_max`).
- Sem disco não se lança nada: o executor confere o espaço livre antes de arrancar (`forge/motor/disco.mjs`, mínimo por omissão de 30 GB, ajustável com `FORGE_MIN_DISCO_GB`). Falta de disco é uma falha de ambiente, nunca uma falha de teste.
- As suítes e o que cada ficheiro afeta estão no manifesto e no mapa das suítes do projeto (caminhos em `manifesto.suites` e `manifesto.mapa` do `forge.config.json`). Um ficheiro sem regra seleciona tudo.

## Quando escalar

| Sinal | O que fazer |
|---|---|
| A suíte completa ocupa o PC mais de meia hora | correr na CI e deixar no PC só as afetadas |
| As suítes esperam por vagas | um runner maior na CI (`FORGE_RUNNER`), não mais paralelismo no PC |
| Um teste falha só às vezes | repete-se isolado; se passar, vai para uma issue `flaky`. A lista das falhas conhecidas só encolhe e não é o sítio dele |
| A aplicação precisa de estar acessível a outras pessoas | entrega pela CI, com o adaptador de produção do projeto ([ADR-0009](../docs/adr/0009-entrega-em-producao.md)) |

Escala-se com medida: o tempo de cada etapa fica em `docs/agents/velocidade.md` e as métricas de entrega (DORA) dizem se uma mudança de infraestrutura ajudou.
