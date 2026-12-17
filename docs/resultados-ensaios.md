# Resultados medidos: Com Forge vs Sem Forge

Este documento reúne as medições empíricas feitas entre 12 e 15 de dezembro de 2026 para avaliar onde o Forge melhora a fiabilidade, onde acrescenta custo de contexto e o que permanece por medir na fábrica completa. Cada secção indica o desenho do ensaio, os números observados e os respetivos limites.

## Resumo executivo (onde o Forge ganha e onde há *trade-off*)

- **Onde o Forge ganha com evidência medida:**
  1. **Quebras de consumidores (*callers*) em modelos económicos:** sem o mecanismo do Forge, sessões Haiku acertaram **3/48 (6,3%)**; com a frase obrigatória imposta pelo portão no lançamento do subagente, subiram para **45/48 (93,8%)** (`US$ 0,31`, salto de **`15×`**, e `0/8` → `8/8` em `estoque-fefo`, Fisher `p = 0,00016`).
  2. **Integração paralela e regressões (Sonnet):** o `merge-verificado` recusou **8/8** junções paralelas erradas sem mover o destino, travou **4/4** regressões plantadas e elevou a prática de TDD antes de editar de **0/5** para **4/5**.
  3. **Garantias determinísticas e CI viva:** **`10/14`** regras vivem em código (`4/4` bloqueios esperados nas sondas reais de `portao-agy.mjs`, **`4/4`** revisões independentes na Ronda 1 em *worktrees* separadas, **`1.700+`** testes e `9/9` stacks conhecidas a travar o 3.º ticket defeituoso em cada *push*).
- **Onde há *trade-off* honesto (efeito teto):** em tarefas simples de 1 ficheiro com modelo forte (**36/36** no Sonnet) ou num recorte *offline* com especificação fechada (**50/50** em `7,38 min` vs `34,94 min` na orquestração com 12 subagentes), uma sessão única resolve mais depressa e mais barato. Além disso, colar guias longos sozinho aumentou o custo (`4,04×` em 1 ficheiro; `2,41×` nos guias do 5.º ensaio) sem ganho de acerto, motivo pelo qual o Forge moveu as regras críticas para *hooks* e *scripts* determinísticos em vez de prosa longa.

---

## 1. Ensaios comparativos de instruções em tarefas de um ficheiro (Sonnet)

Em dezembro de 2026 foram executados cinco ensaios em tarefas de um único ficheiro (projeto novo, mudança em legado, correção de erro e migração), comparando sessões isoladas sem Forge contra sessões com o texto das instruções do Forge, com acesso de ferramentas desligado e avaliação posterior dos testes reservados em Docker.

| Recorte | Grupo Base (sem Forge) | Com instruções do Forge | Custo estimado (Base vs Forge) | Observação |
|---|---|---|---|---|
| Amostra principal (72 sessões: 12 tarefas × 3 tentativas) | **36/36** aprovadas (`12/12` em `pass^3`) | **36/36** aprovadas (`12/12` em `pass^3`) | `US$ 0,2718` vs `US$ 1,0976` (`4,04×`) | Efeito teto no Sonnet neste tamanho de tarefa; entrada incluiu `100.956` vs `306.089` tokens |
| 5.º ensaio pontuado (48 sessões nos 4 grupos) | **100%** (`60/60` verificações nos 4 grupos) | **100%** com guias completos e com guia reduzido | Guias `2,41×` a base; contexto curto `1,36×` | Guias longos não aumentaram taxa de acerto quando o caso cabia num único ficheiro |

**Limites deste recorte:** sessões avulsas de uma resposta só com `claude -p`, sem orquestrador, sem múltiplos ficheiros, sem portão `PreToolUse` e sem merge verificado.

---

## 2. Ensaio de implementação, integração e bloqueio de regressões (Sonnet)

Num ensaio local com cinco tarefas de implementação (entre elas módulos concorrentes de reserva e entrada de estoque), o integrador usou instalação real, pré-entrega, merge verificado e fecho de lote em repositório Git local:

