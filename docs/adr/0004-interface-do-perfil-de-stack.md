# ADR-0004: Interface do perfil de stack

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Emendada pela ADR-0020 (09/12/2026): o núcleo nunca nomeia uma linguagem; o perfil de stack é só dados (a frase «o núcleo só conhece globs, grupos e formatos de saída das ferramentas» passa à decisão 1 da ADR-0020).
- Pergunta ao responsável: não.

## Contexto
Decisão 2 do brief: núcleo agnóstico com perfis de stack; a v2.0 traz um perfil provado (`web-python-ts`). O risco registado (`forge-v2-requisitos.md`): generalizar o `suites.json` e a regra das afetadas a outro repositório já falhou 8 vezes no projeto anterior.

## Opções
1. **O perfil declara; o núcleo executa.** `perfis/stack/<nome>/perfil.json` com:
   - `suites` (manifesto modelo) e `mapa` (globs → grupos, `sempre`);
   - `ambiente` (como criar o banco de testes: ficheiro compose e serviço; variáveis sintéticas a gerar);
   - `preflight` (módulo do perfil com verificações extra e a correção de cada uma; exporta `preflight({ raiz, suites, manifesto, env, nucleo })` → `{ problemas, env? }`, chamado pelo `forge/motor/preflight.mjs` depois do preflight do núcleo, pelo merge verificado em cada worktree descartável e pela suíte quando o manifesto declara `ambiente`; sem ele, saída 4; P10a, P14a);
   - `portao` (módulo com as regras do perfil e o seu corpus);
   - `entrada_fila` (classes baratas);
   - `check_ticket` (passos de linguagem do `forge/motor/check-ticket.mjs`; exporta, todos opcionais, `ambiente(ctx)`, `migracoes(ctx)`, `locks(ctx)` → `[problemas]` e `ataques(ctx)` → `[globs]`, com `ctx = { raiz, base, mb, ficheiros, perfil, git }`; um passo que falta imprime «não se aplica»; P15);
   - `e2e` (servidor e comando);
   - `entrega` (workflow e variáveis de ativação).
   O núcleo só conhece globs, grupos e formatos de saída das ferramentas.
2. Perfis como código livre (um módulo por perfil com hooks em todo o lado): mais flexível, mas o núcleo deixa de ser testável sozinho.

## Recomendação
Opção 1, com a regra conservadora no núcleo: um ficheiro que nenhum glob do mapa cobre seleciona todas as suítes.

## Porquê
Declarativo dá para validar com um esquema (P02) e para testar o núcleo com um perfil falso (P05); o erro das afetadas no projeto anterior era um mapa fino que falhava em silêncio, e a regra conservadora troca esse silêncio por tempo de CI.

## Consequências
- `nucleo/esquemas/perfil-stack.schema.json` (P02); o perfil `web-python-ts` (P19, P20).
- Um perfil novo é uma pasta mais o seu corpus de afetadas; não mexe no núcleo.
- O P14b acrescentou `dependencias` (o que o `forge/motor/cache-deps.mjs` instala uma vez por hash do lock, com caminhos relativos à raiz do repositório) e `instalador_deps` (o script do perfil que instala cada uma); a lista que manda é a do esquema. O P10b lê também os `dependencias[].lock` na chave da retoma do merge verificado (`forge/motor/mv-retoma.mjs`).
- O P14a acrescentou `ambiente.gancho` (o .mjs que exporta `ambiente({ raiz, projeto, estado, garantePorta, env })` → `{ env, problemas }`, chamado pelo `forge/motor/suite.mjs` depois de gravar os valores sintéticos em `.forge/ambiente-teste.json`; só chama `garantePorta` com o serviço parado) e o argumento `nucleo` do gancho `preflight` (as funções da cache de dependências, para o perfil não importar o núcleo por um caminho relativo). O preflight do núcleo (variáveis do manifesto, disco, vagas, node) corre antes do do perfil; o do `web-python-ts` (`perfis/stack/web-python-ts/preflight.mjs`: contentor próprio, `max_connections`, URL de testes, prefixo do E2E, flag LIVE, `node_modules` pela seleção, Python pelo lock) chegou no P14a, e o compose e o `perfil.json` dele no P19.
