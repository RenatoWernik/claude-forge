# ADR-0020: Forge agnóstico à stack: perfis só de dados, detetor e vários perfis por pasta

- Estado: proposta (por aprovar pelo orquestrador). O princípio é decisão do responsável (09/12/2026, no chat): o Forge v2 adapta-se a qualquer stack e a qualquer projeto, sem ficar preso a Python + TypeScript.
- Data: 2026-12-09
- Pergunta ao responsável: não (o princípio é dele; o que se segue é desenho).
- Emenda: a ADR-0004 (a frase «o núcleo só conhece globs, grupos e formatos de saída das ferramentas») e o local dos adaptadores da ADR-0009 (ver Consequências).

## Contexto
A ADR-0004 separou o núcleo dos perfis, mas o único perfil planeado é o `web-python-ts` (P19, P20), e a issue #4 (perfis por stack e níveis) estava no backlog. Na `main` 5ec4f3f o núcleo ainda nomeia ferramentas de uma stack: uma pesquisa com uma lista inicial de termos dá 104 ocorrências em 27 ficheiros de `nucleo/`, `bin/` e `modelos/`. Os casos que mudam comportamento (lista conhecida em 5ec4f3f; o oráculo é o verificador da decisão 1, não esta lista):
- o executor conta passados, falhados e saltados só nos formatos `pytest` e `playwright`, e liga o `repetidor` e o `flaky` pelo nome desses formatos;
- o merge verificado lê os ids das falhas e isola um teste só nesses dois formatos, e os partilhados do #478 trazem os manifestos de dois gestores de pacotes;
- o `mv-ci` reconhece o salto por plataforma de um só executor de testes; o `ci-matriz` traduz o lançador de um só gestor de pacotes; o `flaky.mjs` do núcleo só lê relatórios de um executor de E2E;
- o floor-guard e as regras do núcleo do portão conhecem os marcadores de salto e de supressão e os ficheiros de configuração de testes de duas linguagens: numa terceira, um teste saltado passa sem `Limiar-revisto`;
- o `forge init` instala o `web-python-ts` por omissão;
- cinco módulos (`cache-deps`, `ci-matriz`, `limpar-testes`, `preflight`, `portao`) leem o perfil cada um à sua maneira, e só UM (`perfil_stack`).

## Decisão

1. **O núcleo nunca nomeia uma linguagem.** Nem linguagem, nem executor de testes, gestor de pacotes, lockfile, framework ou serviço de um perfil: no código, nos comentários, nos esquemas e nos modelos (âmbito: `nucleo/` sem `nucleo/testes/`, `bin/`, `modelos/`, `skills/`). Exceções fechadas, escritas no verificador: o Node (o runtime do Forge, ADR-0003), `node --test` e o TAP (as suítes do próprio Forge), git/gh e Docker/compose (o mecanismo dos serviços). A checagem é `scripts/verificar-agnostico.mjs` (lista fechada de termos, com corpus no teste), no job `verificar` da CI e no pre-push: o 4.º verificador. O que ainda falta tirar fica em `scripts/agnostico-pendentes.json`, uma lista que só encolhe e diz o pacote que tira cada entrada; a v2.0.0 sai com ela vazia.

