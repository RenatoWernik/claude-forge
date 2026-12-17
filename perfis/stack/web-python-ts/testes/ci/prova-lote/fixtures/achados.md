# Fecho do lote-pesquisa

> Texto fixo da prova P26a do Forge: o que os revisores (`code-review` + `ponytail-review` sobre o ramo de integração) e o `speckit-converge` escreveriam.

Entrada: lote-pesquisa (tickets #{{T1}} e #{{T2}})

| Achado | Uma checagem existente o apanharia? | Issue virar-checagem |
|---|---|---|
| A pesquisa do #{{T2}} casava maiúsculas (LIKE) e falhava com os nomes em minúsculas do #{{T1}} | sim, `node forge/motor/merge-verificado.mjs {{R2}} lote-pesquisa` (recusou a 1.ª entrega com NOVA FALHA) | — |
| Um `q` com `%` ou `_` funciona como curinga (`q=%` devolve tudo) | não | #{{ISSUE}} |

O `speckit-converge` não acrescentou tarefas. O achado 2 fica na issue: está fora do âmbito da spec 001 e nenhum teste o cobre ainda.
