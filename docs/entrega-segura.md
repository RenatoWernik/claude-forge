# Publicação e recuperação do perfil web

O Forge deixa a publicação desligada. As provas locais simulam as respostas dos provedores. Os adaptadores continuam com `verificado: false`. Uma publicação real exige autorização específica para o projeto de destino e seus custos.

## Condições para publicar

1. Revise os ficheiros gerados. O [modelo de entrega](../perfis/stack/web-python-ts/entrega/entrega.yml) usa `workflow_dispatch`, disparo manual do GitHub Actions. A [suíte](../modelos/.github/workflows/suite.yml) usa `workflow_call` para que a entrega possa chamar os testes no mesmo commit, a versão registrada pelo Git. O [GitHub documenta essa vinculação](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows) para referências locais. Projetos antigos precisam migrar os dois ficheiros juntos e revisar personalizações antes de ativar a entrega.
2. Proteja a branch principal, o ramo que recebe as mudanças aprovadas. Restrinja o [ambiente do GitHub](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) chamado `producao` à principal. Configure revisores obrigatórios e impeça a autoaprovação. Restrinja credenciais ao ambiente e à conta de destino. Se o plano do GitHub não oferecer essa proteção, mantenha a entrega desligada.
3. No projeto de teste autorizado, configure as variáveis e as referências aos segredos listados no [adaptador](../nucleo/entrega/adaptadores/cloud-run/adaptador.json). OIDC é a autenticação de curta duração que o GitHub fornece ao serviço de nuvem. Limite a identidade à organização, ao repositório, ao ambiente e ao serviço aprovados. Use uma conta isolada para ensaios. O nome fixo `producao` no ficheiro de automação exige atenção especial ao destino das credenciais.
4. Para publicar a interface pelo perfil web, configure `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID`, `VERCEL_TOKEN` e `FORGE_ENTREGA_URL_INTERFACE`. A última variável identifica a página HTTPS a conferir depois da publicação. Sem o identificador do projeto, o motor registra `nao_configurada` e publica somente o serviço. O [script da interface](../perfis/stack/web-python-ts/entrega/interface.sh) precisa de um projeto Vercel exclusivo de teste para um ensaio, pois executa `--prod` nesse projeto.
5. Somente com os controles revisados, habilite a variável de ativação do perfil, em geral `FORGE_ENTREGA_ATIVA=1`. No fluxo manual da principal, informe em `sha` o identificador completo de 40 caracteres do commit aprovado para teste. Use `primeira` unicamente quando houver autorização para criar um serviço ausente.

O trabalho `ci` executa a integração contínua, os testes automáticos da versão selecionada. Se falhar, se retornar ficheiros ou unidades fora da CI ou se a seleção divergir da principal, o trabalho de publicação não é executado. Uma etapa pulada no painel do GitHub não comprova publicação.

