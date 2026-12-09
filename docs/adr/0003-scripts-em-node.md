# ADR-0003: Todos os scripts do núcleo em Node (os de PowerShell passam a Node)

- Estado: proposta (por confirmar; o responsável respondeu «mudo» na pergunta 5 do formulário de 07/12 21:34 e pediu para validar Node × Rust × Go pela leveza no PC)
- Data: 2026-12-07
- Pergunta ao responsável: sim, confirmar ou mudar (pergunta 6).

## Contexto
No ADS quase tudo é Node só com a biblioteca padrão, mas três peças são PowerShell (`ads:platform/scripts/suite-completa.ps1`, `ads:tools/guarda-recursos.ps1`, `ads:.claude/hooks/ai-memory-garantir.ps1`) e uma é Python (`ads:platform/scripts/fronteiras.py`). O Forge v2 tem de servir em Windows, macOS e Linux, e na CI Linux.

## Opções
1. **Portar as peças PowerShell para Node** (`suite.mjs`, `guarda-recursos.mjs`, `ai-memory-garantir.mjs`); o Python fica no perfil que é Python.
2. Manter PowerShell (o `pwsh` existe em Linux, mas é uma dependência a mais).

## Recomendação
Opção 1.

## Porquê
Uma só linguagem no núcleo, testada com `node --test`; a CI e o Codex não precisam de `pwsh`. O `fronteiras.py` só faz sentido num backend Python, por isso é do perfil.

## Nota de 07/12 (pergunta 5 do formulário)
O orquestrador mediu: o hook do portão em Node leva ~188 ms por chamada de ferramenta (um `node` vazio ~87 ms; ~18 MB por processo, de vida curta); o peso real do PC vem dos workers do pytest (~2 GB cada), do Docker e do Playwright, não dos scripts. Proposta ao responsável: núcleo em Node na v2.0 e um orçamento de latência para os hooks de caminho quente, com o porte só desses hooks para Rust (ou Go) se a otimização do Node não chegar ao alvo (ADR-0019). Esta ADR fica em «proposta» até ele confirmar.

## Consequências
- O P14a tem de reproduzir as mesmas opções e saídas do `suite-completa.ps1` (0–5, `-Continuar`, `-Ci`, `-Sozinho`, `-SoAmbiente`, `-Limpar`), com o teste a transcrever a tabela do cabeçalho do original.
- As medidas de RAM e de commit do Windows (que o `guarda-recursos.ps1` lê com ferramentas do Windows) precisam de uma leitura equivalente em Node por sistema; onde não houver, a guarda diz «não medido», nunca «há folga».

## Decisão do responsável (08/12)
Fica Node por agora; rever com o ADR-0019. Esta ADR continua em «proposta».
