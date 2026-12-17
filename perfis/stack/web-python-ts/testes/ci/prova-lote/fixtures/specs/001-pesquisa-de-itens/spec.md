# Spec 001: pesquisa de itens

> Texto fixo da prova P26a do Forge: faz o papel do que o orquestrador escreveria com `speckit-specify` → `speckit-clarify`.

## Objetivo
Quem usa a lista quer encontrar um item escrevendo só parte do nome, sem se preocupar com maiúsculas.

## Requisitos
- R1. Os nomes dos itens guardam-se em minúsculas: «Pão» e «pão» são o mesmo item (o segundo dá 409).
- R2. `GET /api/itens?q=<texto>` devolve só os itens cujo nome contém o texto. A pesquisa ignora maiúsculas e minúsculas.
- R3. Sem `q`, a lista fica como está (todos os itens, pela ordem de criação).

## Critérios de aceite
- C1. `POST /api/itens` com «Pão» devolve `nome: "pão"`; «Leite» e depois «LEITE» dá 201 e 409.
- C2. Com «Pão de Forma» e «Leite» na lista, `GET /api/itens?q=Forma` devolve só o primeiro.

## Fora do âmbito
Pesquisa no ecrã (o frontend não muda neste lote).
