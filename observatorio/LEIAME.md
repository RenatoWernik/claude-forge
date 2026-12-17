# Observatório

Esta pasta é do agente `observador` (ADR-0010 do Forge): um papel opcional, só de leitura, que observa como o trabalho corre e propõe melhorias com dados. O observador nunca muda código nem processo; o orquestrador lê as propostas e decide.

## Ligar e desligar
- **Desligado por omissão.** Para ligar: `"observatorio": { "ligado": true }` no `forge.config.json` e `forge init` outra vez (os passos já feitos são pulados). O init instala o agente em `.claude/agents/observador.md` e esta pasta.
- **Desligar:** `"ligado": false` e apagar `.claude/agents/observador.md`. O `forge doctor` avisa quando o agente está instalado com o observatório desligado.
- **Lançar:** o orquestrador (ou o responsável) lança o agente `observador` quando quer uma leitura, por exemplo depois de um lote. Não corre sozinho nem de forma contínua.
- **Só no Claude Code.** A restrição de escrita vem de um hook do próprio agente, que o Codex não tem; por isso o observador não tem espelho em `.codex/agents/`.

## O que o observador pode fazer
| Pode | Não pode |
|---|---|
| ler o repositório, os checkpoints, `.forge/`, o histórico do git, a CI e as issues | escrever fora desta pasta |
| escrever casos em `casos/` e propostas em `propostas/` | correr comandos que não sejam de leitura, redirecionar a saída, abrir subcomandos ou usar globs e variáveis |
| abrir issues com o rótulo dos achados, se `"issues": true` | abrir issues sem essa autorização, ou com outro rótulo |
| | ler um `.env` pelo caminho ou por um glob |

Estes limites são garantidos pela guarda `forge/observatorio/guarda.mjs`, ligada como hook PreToolUse no frontmatter do agente; no Bash, o que a guarda não consegue ler com certeza é barrado. Dois limites conhecidos: uma pesquisa ampla da ferramenta Grep (sem caminho nem glob de `.env`) não passa pela guarda, e os hooks do frontmatter só correm numa pasta em que o Claude Code confia.

## Formato
- `casos/AAAA-MM-DD-<assunto>.md`: o que aconteceu, a evidência (comando ou ficheiro, com o commit), o efeito medido, e se uma checagem existente o devia ter apanhado.
- `propostas/AAAA-MM-DD-<assunto>.md`: o problema, a medida antes, a mudança proposta (de preferência uma checagem), o risco, o custo e como se mede o depois.

As issues abertas pelo observador levam o rótulo `{{config:achados.rotulo}}`, o mesmo dos achados que nenhuma checagem apanhou no fecho de um lote.