Antes da autenticação na nuvem, o [verificador](../nucleo/entrega/aprovacao.mjs) consulta o [histórico de aprovações da execução](https://docs.github.com/en/rest/actions/workflow-runs#get-the-review-history-for-a-workflow-run). Ele exige um revisor diferente de quem disparou a execução, o mesmo commit no checkout e o sucesso da suíte. O motor repete essa validação. Para repetir a publicação, abra uma nova execução manual. O histórico é compartilhado entre tentativas da mesma execução.

## O que o resultado significa

O comando `atual` precisa devolver uma única referência de imagem com versão ou identificador de conteúdo. Uma falha, retorno vazio ou resposta ambígua interrompe o processo antes da construção. A primeira publicação exige simultaneamente `primeira` e uma consulta bem-sucedida que devolva `@ausente`. Os cinco adaptadores entregues (`cloud-run`, `fly`, `railway`, `render` e `vps`) distinguem a ausência explícita do serviço ou da etiqueta (`@ausente`) de um erro de consulta (rede, autenticação ou resposta inválida), mantendo `verificado: false` até ensaio em nuvem real: o adaptador Cloud Run usa a [listagem filtrada dos serviços](https://docs.cloud.google.com/sdk/gcloud/reference/run/services/list), o `fly` consulta `flyctl image show` em JSON, o `vps` verifica `.forge-imagem` por SSH e o `railway` e o `render` inspecionam a etiqueta `:producao` no registo. Um adaptador próprio precisa comprovar a ausência antes de devolver `@ausente`.

| Resultado do registo | Significado |
|---|---|
| `abortado` | A consulta ou a construção falhou antes da publicação. |
| `sucesso` | Serviço e interface, quando configurada, concluíram as verificações do adaptador. |
| `revertido` | Houve falha na publicação ou verificação do serviço. O rollback, retorno à imagem anterior, terminou e a nova verificação de saúde passou. A tentativa de publicação continua com saída 1. |
| `falhou` | A recuperação ficou sem confirmação ou a interface falhou. Consulte `servico`, `interface` e `fases`. |

A verificação de saúde observa a resposta do serviço. Para confirmar o conteúdo da versão e a tarefa de negócio, execute também um teste funcional independente. Uma falha da interface pode deixar parte da mudança publicada. O motor tenta reverter o serviço e mantém a entrega como falha, mesmo que a saúde do serviço volte. A interface e as alterações de dados precisam de planos próprios de recuperação.

## Ensaio reversível em Cloud Run

Este roteiro descreve uma validação futura. Não execute em produção. Verifique antes as permissões, a cobrança, o limite de gasto e a autorização do responsável. Sem essas condições, fique nos testes locais.

1. Escolha um serviço descartável, dados sintéticos e uma imagem anterior identificada por conteúdo imutável. Registre a revisão ativa, o tráfego e o resultado de uma tarefa de leitura antes da mudança. Use apenas um serviço com uma única revisão recebendo 100% do tráfego e sem mudanças de banco.
2. Faça uma entrega saudável e confira o mesmo commit no registo, o conteúdo servido, a tarefa de leitura e a interface configurada. Guarde os tempos da execução.
3. Use uma versão de teste com falha controlada na verificação de saúde, sem alteração de dados. Espere a tentativa terminar em erro. Confira que o registo contém as fases `reverter` e `verificar_reversao`, a imagem anterior e a tarefa funcional novamente saudável. Se a saúde continuar falhando, interrompa novas entregas e recupere o tráfego conforme o [guia oficial de revisões do Cloud Run](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration).
4. Em ensaio separado, simule a falha da interface. Confirme que a entrega não recebe sucesso parcial, restaure a interface previamente aprovada e teste o conjunto. Desative a variável ao terminar. Registre qualquer recurso mantido, o custo observado e o responsável por sua destinação.
5. Guarde o artefato `forge-entregas-*`, ficheiro de evidências do GitHub Actions, sem segredos. Para incluir os registos baixados no relatório local, execute `node forge/motor/dora.mjs <lote> --entregas <pasta> --sem-escrever`.

O [relatório DORA](../nucleo/motor/dora.mjs) separa a integração interna dos resultados de produção. DORA é o programa de pesquisa sobre [desempenho de entrega de software](https://dora.dev/guides/dora-metrics/). A mediana usa o intervalo desde o início da tentativa até a confirmação do retorno. O relatório conta separadamente as falhas na janela ainda sem recuperação observada no instante consultado. Uma nova entrega somente do serviço não comprova recuperação de uma falha da interface.

## Verificação local

Na raiz do Forge, execute `node --test nucleo/testes/entrega-segura.test.mjs nucleo/testes/entrega-bash.test.mjs nucleo/testes/adaptadores.test.mjs nucleo/testes/dora-deploy.test.mjs perfis/stack/web-python-ts/testes/entrega.test.mjs`. Os testes cobrem o fluxo com provedores simulados e um adaptador local que grava ficheiros temporários. Eles não precisam de segredos ou conta de nuvem.
