# Atualização e verificação do Forge

## Instalação e prontidão

Execute os comandos da distribuição nova. A prévia compara três conjuntos: manifesto anterior, ficheiros instalados e conteúdo novo. A instalação precisa ter um manifesto íntegro. As personalizações fora dele ficam na cópia nova. Diferença local num ficheiro gerenciado, colisão de caixa, pasta no lugar de ficheiro ou link simbólico interrompem a aplicação. Resolva o conflito com o responsável pelo projeto.

~~~sh
node bin/forge.mjs update <projeto>
node bin/forge.mjs update <projeto> --aplicar
node bin/forge.mjs update <projeto>
node bin/forge.mjs doctor <projeto> --pronto-para testar
node bin/forge.mjs doctor <projeto> --pronto-para implementar
~~~

Faça a migração sem agentes escrevendo na pasta. Guarde o caminho de recuperação devolvido pelo comando. O núcleo anterior permanece em `.forge/atualizacao-*/anterior`. Se houver interrupção durante a troca, preserve o núcleo novo, movendo-o para uma pasta livre, e recoloque o anterior no caminho `forge/`. Execute o diagnóstico e a suíte original. A prévia seguinte deve ter listas vazias de mudanças e conflitos.

A atualização cobre apenas o núcleo. Compare os ficheiros de instruções gerados, o perfil em uso e os dois fluxos do GitHub com uma instalação limpa em pasta separada. Preserve os trechos específicos do projeto. Antes de habilitar a entrega, migre **juntos** o perfil de publicação e os fluxos de suíte e entrega conforme o [guia de entrega](entrega-segura.md). Depois de integrar a atualização à principal, atualize as cópias em uso com `node bin/forge.mjs sync-hooks <projeto>`. Até lá, a cópia do portão pode vir da versão anterior da principal.

O diagnóstico normal aceita uma instalação incompleta com avisos. A prontidão para testar exige um primeiro commit acessível no Git (HEAD, a versão atual), suítes configuradas e ausência de impedimentos do perfil. Implementar exige também conferir as dependências do método. Um diagnóstico não executa os testes. Confirme uma tarefa real e uma regressão intencional antes de considerar o projeto pronto.

## Evidência do implementador

A opção `entrega_e2e.ligado` controla a exigência de teste de ponta a ponta. Revise as regras no ramo de destino. Exemplo parcial de configuração para um projeto com os testes a seguir.

~~~json
{
  "entrega_e2e": {
    "ligado": true,
    "pasta": "entregas",
    "specs": ["e2e/**/*.spec.mjs"],
    "exercita": ["app/**"],
    "cobertura": [
      {"caminhos":["app/checkout/**"], "spec":"e2e/checkout.spec.mjs", "suite":"checkout"}
    ]
  }
}
~~~

Declare no manifesto uma suíte dedicada por teste mapeado. O comando de uma suíte do tipo comando deve indicar o ficheiro e produzir contagens verificáveis. No ramo limpo já atualizado com o destino, execute `node forge/motor/prova-e2e.mjs 47 checkout`. Registe no Git somente o ficheiro de entrega gerado após o teste. Qualquer outra mudança exige nova prova. A prova local é válida nas cópias de trabalho do mesmo clone. Para outra máquina, use o identificador `ci_run` de uma execução aprovada. Contagens declaradas pelo agente sem origem verificável são recusadas. Sem mapeamento de uma mudança em `exercita`, o controle exige os testes amplos. Não deixe caminhos críticos fora da configuração. Para trocar um teste, configure antes no destino `entrega_e2e.substituicoes` com uma lista de pares `{"anterior":"e2e/antigo.spec.mjs","novo":"e2e/novo.spec.mjs"}`. A prova do novo teste é obrigatória.

### O que a prova local prova

A prova local protege contra engano, não contra falsificação. É um ficheiro na pasta partilhada do Git local (`.git/forge/provas-e2e`), e quem implementa também escreve nessa pasta: consegue fabricar uma prova com o formato certo sem correr teste nenhum. Serve para apanhar a entrega que se esqueceu do teste ou que mudou o código depois de o correr.

