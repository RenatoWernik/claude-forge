# Como verificar o Forge antes de ampliar o uso

## Testes remotos de uma instalação

A integração contínua (CI) do repositório do Forge testa a fábrica. Esta prova adicional testa o disparo feito por um projeto que instalou o Forge. Use um repositório descartável autorizado, sem segredos, com entrega desativada e com o fluxo de suíte da distribuição já na principal. O GitHub exige o fluxo na principal para aceitar o [disparo manual](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow). Confirme permissões do GitHub e disponibilidade de uma máquina de execução.

1. Instale o Forge no exemplo de projeto e rode `node bin/forge.mjs doctor <projeto> --pronto-para testar` a partir da distribuição. Entre na pasta instalada. Escolha uma unidade de teste do manifesto que rode na CI e confira a contagem esperada localmente.
2. Em ramo de ensaio sem mudanças pendentes e já enviado ao servidor, registre `git rev-parse HEAD`. Rode `node forge/motor/testes-ci.mjs <unidade>`. Se retornar 3, retome com `--continuar` e a mesma unidade. Guarde o identificador da execução. Confira `gh run view <id> --json headSha,conclusion,jobs,url`. Exija a mesma versão, saída 0, sucesso da unidade e contagem positiva igual à esperada.
3. No mesmo ramo introduza uma única falha de comportamento, mantendo os testes. Registre e envie essa mudança pelo processo normal. Repita a prova para a nova versão. Exija saída 1 e o nome do teste previsto entre as falhas no registro de execução em `.forge/ci/<id>/`. Falta de permissão, erro de preparação ou máquina indisponível deixam a prova inconclusiva.
4. Reverta apenas a mudança de ensaio com um novo commit e repita o controle positivo. Guarde os três identificadores e as contagens. Mantenha esse ramo fora da principal.

O caminho direto exercita o transporte compartilhado de `mv-ci.mjs`. Uma integração por lote exige prova própria com a execução remota forçada e conferência do código combinado. Uma execução local de reserva não comprova o disparo remoto.

## Experimento com Claude Code

O programa `evals/experimento.mjs` mede a influência do texto de instruções e da escolha de fluxo em respostas de um arquivo. Não mede a coordenação entre agentes. Reserve os casos fora do projeto e prepare um conjunto novo para cada avaliação independente.

- Defina `FORGE_ESTUDO_DIR` com os arquivos `calibracao.json` (duas tarefas), `casos.json` (doze tarefas), `provas/<id>.test.mjs` e `SHA256SUMS` com os 16 resumos de integridade. Cada tarefa tem `id`, `grupo`, `pedido`, `arquivos` e as soluções de controle `aceita` e `recusa`. Os testes importam `../solucao.mjs`. Distribua três tarefas por grupo entre novo, legado, bug e migracao.
- Fixe `FORGE_ESTUDO_IMAGEM` no identificador local da imagem Docker com Node, no formato `sha256:` seguido de 64 dígitos hexadecimais. Execute `node evals/experimento.mjs controle`. Cada defeito deve quebrar uma asserção e preservar algum teste positivo.
- Com cota autorizada, use um perfil isolado do Claude Code em `CLAUDE_CONFIG_DIR`. Configure `FORGE_ESTUDO_CLAUDE` com o executável, `FORGE_ESTUDO_MODELO` com o modelo e `FORGE_ESTUDO_LOGIN` com a conta esperada. Nunca grave credenciais no projeto. Confira a cobrança adicional no provedor antes de iniciar.
- Execute `node evals/experimento.mjs calibracao --usar-cota` e examine os quatro resultados. Somente depois rode `node evals/experimento.mjs principal --usar-cota` para as 72 respostas. Uma retomada usa os arquivos existentes em `resultados/`. Para outro estudo, use outra pasta. Registre o identificador real do modelo recebido e a versão do programa.
- Compare a primeira tentativa, a aprovação nas três tentativas por tarefa ([pass^3 da Anthropic](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)), a duração e o custo estimado. Os testes e a solução gerada rodam no mesmo ambiente isolado. Use casos de programação comuns, sem código hostil. Inspecione as respostas se houver indício de manipulação do avaliador.

Para medir o processo inteiro, reserve tarefas de vários arquivos, permita as mesmas ferramentas nos dois grupos e registre intervenções humanas, tempo até integração, trabalho repetido e defeitos posteriores. Separe as falhas de infraestrutura das falhas do produto.
