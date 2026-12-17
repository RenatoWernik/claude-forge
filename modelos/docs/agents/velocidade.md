# Velocidade dos tickets

> Medida do processo (secção «Processo de desenvolvimento» do `AGENTS.md`). Quem regista é o orquestrador, em cada ticket. As secções «DORA» no fim
> escreve-as o merge verificado, no fecho de cada lote (`forge/motor/dora.mjs`); não se editam à mão.

## Métrica
Por ticket, as horas (AAAA-MM-DD HH:MM, fuso do projeto) de:
1. **lançado**: o implementador arranca;
2. **entregue**: o implementador diz que acabou (depois do merge da ponta da integração);
3. **na integração**: o subagente de merge junta-o no ramo de integração do lote;
4. **fim do lote**: a revisão de fecho com o `speckit-converge`, as correções e a suíte completa 1× feitos;
5. **na principal**: o orquestrador faz o merge no ramo principal.

Mais as **rondas** (quantas vezes o ticket voltou a um implementador) e os **defeitos depois** (bugs encontrados depois do merge na principal, com a issue).
A DORA lê a coluna «Defeitos depois» desta tabela pelo número do ticket (`#N`): o primeiro inteiro da coluna.

## Linha de base
Ainda não medida. Quando houver, escreve-se aqui com a fonte e a data, e numa linha em `dora.linha_de_base` do `forge.config.json` para aparecer no topo
de cada secção DORA. Nunca um número sem fonte.

## Tickets

| Ticket | Lote | Lançado | Entregue | Na integração | Fim do lote | Na principal | Rondas | Defeitos depois |
|---|---|---|---|---|---|---|---|---|