| Métrica | Base (Git + testes simples) | Com Forge |
|---|---|---|
| Testes reservados aprovados | **18/18** | **17/18** inicialmente; **18/18** após clarificar precedência no pedido |
| Falha observada antes de editar código (TDD) | **0/5** | **4/5** (com contexto reduzido caiu para **0/5**) |
| Regressões intencionais bloqueadas | não testado na base | **4/4** recusadas pelo fluxo de verificação |
| Conflitos lógicos entre 2 módulos concorrentes | não travados automaticamente | **8/8** junções erradas recusadas sem mover o destino |
| Custo estimado informado | `US$ 0,2568` (`147.600` tokens entrada) | `US$ 0,4804` (`326.248` tokens entrada) |

O ensaio também revelou que um requisito ambíguo («dar prioridade ao formato novo» sem nomear as chaves) passou pelos testes do implementador, mas foi recusado quando se ligou a prova E2E no destino especificando o cenário real de coexistência.

---

## 3. Bancos calibrados na classe de erro «consumidor» (Haiku vs Sonnet)

Para superar o efeito teto observado no Sonnet em tarefas curtas, foram construídos dois bancos calibrados especificamente para falhas em que alterar um módulo quebra módulos consumidores que dependem dele.

### 3.1 Banco 1 (`estoque-fefo`, 8 sessões por condição no Haiku)

Em 10 tarefas simples só com o ticket, o Sonnet acertou **20/20** (`US$ 2,61`) e o Haiku **18/20** (`US$ 0,26`), falhando apenas nos consumidores de `estoque-fefo`:

| O que o pedido levava além do ticket (Haiku) | Sucesso | Custo estimado (8 sessões) |
|---|---|---:|
| Nada | **0/8** | `US$ 0,051` |
| Apenas frases de testes e processo | **0/8** | `US$ 0,051` |
| Apenas instrução de TDD | **0/8** | `US$ 0,068` |
| Guias antigos do Forge copiados na pasta | **0/8** | `US$ 0,093` |
| *Brief* curto completo (`risco.mjs brief`) | **8/8** | `US$ 0,094` |
| Só a frase dos consumidores no pedido | **8/8** | `US$ 0,088` |

Teste exato de Fisher entre `0/8` e `8/8`: `p = 0,00016` (bilateral).

### 3.2 Banco 2 (336 sessões no Haiku em 8 tarefas da classe «consumidor», 48 por condição)

| Grupo | Contexto entregue à sessão | Sucesso em 48 | Custo estimado |
|---|---|---:|---:|
| Base (`H`) | Nada além do ticket | **3/48** | — |
| TDD (`HT`) | Frase de TDD no pedido | **8/48** | `US$ 0,25` |
| Guias (`HF`) | Os dois guias antigos como ficheiros a ler | **7/48** | `US$ 0,37` |
| Guia modificado (`HG`) | Frase dos consumidores dentro do ficheiro do agente | **6/48** | `US$ 0,37` |
| Prompt de sistema (`HS0`) | Papel do desenvolvedor no prompt de sistema | **4/48** | `US$ 0,19` |
| Prompt de sistema + 1a (`HS1`) | Papel + frase dos consumidores no passo 1a do guia | **4/48** | `US$ 0,19` |
| **Pedido focado (`HC`)** | **Só a frase dos consumidores no pedido de lançamento** | **45/48** | **`US$ 0,31`** |
| **Prompt + pedido (`HSP`)** | **Papel no prompt de sistema + frase dos consumidores no pedido** | **41/48** | **`US$ 0,31`** |

Nas mesmas 8 tarefas só com o ticket, o Sonnet acertou **16/16**.

**Consequências aplicadas no Forge:**
1. A colocação da instrução importa mais do que repetir regras num guia longo: colocar a frase dentro do ficheiro do agente deu **6/48** (ou **4/48** como prompt de sistema), enquanto colocá-la diretamente no pedido ao subagente subiu para **41/48–45/48**.
2. Em vez de manter a regra apenas em texto, o portão `PreToolUse` passou a exigir deterministicamente a frase dos consumidores no pedido de lançamento do implementador (`Agent`/`invoke_subagent`).
3. O resumo curto do `AGENTS.md` foi cancelado após confirmar perda de adesão ao TDD (`4/5` → `0/5`), e o roteamento por modelo barato tornou-se apenas *opt-in* por rota de risco (`modelos_por_rota`).

