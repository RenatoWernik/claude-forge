# ADR-0007: Runner da CI configurável por variável, com a Ubicloud como recomendação

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: sim (pergunta 2: conta e custo).

## Contexto
Decisão 5 do brief: GitHub Actions com runner configurável, Ubicloud recomendada, e tudo o que puder correr na CI corre lá (decisão do responsável de 07/12). No projeto anterior o runner padrão é `ubicloud-standard-2`, com `ci_runner` por unidade e um input `runner` no disparo à mão; os minutos do GitHub acabaram (`projeto-anterior`, #545). A Ubicloud exige a app instalada na conta ou organização do GitHub e uma conta paga.

## Opções
1. **Variável do repositório `FORGE_RUNNER`** (vazio = `ubuntu-latest`), input `runner` no disparo à mão, `ci_runner` por unidade; o instalador propõe a Ubicloud quando o perfil do responsável a tiver.
2. Fixar a Ubicloud no modelo: quem não a tem fica com jobs à espera para sempre.
3. Fixar `ubuntu-latest`: gasta os minutos do GitHub, que no repositório privado do responsável já acabaram.

## Recomendação
Opção 1.

## Porquê
Funciona para qualquer pessoa (padrão do GitHub) e para o responsável (Ubicloud por variável), sem editar o YAML; a regra do projeto anterior «o tipo mais barato que passe» fica como texto do guia.

## Consequências
- O `forge init` pergunta (ou lê do perfil) o runner e escreve a variável com `gh variable set`.
- Windows na CI: decide-se junto com a #633 do projeto anterior (formulário de 07/12 21:34, pergunta 6, resposta b); até lá o job `instalacao-windows` fica atrás de `FORGE_CI_WINDOWS=true`.
- Forma no YAML: `runs-on: ${{ vars.FORGE_RUNNER || 'ubuntu-latest' }}`.
- (v2.0.1) No `forge.yml` do próprio Forge, que pode ser público, um PR vindo de um fork corre sempre no `ubuntu-latest`: `runs-on: ${{ (github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository) && 'ubuntu-latest' || vars.FORGE_RUNNER || 'ubuntu-latest' }}`. Código de fora nunca usa o runner pago.
- (P13) No workflow da suíte dos projetos (`modelos/.github/workflows/suite.yml`, instalado em `ci.workflow`) a forma é `inputs.runner || matrix.runner || vars.FORGE_RUNNER || 'ubuntu-latest'`; o merge verificado e o `suite-ci` só despacham um workflow que usa `vars.FORGE_RUNNER` (no projeto anterior, #545: só um que corria na Ubicloud), para nunca gastar em silêncio os minutos do runner do GitHub com um workflow antigo.
- (P13b) A marca só prova que o workflow LÊ a variável: sem ela definida, os jobs caem no `ubuntu-latest`, que num repositório privado gasta minutos pagos. Por isso o `forge doctor` avisa (`AVISO runner da CI`, sem mudar a saída) quando o workflow está instalado, o origin é o GitHub, o repositório é privado e a variável não existe ou está vazia; o cabeçalho do workflow modelo diz o mesmo.
- O Forge_v2 ainda não tem a Ubicloud ligada (07/12; é o responsável que instala a app no repositório): a CI dele corre em `ubuntu-latest` até a variável existir.

## Decisão do responsável sobre o Windows na CI (08/12)
O responsável só autoriza gastar com a CI na Ubicloud, e a Ubicloud não tem runners Windows. Por isso `FORGE_CI_WINDOWS` fica desligado e o job `instalacao-windows` não corre. O Windows é verificado localmente, na máquina do construtor.