Por isso, num destino com `forge.risco.json`, a prova local não basta para o teste que um ficheiro de cenário crítico obriga a correr. Aí a entrega só passa com o `ci_run` de uma execução da CI que correu esse teste na ponta do ramo. O que conta como crítico é a política do destino, mais o núcleo crítico por construção descrito abaixo; o ticket não o muda no próprio ramo. Fora dos cenários críticos, e em projetos sem política, a prova local continua a valer. Uma política do destino que não se consegue ler recusa a entrega.

## Verificação independente de ações críticas

O responsável configura uma chave pública Ed25519 em `forge.risco.json` no destino antes do primeiro ticket protegido. Ed25519 é um algoritmo de assinatura digital. A chave privada pertence ao revisor e deve ficar fora do ambiente dos implementadores. Proteja também as alterações da política no servidor Git. Sem esse ficheiro, o controlo de assinatura fica desligado por compatibilidade. A presença de um registo de E2E não dispensa o revisor.

~~~json
{
  "chave": "SUBSTITUIR PELO CONTEÚDO DA CHAVE PÚBLICA PEM",
  "revisor": "revisao@example.invalid",
  "criticos": [
    {"cenario":"finalizar compra e conferir o pedido", "caminhos":["app/checkout/**","servico/pedidos/**"], "testes_aceitacao":["e2e/checkout.spec.mjs"]},
    {"cenario":"recuperação da entrega", "caminhos":[".github/workflows/**"]}
  ]
}
~~~

1. Use `node forge/motor/risco.mjs rota rapido app/checkout/carrinho` para ver o processo sugerido. Um caminho protegido eleva o risco. A classificação manual deve considerar também dados e impacto externo.
2. Integre a ponta do destino. Execute `node forge/motor/risco.mjs desafio main lote-pedido`. Para um ticket use o ramo de lote e o ramo do ticket como argumentos. O desafio identifica as duas versões.
3. Um revisor diferente do autor executa o cenário em ambas as versões. Preenche `revisor`, `antes`, `depois` e `resultado` com as observações e o veredito. A aprovação exige `PASS` em cada cenário. A assinatura cobre exatamente os bytes UTF-8 de `JSON.stringify(prova)`. No computador separado do revisor, use o utilitário da distribuição `node bin/assinar.mjs observacoes.json chave.pem veredito.json`. Transfira apenas o veredito.
4. Execute `node forge/motor/risco.mjs aceitar main lote-pedido veredito.json` e repita a pré-entrega. A assinatura é conferida novamente na integração. Alterar a base ou a origem exige nova prova. O resultado fica no diretório compartilhado do Git local, fora dos ficheiros do projeto, e também é gravado como `git note` no commit de origem sob `refs/notes/forge-vereditos` sem alterar o SHA do commit.
5. Para a verificação oficial na CI, o revisor independente ou o orquestrador envia as notes para o remoto com `git push origin refs/notes/forge-vereditos`.

### Verificação local vs. raiz de confiança na CI

O veredito aceite em `.git/forge-vereditos` e as provas locais em `.git/forge/provas-e2e` servem como **proteção contra engano** no mesmo clone: impedem que uma entrega avance sem revisão ou após alterar o código depois da prova. Como defesa em profundidade, o portão barra a um subagente os comandos com que isso se forja à mão: `git replace`, `git hash-object -w` e a escrita direta nessas duas pastas (regra `raiz-de-confianca`). Ler continua a passar, e os scripts do Forge que lá escrevem também. É uma barreira contra o engano e contra o atalho, não uma garantia contra quem controla o ambiente local: só vê os comandos de um subagente do Claude Code, não corre a shell, e um clone local ainda está exposto a adulterações de `.git/info/grafts`, `GIT_OBJECT_DIRECTORY` ou `git` no `PATH`.

A **raiz de confiança oficial** é o job `risco` da CI (`.github/workflows/risco.yml`) sobre o Pull Request contra o ramo principal. Ele faz checkout limpo da **base** já revista do PR em `base/`, busca `$HEAD_SHA` e a referência `refs/notes/forge-vereditos` do remoto e executa `node base/forge/motor/risco.mjs verificar "$BASE_SHA" "$HEAD_SHA"` — usando o código verificador e a política `forge.risco.json` vindos da base, nunca do head do PR. Se o destino não tem política ou a mudança não toca nenhum cenário crítico nem o núcleo crítico, sai com código 0; caso contrário, exige a `git note` assinada pela chave da base para a versão exata (`BASE_SHA` e `HEAD_SHA`).

