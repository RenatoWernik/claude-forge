# ADR-0019: Orçamento de latência dos hooks de caminho quente

- Estado: proposta (por confirmar; proposta do orquestrador ao responsável, 07/12, a partir da pergunta 5 do formulário)
- Data: 2026-12-07

## Contexto
O responsável pediu para validar Node × Rust × Go pela leveza no PC (pergunta 5 do formulário de 07/12, ADR-0003 «mudo»). O orquestrador mediu, a 07/12, no PC do responsável:
- o hook do portão do projeto anterior em Node: ~188 ms por chamada de ferramenta;
- um `node` vazio: ~87 ms; ~18 MB por processo, de vida curta;
- o peso real do PC vem dos workers do pytest (~2 GB cada), do Docker e do Playwright, não dos scripts.

Os hooks de **caminho quente** são os que correm a cada chamada de ferramenta do agente (o lançador e o motor do portão, P07; outros hooks PreToolUse e PostToolUse). Os outros scripts (executor, merge verificado, DORA) correm poucas vezes e não pesam.

## Opções
1. **Núcleo em Node na v2.0, com um orçamento de latência medido para os hooks de caminho quente:** alvo < 50 ms por chamada, provado por um teste de desempenho; primeiro otimizar o Node (carregar módulos só quando preciso, corpus de regras pré-compilado); se não chegar ao alvo, portar SÓ esses hooks para um binário Rust (ou Go), com os mesmos testes de corpus como oráculo.
2. Portar já todo o núcleo para Rust ou Go: muito trabalho, sem ganho medido fora dos hooks.
3. Manter Node sem orçamento: os ~188 ms por chamada somam-se em cada sessão.

## Recomendação
Opção 1.

## Porquê
A medida mostra que o custo está no arranque de um processo por chamada, não no tamanho dos scripts. Um orçamento com teste torna a leveza uma checagem (não uma frase), e o porte para um binário fica limitado ao que a medida provar necessário.

## Consequências
- Nenhum código muda por esta ADR antes do P07.
- O P07 ganha um teste de desempenho do lançador e do motor do portão (alvo < 50 ms, medido em CI e no PC, com a mediana de N chamadas).
- Se o alvo falhar depois da otimização do Node, abre-se um pacote para o binário, com os testes de corpus do P07 como oráculo.

## Medida de 07/12 (P07)
- Um alvo de < 50 ms TOTAIS por chamada é impossível em Node: só o arranque do `node` custa ~83 ms nesta máquina (mediana de 10: 72–103 ms). O portão do projeto anterior custava ~104 ms num `ls` e ~475 ms num `git push` (os spawns do git).
- Por isso o teste do P07 (`nucleo/testes/portao-desempenho.serial.mjs`; desde o P08-ajustes A1 corre num passo serial à parte, depois da suíte, pelo `scripts/testes-sem-saltados.mjs`) mede o custo PRÓPRIO do portão (lançador + motor) acima de um `node -e 0` corrido no mesmo teste e na mesma máquina, mediana de 11 chamadas de cada, intercaladas, com limite ≤ 25 ms num `ls`; o `git push` só se mede e regista.
- Medido no P07 (Windows, Node 24, duas corridas do teste sozinho): `node -e 0` 54–56 ms; portão num `ls` 65–67 ms (custo próprio 11 ms); portão num `git push` 115–152 ms (59–99 ms acima, uma só chamada ao git na regra 3).
- As duas medianas do `node -e 0` diferem (~83 ms na medida do orquestrador de 07/12, 54–56 ms no teste do P07, noutra hora e com outra carga da máquina): por isso o limite é sobre a diferença medida no mesmo teste, nunca sobre um valor absoluto.
- É o dado para o responsável decidir a ADR-0003: o custo próprio do portão é ~11 ms; o resto é o arranque do processo, que só um binário tira.
