# ADR-0008: Modo de integração: lotes por omissão, «direto na main» como opção

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não (o kit já decide: «projetos sem lotes não levam estas duas regras»).

## Contexto
O fluxo D-0093 usa um ramo de integração por lote, merge verificado de cada ticket no lote, e o lote entra na main no fecho. O kit da Poteto (camada 3, ponto 5) diz que projetos sem lotes não levam as regras «main junta no lote» e «suíte conjunta».

## Opções
1. **`modo: "lotes"` por omissão; `modo: "direto"` na configuração** para projetos pequenos: o merge verificado ensaia cada ticket contra a main (o `--aplicar` nunca avança a principal, em nenhum modo; P10a) e o orquestrador faz o merge depois do verde, sem lotes prontos nem suíte conjunta; o floor-guard do merge verificado vale no ticket → principal; o portão desliga as regras de lote.
2. Só lotes.

## Recomendação
Opção 1.

## Porquê
O método provado é o dos lotes; projetos de uma pessoa com poucos tickets pagam um custo que não precisam. A diferença fica numa chave, com as mesmas checagens no resto.

## Consequências
- `forge.config.json` tem `modo`; o P10a e o P07 testam os dois.