**Limite em repositório privado gratuito no GitHub:** a proteção automática de ramo (`branch protection` via API) responde HTTP 403 neste plano, pelo que o botão de merge não é travado automaticamente pelo GitHub. O check `risco` aparece no PR como proteção visível; o bloqueio automático do merge fica ativo em repositórios públicos ou com GitHub Pro.

A assinatura comprova a posse da chave. A independência real exige separar o acesso à chave. A verificação não comprova sozinha que as observações são verdadeiras. Evite agrupar tickets protegidos em uma integração temporária que ainda não recebeu veredito para a versão combinada.

### Núcleo crítico por construção

Num destino com `forge.risco.json`, uma mudança nestes caminhos pede sempre o cenário `mudança do verificador`, mesmo que a política do projeto não fale deles:

- `forge/motor/**`
- `forge/portao/**`
- `forge/suites.json`
- `forge/mapa-suites.json`
- `forge.config.json`
- `.github/workflows/**`

A lista vive num só sítio do código, a constante `NUCLEO_CRITICO` de `forge/motor/risco.mjs`, e um teste confere que esta página a cita inteira. O motivo: são os ficheiros que decidem o que se verifica e como. Sem esta regra, um ticket podia trocar o verificador num fluxo rápido, sem revisor, e a verificação seguinte já corria o código alterado.

O que muda na prática num projeto com política:

- Um `forge update`, uma alteração ao `forge.config.json`, ao manifesto das suítes ou a um workflow do GitHub passam a ser mudanças críticas. Precisam do desafio, do veredito assinado e do `aceitar`, como qualquer cenário da política.
- O caminho compara-se sem olhar à caixa e com `./` ou barra invertida resolvidos, porque em Windows e em macOS essas grafias caem no mesmo ficheiro em disco. Pela mesma razão, `./forge.risco.json` e `Forge.risco.json` contam como a própria política e pedem o cenário `mudança da política`.

A lista só protege projetos com política. Sem `forge.risco.json` no destino não há chave contra a qual conferir uma assinatura, e o controlo continua desligado: um ticket que mude o verificador entrega como antes.

### Quem define o resultado e quem aprova

Um teste de aceitação traduz o requisito em um resultado observável. Antes de ler a solução, o responsável pelos testes deriva exemplos e casos de erro da especificação. Uma compra repetida com a mesma identificação, por exemplo, deve gerar um único pedido se essa for a regra do produto. O implementador pode criar seus próprios testes e repetir os de aceitação. O revisor compara o resultado com a especificação e procura um caso que os testes deixaram de fora.

Para proteger o teste do exemplo, primeiro incorpore `e2e/checkout.spec.mjs` no destino. Depois liste o ficheiro em `testes_aceitacao` na política do destino. Esse campo opcional aceita caminhos relativos exatos, com barras simples, sem padrões. O teste precisa existir como ficheiro regular nas duas versões. Uma mudança no teste exige revisão crítica. Atualize o teste e o código do mesmo cenário em entregas separadas, inclusive ao juntar lotes. Para renomear ou substituir um teste, revise primeiro a política e o mapeamento de execução.

Em `forge.risco.json`, substitua o exemplo de `revisor` pelo e-mail que o responsável pela chave usa no Git. O desafio já traz essa identidade. O Forge rejeita uma assinatura válida com outro nome ou e-mail, mesmo que o autor tente escolher um apelido na hora de assinar. Sem esse campo opcional, o revisor continua declarando a própria identidade no veredito. Proteja a política no servidor e revise qualquer troca de chave ou de responsável.

O desafio inclui a lista de testes na prova assinada. Com `testes_aceitacao` ativo, o Forge exige histórico completo e recusa um revisor que conste na autoria da mudança ou no histórico dos caminhos de teste no destino. Nomes alternativos no Git, contas compartilhadas e autoria anterior a uma troca de caminho limitam essa comparação. A checagem de autoria não executa os testes. Para exigir a execução, ative `entrega_e2e.ligado` e mapeie o cenário como indicado acima.