---

## 4. Provas determinísticas na integração contínua (sem chamadas pagas)

- Suíte própria do repositório: **1.700+ testes** (`0` falhas e `0` saltados em `node scripts/testes-sem-saltados.mjs`), mais **4 verificadores** de dados pessoais, termos de negócio, atribuições de terceiros e independência de linguagem no núcleo.
- Matriz viva em Linux na CI: `prova-stacks` (10 projetos em Node/TS, Python, Go, Rust, JVM, .NET, Ruby, PHP, monorepo e desconhecida), `prova-aterrar`, `prova-lote` e `perfil-web-python-ts`, além do `instalacao-linux` e do *workflow* `risco.yml` em `PRs`.

---

## 5. Ensaio da Etapa 1 (fábrica completa v2.3.0 vs sessão única em projeto real)

Em 15 de dezembro de 2026 foi executado o comparativo completo no Antigravity entre a fábrica `v2.3.0` (`Forge completo`: orquestrador, autores de ataque antes do código, implementadores com frase dos consumidores `T8`, críticos independentes em modelo forte, *worktrees* isoladas com `identidade-agente`, merges `--no-ff` e portão `portao-agy.mjs`) e uma **sessão única** sem guias nem hooks, em duas cópias Git isoladas do mesmo projeto real de produção (`~7.700` ficheiros rastreados, recorte *offline* Node/TypeScript em 2 módulos acoplados, 4 tickets interligados com 2 defeitos de integração plantados). Todos os vereditos foram medidos fora das cópias por um oráculo oculto de `50` casos de aceitação e regressão.

| Métrica observada | Base (*dry-run*) | Braço A: Forge `v2.3.0` | Braço B: Sessão única | Braço B económico (`flash`) |
|---|---|---|---|---|
| **Oráculo oculto (`50` casos)** | `4 / 50` | **`50 / 50`** (`0` defeitos na `main`) | **`50 / 50`** (`0` defeitos na `main`) | **`50 / 50`** (`0` defeitos na `main`) |
| **Regressão pública *offline*** | Verde | Verde | Verde | Verde |
| **Tempo total de relógio** | `24 s` | `34,94 min` (`4,73×`) | `7,38 min` | `24,27 min` |
| **Subagentes e crítica** | `0` | `12` subagentes (`4/4` Ronda 1) | `0` revisões | `0` revisões |
| **Garantias determinísticas provadas** | — | `4/4` bloqueios em 5 sondas do `portao-agy.mjs`; `7` suítes de ataque pré-código; `4` *worktrees* e identidades separadas | alteração direta na `main`, sem revisor independente | alteração direta na `main`, sem revisor independente |

**Leitura objetiva e limites:**
1. **Efeito teto mantido com especificação fechada:** com modelo forte e contratos sem ambiguidade, tanto a fábrica quanto a sessão única acertaram `50/50`. O ganho prático do Forge neste cenário concentrou-se nas guardas determinísticas (`--no-verify` bloqueado, obrigatoriedade literal da frase `T8` no fim do *prompt*, *worktrees* separadas, ataques antes do código e auditoria independente antes de alterar qualquer asserção pré-existente).
2. **Nota sobre execução económica (`modelos_por_rota`):** o controlo em sessão única com modelo leve (`flash`) também acertou `50/50` em `24,27 min` (`3,29×` mais lento que o modelo forte); no Braço A em modo económico, o Lote 1 completo (`2` tickets, ataques `flash` + dev `flash` + crítico em modelo forte) foi aprovado na Ronda 1, ficando o Lote 2 interrompido para migração de ambiente antes da medição final do oráculo.
3. **Limites:** o ensaio cobriu o recorte *offline* (Node/TypeScript) com cota local (sem contabilização em dólares por *token*) e não incluiu a pilha pesada com servidor externo nem base de dados neste comparativo.