2. **Um perfil é dados.** O `perfil.json` declara tudo o que é da stack, em campos novos e opcionais do mesmo esquema:
   - `detecao`: marcadores (globs relativos à pasta; `contem` = ficheiro + expressão regular, para distinguir uma variante pelo conteúdo), `variantes` por ordem de precedência dos lockfiles, `ignorar`;
   - `comandos` por variante: `instalar`, `testar`, `lint`, `build`, `e2e` (texto, lista, ou `{ posix, windows }`; `null` = por preencher);
   - `formatos` dos resultados (decisão 3);
   - `dependencias` (já existe: o lock é a chave da cache, a ligação fica na worktree) ou, quando a ferramenta já partilha a cache entre pastas, só a variável que a aponta para a pasta de cache do responsável (em `env`);
   - `ambiente` (já existe: compose e serviço opcionais, variáveis sintéticas, gancho) e `env` (as variáveis por omissão das suítes, que o `forge init` junta ao `env` do manifesto);
   - `ci_preparacoes` (passos bash da CI, com as versões das ferramentas fixadas) e `ferramentas` (os executáveis que o `forge doctor` procura no PATH);
   - `windows_sensivel` (os globs que pedem o complemento local no Windows, #710);
   - `fasquias`: os marcadores de salto, de supressão e de configuração de testes, e os ficheiros de teste, que o floor-guard e o portão leem;
   - `portao_dados`: os comandos destrutivos próprios da stack (por exemplo, o reset de base de um ORM) e os ficheiros de teste da regra do `fix`; o campo `portao` continua a ser o caminho do módulo, como hoje;
   - `partilhados` (#478) e `entrega` (decisão 7).

   `suites` e `mapa` continuam obrigatórios: um perfil base traz o `suites.json` e o `mapa-suites.json` modelo com marcadores `{comandos.<x>}`, que o `forge init` resolve pela variante. **Módulos `.mjs` só por exceção, numa lista fechada de ganchos:** `seletor` (no mapa), `repetidor` e `flaky` (no manifesto), e `instalador_deps`, `preflight`, `ambiente.gancho`, `portao`, `entrada_fila`, `check_ticket`, `e2e.servidor` e o `isolar` de um formato (no perfil). A lista vive numa constante do núcleo (`nucleo/ganchos.mjs`) que os três leitores aplicam (o esquema do perfil, a validação do manifesto no executor, a do mapa nas afetadas): um campo de módulo fora dela é erro em qualquer dos três. **Um perfil que o detetor pré-preenche não tem nenhum `.mjs` e leva um lote inteiro:** sem `dependencias`, o `comandos.instalar` corre na worktree descartável antes das suítes (o limite do `prepara`, 900 s); sem `isolar`, o merge verificado reproduz a unidade inteira no destino (já o faz hoje quando o formato não isola); sem `seletor`, a seleção é por grupo (pasta), conservadora.

3. **Formatos de resultado.** O núcleo conhece três: `codigo` (só o código de saída), `tap` e `resumo`. Um formato `resumo` declara-se no perfil:
   - uma ou mais expressões regulares com grupos nomeados (`passados`, `falhados`, `erros`, `saltados`, `total`), com `passados = total − falhados − erros − saltados` quando falta;
   - um modo: `ultima` (a última linha que bate), `soma` (todas as que batem) ou `ocorrencias` (linhas contadas por classe);
   - opcionais: `falha_id` (a expressão do id de um teste vermelho, para o merge verificado), o gancho `isolar`, `repetivel` e `relatorio` (o que liga o `repetidor` e o `flaky`).

   **Campos que o P19a acrescentou (aceites pelo orquestrador a 09/12):** `falha_id` é um objeto `{ "expressao": "…(?<id>…)…", "limpar": ["<regex>"] }` (o grupo `id` dá o nome como a ferramenta o escreve, para o `testes-ci`; o `limpar` tira o que um merge desloca, ex.: linha:coluna, para o id do merge verificado); `linha` (a expressão das linhas candidatas do modo `ultima`); `id_alvo` (o id de um vermelho é um alvo que corre sozinho, na entrada da fila); `salto_plataforma` = `{ ficheiros, expressao, flags?, alvos, tirar? }` (o complemento Windows do `mv-ci`), validado; o gancho `isolar` é um script (JSON `{ comando, id }` na entrada, `{ comando }` ou null na saída), para o merge verificado o chamar de forma síncrona; e, fora dos formatos, `ci_traducoes` = `[{ de, para, barras? }]` (a tradução do lançador do cmd.exe para Linux). Uma saída que nenhuma expressão lê dá «erro» com «contagens: não lidas», também com saída 0 (mais estrito que o «⇔»; aceite).

   Os formatos `pytest` e `playwright` de hoje passam a declarações `resumo` do `web-python-ts`, com os testes atuais como oráculo. **Regra contra o verde falso:** vermelho ⇔ saída ≠ 0 ou falhados > 0; uma saída que nenhuma expressão lê dá «contagens: não lidas», nunca «0 saltados». Um formato do catálogo só fica `verificado: true` com a saída real de uma corrida da CI versionada no perfil; os outros ficam `false` e o `forge doctor` avisa. O JUnit XML fica fora da v2.0 (issue): a linha de resumo das ferramentas já cobre os 10 ecossistemas sem dependências novas.

4. **Detetor.** `nucleo/detetor.mjs`, genérico (o conhecimento é o bloco `detecao` dos perfis):
   - lê a árvore pelo `git ls-files --cached --others --exclude-standard` (respeita o `.gitignore`), até 4 níveis, menos os `ignorar` dos perfis; fora de um repositório git, ou se o git falhar, percorre o disco com os mesmos `ignorar` e junta um aviso;
   - em cada pasta, os perfis cujos marcadores batem; os marcadores são relativos à pasta candidata e podem ter subpastas ou `**/`, por isso um perfil com marcadores em várias subpastas (um perfil completo) bate na pasta mais próxima que os contém todos (normalmente a raiz); a variante pela ordem dos lockfiles declarada no perfil (lockfiles de duas variantes → a primeira, com um aviso; nenhum lockfile → a variante por omissão, com um aviso);
   - no mesmo ecossistema ganha a pasta mais perto da raiz (workspaces, módulos e soluções têm a raiz na raiz); ecossistemas diferentes coexistem (decisão 5);
   - um perfil completo concorre pelas mesmas regras, ordenado pelo número de marcadores que batem (o mais específico primeiro; empate pelo nome);
   - devolve propostas `{ perfil, variante, pasta, evidencias, avisos }`, determinísticas; nunca lança nem escreve (um ficheiro ilegível vira aviso).

   O `forge init` e o `forge aterrar` mostram a proposta e só escrevem com confirmação, `--sim` ou `--perfil <nome>[@<pasta>]` (P21, P22). A proposta escolhida instala o perfil em `forge/perfis/<nome>/` com a variante resolvida e gera o manifesto e o mapa do projeto.

5. **Monorepos.** O `perfil_stack` do `forge.config.json` continua obrigatório e passa a aceitar, além do texto de hoje (que vale `[{ perfil, pasta: "." }]`), uma lista `[{ perfil, pasta, variante }]`. Um carregador único (`nucleo/perfis-stack.mjs`) substitui os cinco de hoje. Os ganchos de cada perfil correm pela ordem da configuração; as suítes geradas chamam-se `<pasta>-<suíte>`, com `grupo: <pasta>` e a raiz do grupo no mapa; os serviços compose dos perfis juntam-se num ficheiro, e dois serviços com o mesmo nome são erro com a correção.

6. **Stack desconhecida.** Sem proposta, o perfil é o `generico` (comandos `null`, formato `codigo`). O `forge doctor` sai 0 com um AVISO por campo por preencher (o ficheiro e o campo); o executor sai 2 (uso) com a mesma correção enquanto o `testar` for `null`. Nunca uma exceção.

7. **O `web-python-ts` é o primeiro perfil completo, sem caso especial.** Valida pelo mesmo esquema, é detetado pelas mesmas regras e é, na v2.0, o único com servidor do E2E, seletor fino e entrega. Os adaptadores de entrega da ADR-0009 (`cloud-run`, `fly`, `railway`, `render`, `vps`, `outro`) não dependem da linguagem: passam a uma pasta neutra (`nucleo/entrega/adaptadores/`, instalada em `forge/entrega/`), e o perfil declara só o artefacto (`entrega.imagem`: o Dockerfile e o contexto) e, quando tem front, o destino dele. Um perfil sem `entrega` dá um AVISO do doctor.

## Catálogo da v2.0: 10 ecossistemas e o genérico
Perfis base em `perfis/stack/<nome>/perfil.json`, só com dados. «Reconhecido» = no corpus do detetor (P19c). «Provado» = um lote de 2 tickets na matriz da CI (P25b). Os comandos e as expressões são proposta até a primeira corrida da matriz os confirmar.

| Perfil | Marcadores | Variantes (lockfile, por precedência) | Testes por omissão | Formato | Dependências | Na matriz |
|---|---|---|---|---|---|---|
| `node-ts` | `package.json` (+ `tsconfig.json` → suíte de tipos) | bun (`bun.lock`, `bun.lockb`), pnpm (`pnpm-lock.yaml`), yarn (`yarn.lock`), npm (`package-lock.json`; sem lockfile: npm + aviso) | o script `test` do `package.json`, pelo gestor; sem ele, `node --test` | `tap`, ou `resumo` quando o script nomeia um executor conhecido, senão `codigo` | `node_modules` na pasta | sim (npm) |
| `python` | `pyproject.toml`, `requirements*.txt`, `setup.py` | uv (`uv.lock`), poetry (`poetry.lock`), pip (`requirements*.txt`) | `pytest` quando declarado; senão `python -m unittest` | `resumo` | `.venv` na pasta | sim (pip) |
| `go` | `go.mod` (`go.work` na raiz) | — (`go.sum`) | `go test -v ./...` | `resumo` (ocorrências) | cache da ferramenta | sim |
| `rust` | `Cargo.toml` | — (`Cargo.lock`) | `cargo test` | `resumo` (soma) | cache da ferramenta | sim |
| `jvm` (Java/Kotlin) | `pom.xml`; `build.gradle(.kts)`, `settings.gradle(.kts)` | maven (`mvnw` se existir), gradle (`gradlew` se existir; lock `gradle.lockfile` ou os ficheiros de build) | `mvn -B test`; `gradle test` | maven `resumo` (soma); gradle `codigo` + aviso «sem contagens» | cache da ferramenta | sim (maven) |
| `dotnet` | `*.sln`, `*.slnx`, `*.csproj`, `*.fsproj` | — (`packages.lock.json`, senão os projetos) | `dotnet test` | `resumo` (soma) | cache da ferramenta | sim |
| `ruby` | `Gemfile` | — (`Gemfile.lock`) | `bundle exec rspec` com `spec/`; senão `bundle exec rake test` | `resumo` | cache da ferramenta | sim, se a preparação couber (P25b) |
| `php` | `composer.json` | — (`composer.lock`) | o script `test` do composer; senão `vendor/bin/phpunit` | `resumo` | `vendor/` na pasta | sim, se a preparação couber (P25b) |
| `dart` | `pubspec.yaml` | dart; flutter (o `pubspec.yaml` declara o SDK flutter: `contem`) | `dart test`; `flutter test` | `resumo` | cache da ferramenta | não (só reconhecido) |
| `elixir` | `mix.exs` | — (`mix.lock`) | `mix test` | `resumo` | `deps/` e `_build/` na pasta | não (só reconhecido) |
| `generico` | nenhum (é o que sobra) | — | `null` (por preencher) | `codigo` | — | sim («desconhecida») |

Monorepo: cada pasta com marcadores dá uma entrada; a matriz prova `go` em `api/` + `node-ts` em `web/` (um par que não é a forma do `web-python-ts`, para a proposta da matriz não depender da especificidade). O `web-python-ts` (completo) concorre com a decomposição por pasta pela regra da especificidade (decisão 4), com um caso no corpus do detetor que fixa a proposta.

## O que fica fora da v2.0
- Servidor do E2E, seletor fino e entrega nos perfis base (só o `web-python-ts` os tem); Dockerfiles modelo por ecossistema (issue).
- O JUnit XML (issue).
- Windows na matriz (o `FORGE_CI_WINDOWS` continua desligado, ADR-0007).
- Os níveis leve/completo da issue #4. Estimativa (não medida): ~550 linhas de código + testes (o `nivel` no esquema; o init e o doctor por nível; blocos condicionais no renderizador dos modelos, que hoje só conhece marcadores de configuração e erra nos desconhecidos; os modelos e o `modelos.test` por nível; a 2.ª instalação no rascunho), mais uma decisão do responsável sobre o que o «leve» instala. É um M, acima do teto de 1 S: fica na #4. Os passos com «Pular se» do P21 deixam-no barato depois da v2.0.

## Riscos (os que mudam a decisão)
1. **Verde falso por um formato mal lido.** Uma expressão que não bate daria 0 falhados. Mitigação: a regra contra o verde falso (decisão 3) com teste de propriedade, e as contagens EXATAS de cada fixture na matriz.
2. **Deteção errada.** Mitigação: a proposta aparece antes de qualquer escrita, `--perfil` corrige-a, o corpus tem lockfiles em conflito, workspaces e monorepos, e o doctor avisa quando a variante deixa de bater com os lockfiles.
3. **Catálogo sem prova real.** Dart/Flutter e Elixir, e as variantes pnpm, yarn, bun, uv, poetry e gradle, ficam só reconhecidos. Mitigação: `verificado: false` e um aviso do doctor até uma corrida real.
4. **Prazo de 48 h.** São 4 pacotes a mais (P19a, P19b, P19c, P25b). Mitigação: P19b e P21 começam já (o detetor entra no P21 por um seam), P19 e P19c correm em paralelo, e a emenda do PLANO (§6.4) traz a ordem de corte.

## Porquê
Dados validam-se com o esquema e testam-se com um perfil falso, como a ADR-0004 já defendia; faltava tirar do núcleo o que ainda era de uma stack e dar ao `forge init` uma forma de preencher o perfil sozinho. A linha de resumo das ferramentas cobre os 10 ecossistemas sem dependências novas, ao passo que o JUnit pedia um leitor de XML e plugins em metade deles. A regra contra o verde falso faz com que um formato mal declarado só possa custar contagens, nunca esconder um vermelho. O verificador transforma a frase «o núcleo nunca nomeia uma linguagem» numa checagem com lista fechada.

## Consequências
- Pacotes (PLANO §6.4): P19a (motor sem linguagem, M), P19b (portão e floor-guard sem linguagem e o verificador, M), P19c (perfis só de dados, catálogo, detetor, vários perfis por pasta, L) e P25b (matriz de prova por stack, M), novos; o P19 passa a «`web-python-ts`, o primeiro perfil completo»; o P20 leva os adaptadores para a pasta neutra; o P21 e o P22 usam o detetor; o P26b prova o `forge aterrar` numa stack que não é Python nem TypeScript; o P26c exige `scripts/agnostico-pendentes.json` vazio.
- `docs/tabela-de-ambito.md`: secção 12; a linha do executor deixa de dizer que os formatos `pytest`/`playwright` ficam no núcleo.
- Na aprovação: a ADR-0004 e a ADR-0009 ganham a linha «emendada pela ADR-0020» (o local dos adaptadores escrito na ADR-0009 só muda com esta aprovação).
- A barra de cada pacote passa a 4 verificadores (`dados-pessoais`, `especificos`, `notice`, `agnostico`) a partir do P19b. Uma entrada nova na lista de pendentes é uma lista de exceções que cresce: pede `Limiar-revisto: #<issue>` (floor-guard, P08). Os pacotes começados antes da emenda (P11, P12, P15) juntam-se com 3 verificadores; se chegarem depois do P19b, o que nomearem entra na lista nesse commit de junção, com o trailer e o dono (P19a ou P19c).
- Nomes que mudam, com os mesmos vereditos: `FORGE_REPETIR_PYTEST` → `FORGE_REPETIR`, a linha `pytest-repetir: flaky …` → `forge-repetir: flaky …`, e o `forge/motor/flaky.mjs` (leitor do relatório do E2E) passa a gancho `flaky` do `web-python-ts`; o `forge init` deixa de escrever `perfil_stack: "web-python-ts"` por omissão (P21). Os testes que os citam mudam no mesmo commit, com o motivo (lista no PLANO §6.4).

## Emenda (09/12, v2.0.2; decisão do orquestrador): `ci_acoes`
O perfil de stack ganha o campo opcional `ci_acoes`: ações oficiais do GitHub, fixadas por SHA no job `prova-stacks`, para os runtimes cujo pacote do apt depende da versão da distribuição (`[{ "uses": "<dono>/<repo>", "with": { <versões fixadas> } }]`). Os `ci_preparacoes` continuam a ser passos bash, mas nunca instalam um pacote do apt com a versão no nome. Caso de origem: o run 48301086421 (`ubuntu-latest` = ubuntu-26.04) falhou em python, ruby e php, que instalavam pacotes que só existem na 24.04. Oráculo: `node --test evals/testes/ci-acoes.test.mjs` (PLANO §6.6).

## Emenda (09/12, issues #6 e #3; decisão (a) do orquestrador)
- **Material de terceiros no `verificar-agnostico`.** O texto de terceiros copiado tal e qual não conta como o núcleo a nomear uma stack. Fica fora do âmbito só a pasta que tem a licença própria (LICENSE, LICENCE ou COPYING, a mesma regra do `verificar-notice`) e que está na 1.ª coluna da tabela «## Material de terceiros incluído» do `NOTICE.md`. Continuam a contar a pasta listada sem licença, a pasta com licença que não está listada e o caminho só citado noutro sítio do NOTICE (o texto das partes adaptadas no núcleo). Oráculo: `node --test scripts/testes/verificar-agnostico.test.mjs` (caso de origem: a skill humanizer copiada).
- **Campo `janelas` do perfil de stack.** A checagem das janelas escondidas (`nucleo/portao/janelas-escondidas.mjs`) só conhece o runtime do Forge e as pastas neutras (`.git`, `.forge`, `dist`, `build`). O perfil declara o resto em `janelas`: `ignorar` (as pastas da stack que a varredura salta) e `linguagens` (`nome`, `ficheiros`, `comentario`, `aspas_triplas`, `chamadas`, `nunca`, `escondida`, `dica`). O esquema está em `nucleo/esquemas/perfil-stack.schema.json` e a leitura em `lerDadosDosPerfis`/`janelasDoProjeto` de `nucleo/portao/fasquias.mjs`. Sem perfil, só se varre o runtime do Forge. O perfil de teste traz os dados de antes e os casos dão o mesmo veredito (`node --test nucleo/testes/janelas-escondidas.test.mjs`). O `web-python-ts` recebe os dados no P19; até lá, um projeto nesse perfil não varre a linguagem extra nem salta as pastas da stack.
