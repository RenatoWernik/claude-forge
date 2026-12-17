# Princípios do método (base da constituição de {{config:projeto.nome}})

> O Forge instala só os princípios do MÉTODO. A constituição do projeto escreve-se com a skill `speckit-constitution` em `.specify/memory/constitution.md`: acrescenta os princípios do produto (dados, segurança, dinheiro, domínio) e mantém estes, com o texto que o projeto decidir.

## Princípios

### I. O ticket é a spec, as tasks e a issue com bloqueios
Cada funcionalidade (normalmente um lote) tem `spec.md`, `plan.md` e `tasks.md` em `specs/NNN-nome/`, feitos com o Spec Kit e em `{{config:ramos.principal}}` antes de lançar implementadores. Cada ticket é uma issue no formato da skill `to-tickets`: uma fatia vertical com os critérios de aceite e as relações de bloqueio, e o conjunto forma o grafo de tarefas. A spec ou a issue declara o **teto de prova** (por omissão, o do perfil do responsável, em USD por ticket para chamadas pagas de prova: `{{responsavel:teto_de_prova.usd_por_ticket}}`; 0 = nenhuma). Uma dúvida do implementador vira uma pergunta na issue.

Exceção para migrações amplas: mantenha as duas interfaces, migre os consumidores em etapas verificáveis e só remova a antiga quando nenhum consumidor depender dela.

### II. Testes primeiro, nos seams do plano
O implementador segue a skill `tdd`: vermelho antes de verde, um corte vertical de cada vez, e só nos seams que o `plan.md` nomeia. Toda a spec pede TDD, por isso o `speckit-tasks` gera as tarefas de teste. Os testes correm sempre com o ambiente de testes próprio que o perfil de stack define, nunca com o da preview. A suíte completa corre uma vez no fim do lote, no ramo de integração, pelo executor do Forge.

### III. O mínimo que cumpre
O código é o mais simples que cumpre todos os critérios (ponytail). Isto nunca corta critérios, testes, robustez, segurança ou acessibilidade. Interfaces finas sobre uma fonte da verdade única. Os artefactos do Spec Kit que não se aplicam ficam «N/A» com o motivo.

### IV. Páginas novas com protótipo
Uma página nova passa pela skill `prototype` antes do código, e o responsável valida-a pela via das perguntas do perfil dele (`{{responsavel:perguntas.modo}}`).

### V. Recursos da máquina
Trabalhos pesados ao mesmo tempo: no máximo o que o perfil do responsável define para a máquina (`pesados_max`); os revisores do `code-review` contam como leves. A suíte completa corre só pelo executor, cujas vagas são partilhadas pela máquina.

### VI. Revisão no fim do lote
Quando todos os tickets do lote estão no ramo de integração, correm a skill `code-review`, a `ponytail-review` e o `speckit-converge` sobre esse ramo. Os achados e as tarefas que o `speckit-converge` acrescentar fazem-se num único implementador novo, e depois corre a suíte completa. Cada achado que nenhuma checagem apanhou vira uma issue `{{config:achados.rotulo}}`.

## Fluxo de trabalho
Pedido → issue (`to-tickets`, com bloqueios) e, quando só o responsável decide, uma pergunta registada em `docs/agents/decisoes.md` → Spec Kit por funcionalidade (`speckit-specify` → `speckit-clarify` → `speckit-plan` com os seams → `speckit-tasks` → `speckit-analyze`; `speckit-checklist` quando a skill o pedir), em `{{config:ramos.principal}}` → página nova: `prototype` → orquestração pela `implement-spec`: ramo de integração por lote, um implementador novo por ticket da fronteira (worktree própria, `speckit-implement` + `tdd` + `ponytail`), um subagente de merge por ticket pelo merge verificado → fecho do lote: `code-review` + `ponytail-review` + `speckit-converge`, correções num implementador novo, suíte completa 1× → varrimento de segredos e merge no principal pelo orquestrador → velocidade registada em `docs/agents/velocidade.md`. Checkpoints em `.checkpoints/`. Vocabulário em `GLOSSARY.md`. O detalhe está no `AGENTS.md`.

## Governação
A constituição muda só com uma decisão do responsável, registada em `docs/agents/decisoes.md`, num ADR ou no `AGENTS.md`, e a versão sobe (MAJOR quando um princípio sai ou se redefine, MINOR quando entra ou se alarga, PATCH na redação). Toda a spec e todo o plano verificam a conformidade com os princípios na secção «Constitution Check».
