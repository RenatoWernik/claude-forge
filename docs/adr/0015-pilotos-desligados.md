# ADR-0015: Pilotos `mv-grupo` e `mv-patchid` entram desligados

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não.

## Contexto
No ADS, o merge de um grupo de 2–4 tickets numa só junção (`ads:platform/scripts/mv-grupo.mjs`, #550) e a reverificação por `git patch-id` (`ads:platform/scripts/mv-patchid.mjs`, #551) são pilotos, medidos só em replay e desligados por omissão.

## Opções
1. **Portar desligados**, com os replays e os testes; ligar só por configuração e depois de medido no projeto.
2. Deixar fora da v2.0.

## Recomendação
Opção 1.

## Porquê
São «TUDO MESMO» (motor de merge) e o replay mede-os sem custo em qualquer projeto que já tenha provas guardadas.

## Consequências
- P12. Ligar por omissão exige uma ADR nova com a medida.