Em **máquina única** (um único responsável a operar os subagentes), as *worktrees* dos implementadores herdam por omissão o `user.name` e o `user.email` globais do responsável: se coincidirem com o `revisor` de `forge.risco.json`, `verificar()` recusa qualquer aprovação crítica por autoria própria. Para evitar esse bloqueio sem alterar o checkout principal nem a configuração global, execute `node forge/motor/risco.mjs identidade-agente <worktree>` (com `--papel`, `--nome` e `--email` opcionais; por omissão `Forge (<papel>)` e `forge-<papel>@forge.invalid`, usando o domínio reservado `.invalid`). O comando exige uma *worktree* ligada, ativa `extensions.worktreeConfig` e grava `user.name`/`user.email` localmente via `git config --worktree`, recusando fechado caso a identidade coincida com `revisor`. Esta separação resolve o bloqueio de fluxo e previne enganos em máquina única; a independência real contra falsificação continua a exigir manter a **chave privada Ed25519** fora do ambiente dos implementadores (e, em equipas, identidades Git distintas por pessoa).

## Testes intermitentes: uma regra para todos os formatos

Um teste vermelho só é tratado como intermitente quando a mesma sequência em que ele falhou volta a ser executada e ele passa nela. Passar sozinho nunca basta, porque um teste que depende do anterior passa isolado e continua a falhar no conjunto. A regra vale nos três caminhos que podem absolver um vermelho.

| Caminho | Sequência repetida | Resultado quando passa na repetição | Resultado quando falha de novo |
|---|---|---|---|
| Repetidor do perfil, dentro de uma unidade | o bloco inteiro, até duas vezes | intermitente (`flaky`), com issue; a unidade só fica verde quando uma execução do bloco inteiro passa toda | a unidade fica vermelha |
| CARGA do merge verificado, execução local | o teste isolado três vezes e, depois, a unidade inteira na junção | `CARGA`, com issue; não reprova | `NOVA FALHA` |
| Complemento local do modo CI | a linha completa do complemento, até duas vezes | intermitente, com issue | o complemento fica vermelho |

A CARGA exige as duas provas: três execuções isoladas verdes e a unidade inteira verde. Ela está disponível em todo tipo de suíte que tenha um caminho de isolamento: comando em lista ou em texto, formato `tap`, suíte `node-test` e os formatos do perfil com o gancho `isolar`. Testes saltados ou marcados como `todo` não impedem a CARGA quando as contagens de passados mais falhados, de saltados e de `todo` são iguais na execução que falhou e na que confirma. Contagens diferentes resultam em `NOVA FALHA`. Num comando `tap` escrito em texto, o título do teste vai para o shell num padrão que só leva à letra letras e algarismos ASCII, espaço, `_` e `-`; os outros caracteres vão como `\uXXXX`. Por isso aspas duplas, `%`, crase, `$`, barra invertida, `!` e quebra de linha no título não impedem a CARGA. No repetidor do perfil, uma repetição com outro conjunto de testes, outros saltados ou uma falha que não existia na primeira execução não vale como prova.

Numa suíte `node-test`, cada ficheiro de teste é uma unidade (e cada bloco, quando o manifesto divide o ficheiro em blocos), mas o id do teste é `<suíte>::<título>`, sem o ficheiro. Quando o mesmo id fica vermelho em mais de uma unidade, cada vermelho é avaliado na própria unidade: o isolado corre no ficheiro em que ele falhou, a unidade inteira corre nesse ficheiro e nesse bloco, e um flaky de carga num ficheiro nunca absolve o teste de mesmo título que falha em outro. As linhas `CARGA` e `NOVA FALHA` dessas suítes trazem a unidade depois da suíte, por exemplo `NOVA FALHA unit::carga (unit, web/lib/a1.test.mjs)`. Quando o mesmo id sai `CARGA` em mais de uma unidade, a issue é uma só, e o registo traz o log de cada unidade com o nome dela.

A variável `FORGE_REPETIR=0` desliga todas as repetições: uma execução só, e a falha continua falha.

### Árvore limpa

