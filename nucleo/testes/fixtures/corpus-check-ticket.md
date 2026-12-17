# Corpus do check-ticket (P15; porta do corpus do projeto anterior, #205, critério 3)

As falhas mecânicas reais que o `forge/motor/check-ticket.mjs` tem de apanhar, cada uma com o passo que a deteta e o teste que a reproduz
(`nucleo/testes/check-ticket.test.mjs`, salvo onde se diz outro). Dá saída 1 e uma linha `FAIL` com a causa; um ticket limpo dá saída 0.
No projeto anterior os ataques eram testes do crítico em Python (`test_critico_fix205_r0.py`, c00–c09); aqui são testes em Node sobre um projeto sintético com o perfil
web-python-ts, cujo gancho `check_ticket` dá os passos de linguagem.

| Classe | O que aconteceu | Passo | Teste |
|---|---|---|---|
| variável em falta no ambiente | a suíte arrancou sem uma variável do manifesto (`ambiente`) e falhou a meio | ambiente (núcleo) | c01 |
| migração repetida | duas migrações com o mesmo número, uma nova contra uma existente ou duas novas | migrações (perfil) | c02 |
| ataque alterado | um ataque da Ronda −1 foi alterado ou apagado no ramo do desenvolvedor | ataques (núcleo, globs do perfil) | c03, c03b |
| instalação do node ausente | worktree nova sem a ligação da `node_modules`, ESLint e `tsc` falham | ambiente (perfil) | c04 e c05 |
| teste de uma worktree errada | `PYTHONPATH` a apontar para o código de outra worktree: os testes passam contra o código errado | ambiente (perfil) | c04 e c05 |
| ficheiro em UTF-16 | um ficheiro de texto gravado em UTF-16 (PowerShell 5.1 `>`), o `git diff` trata-o como binário | ficheiros (núcleo) | c06 |
| lista exata desatualizada | uma lista exata de ficheiros ou rotas num teste não foi atualizada com o ticket: o teste da suíte afetada falha | afetadas no ramo (núcleo) | passo 8 |
| migração repetida contra a ponta da base | outro ticket integrou o mesmo número depois de o ramo nascer, por isso o diff contra o merge-base não o mostra | migrações (perfil) | `check-ticket-migracoes.test.mjs` |
| lock divergente | o lock difere do manifesto (`package-lock.json` / `package.json`, `<x>.lock` / `<x>.txt` com os `-r`) | locks (perfil) | c08 |

Sem falso positivo (c00): migrações `0010` repetidas de antes, ataque novo adicionado, PNG no diff, extras e nomes normalizados nos requirements,
segunda corrida e `PYTHONPATH` dentro da worktree. Duas falhas na mesma corrida aparecem as duas (c09). As 8 linhas saem sempre, pela ordem, também
depois de um FAIL no passo 1 e com uma base que não existe; sem o gancho no perfil, migrações, ataques e locks dizem «não se aplica».
