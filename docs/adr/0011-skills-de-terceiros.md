# ADR-0011: Skills de terceiros: dependência dos plugins com versões fixadas; cópia só do que não tem plugin

- Estado: proposta (por confirmar)
- Data: 2026-12-07
- Pergunta ao responsável: não.

## Contexto
O projeto anterior tem cópias de skills em `.claude/skills/` (Matt Pocock, Spec Kit, humanizer, gauntlet) e usa também os plugins (mattpocock-skills 1.3.2, ponytail 5.3.3); o `projeto-anterior` diz que valem as versões do plugin e que algumas cópias estão atrasadas. O v1 tinha um `compat.json` com as versões verificadas. Licenças: Matt Pocock MIT, Ponytail MIT, humanizer MIT (3.1.0), gauntlet-loop CC BY 4.0.

## Opções
1. **Depender dos plugins** (mattpocock-skills, ponytail) e do Spec Kit (`specify init`), com versões em `compat.json` e o `forge doctor` a conferir; **copiar só o humanizer** (sem plugin), com atribuição no `NOTICE.md`. O gauntlet não entra (fora do núcleo).
2. Copiar todas as skills para o projeto: ficam desatualizadas (o que já aconteceu no projeto anterior).

## Recomendação
Opção 1.

## Porquê
Uma fonte por skill; o `doctor` apanha versões erradas; o `NOTICE.md` fica curto e certo.

## Consequências
- O `humanizer` mantém a versão 3.1.0, que proíbe acrescentar factos (regra 10 do projeto anterior); a 4.0.0 não entra sem essa proibição.
- O texto de cada skill do Matt Pocock com `disable-model-invocation: true` segue-se lendo o `SKILL.md` do plugin, como no projeto anterior.
- **Camadas (emenda de 07/12, pedido do responsável).** (a) Núcleo, igual para todos: `nucleo/skills-nucleo.json` em vez do `compat.json` (mattpocock-skills 1.3.2, specify-cli e Spec Kit 1.4.1, ponytail 5.3.3, humanizer 3.1.0, ai-memory 3.3.0; todos MIT, lidos na máquina). (b) Do responsável: no perfil dele (ADR-0005). (c) Domínio (marketing, anúncios, SEO, e-commerce): nunca entra. Cada item tem fonte, versão fixada, licença e ação: «instalar-no-projeto» (plugins declarados no `.claude/settings.json` do projeto, ficheiros do Spec Kit, cópia do humanizer com a licença) ou «conferir» (só verifica e avisa). Instalar exige versão e licença conhecidas; nada se instala a nível de utilizador (`nucleo/skills.mjs`, testado).