Na CARGA e no complemento, as repetições correm na worktree descartável da junção. Antes de cada repetição o Forge repõe o estado em disco que a primeira execução mudou. Ficheiros e pastas novos, não rastreados ou ignorados, são apagados. Ficheiros rastreados que foram alterados ou apagados voltam ao commit. A comparação usa a lista de `git status --porcelain --ignored` tirada antes da primeira execução, na qual uma pasta inteira não rastreada ou ignorada aparece como uma única entrada. Quando é o executor que instala as dependências (o `prepara` do manifesto), a lista é tirada logo depois da instalação, para que elas não sejam apagadas. Se a árvore não puder ser reposta, a repetição não vale como prova e o vermelho permanece.

Limites conhecidos:

- O que a execução altera dentro de uma pasta ou de um ficheiro ignorado ou não rastreado que já existia antes da primeira execução não é reposto. As dependências ligadas à worktree ficam nesse grupo de propósito.
- A pasta `.forge/` da worktree fica fora da reposição. Ela guarda os resultados, os logs e a retoma que o merge verificado ainda lê.
- O repetidor do perfil repete o bloco na mesma árvore, sem repor nada, porque não tem worktree descartável.
- Fora da raiz de um repositório Git não há estado para comparar. Nesse caso a repetição corre sem reposição.
- A reposição apaga também o que outras suítes geraram na worktree depois do início da junção, por exemplo uma pasta de build ignorada pelo Git. Uma suíte que precise de um artefato deve gerá-lo no próprio comando.
- Numa suíte lida em TAP (formato `tap` ou suíte `node-test`, com o comando em lista ou em texto), um teste cujo título contém ` > ` ou um separador de linha Unicode (U+2028, U+2029) não é isolado, e o vermelho fica como `NOVA FALHA`. O id usa ` > ` para separar os grupos do nome, e o leitor do TAP não lê um título com esses separadores. O limite é anterior à regra única e é igual nos dois modos de escrever o comando.
- As repetições do bloco contam para o `limite_s` da unidade. O limite precisa comportar até três execuções do bloco quando há vermelho.

### Modo CI

No modo CI não existe CARGA. O conjunto correu num runner remoto, e uma repetição no computador local não comprova o que aconteceu lá. Um teste que falha na junção e passa no destino resulta em `NOVA FALHA`, e a saída traz uma linha que começa por `merge-verificado: CARGA não avaliada no modo CI` com o motivo. A intermitência dentro de uma unidade da CI é tratada pelo repetidor do perfil, que repete o bloco inteiro. Para avaliar a CARGA, execute o merge verificado com `--local`.

## Medição

Consulte as [provas controladas](provas-controladas.md) para validar uma instalação remota e repetir o experimento com um conjunto independente.

Na revisão, registre o comando já existente que deveria detectar o defeito ou crie uma ocorrência com o caso de origem. Antes de fechar a ocorrência de prevenção, reproduza o erro no estado anterior, execute a correção e registre os resultados. Três revisões sem achados exclusivos são um sinal para investigar o rendimento. Confira defeitos posteriores antes de reduzir a revisão.

Referências de método: [pstack, verificação por outro agente](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/shipping.md), [Matt Pocock, divisão e migração de tarefas](https://github.com/mattpocock/skills/blob/main/skills/engineering/to-tickets/SKILL.md), [avaliações de agentes da Anthropic](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) e [métricas de produção DORA](https://dora.dev/guides/dora-metrics/).

### Modelo por rota de risco (experimental, opt-in)

O campo opcional `modelos_por_rota` em `forge.config.json` vem desligado por padrão (`default: {}`), mantendo o comportamento da ADR-0017 (todos os fluxos usam `modelos.<papel>` quando o projeto não configura rotas). Quando configurado, aceita os cinco papéis (`orquestrador`, `implementador`, `merge`, `revisores`, `observador`) e as quatro rotas (`rapido`, `padrao`, `completo`, `critico`), fazendo fallback para `modelos.<papel>` (ou vazio/`null` quando ausente). A resolução pode ser consultada com `node forge/config.mjs --modelo-para <papel> <rota> [--raiz <dir>]`.

Esta opção é experimental e resulta da decisão de 14/12 (origem: `banco2/RESULTADOS-CONDICOES.md`, onde sessões isoladas de um ticket com modelo menor e a frase dos consumidores no pedido acertaram 45/48 e 41/48, mas fora do pipeline real com orquestrador). Por essa razão, permanece opt-in e sujeita à medição real na Etapa 1 antes de qualquer alteração aos modelos por omissão do `forge init`.
