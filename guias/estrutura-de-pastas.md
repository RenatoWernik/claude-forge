# Estrutura de pastas e do código

## Um projeto instalado

```
<projeto>/
├── forge/                    o núcleo do Forge, com forge/VERSAO; muda só pelo Forge, nunca à mão
├── forge.config.json         perfil de stack, prefixos, nome do orquestrador, modo de lotes, modelos por papel
├── AGENTS.md, CLAUDE.md      as regras do projeto (o CLAUDE.md importa o AGENTS.md)
├── GLOSSARY.md               o vocabulário do domínio
├── .specify/                 Spec Kit; a constituição em .specify/memory/constitution.md
├── specs/NNN-nome/           spec.md, plan.md, tasks.md e evidencia/ de cada funcionalidade
├── docs/adr/                 as decisões de arquitetura
├── docs/agents/              tracker, rótulos, domínio, decisões numeradas, princípios do método, velocidade
├── .claude/agents/           os subagentes (desenvolvedor, merge e, se ligado, observador)
├── .codex/agents/            o espelho dos subagentes para o Codex
├── .claude/settings.json     hooks versionados, só com ${CLAUDE_PROJECT_DIR}
├── .githooks/                pre-commit (segredos de teste)
├── .checkpoints/             README.md versionado; um checkpoint por agente, fora do git
├── observatorio/             só se o observatório estiver ligado: casos e propostas do observador
└── .forge/                   estado local da máquina (resultados, lotes prontos, hooks em uso), fora do git
```

O que é da máquina (portas, caminhos, a memória do projeto) fica em ficheiros que o git ignora: `.forge/`, `.mcp.json`, `.claude/settings.local.json` ([ADR-0014](../docs/adr/0014-configuracao-da-maquina-fora-do-git.md)).

## A forma do código

- **Fatias verticais.** Cada ticket atravessa as camadas de que precisa (dados, lógica, interface) e entrega algo que se verifica sozinho. Um ticket «só a base de dados» não existe.
- **Seams no plano.** O `plan.md` nomeia os pontos onde os testes entram (uma função pura, uma API, um adaptador falso). A `tdd` testa só nesses seams, pelo comportamento, nunca pela implementação.
- **Grupos pelo mapa.** As pastas de topo do código (por exemplo, a API e a interface) são os grupos do mapa das suítes (`manifesto.mapa` no `forge.config.json`): cada grupo tem a sua raiz e as suas suítes. Uma pasta nova de código entra no mapa no mesmo commit, senão seleciona tudo.
- **Adaptadores para o exterior.** Tudo o que fala com uma conta real, um modelo pago ou a rede passa por um adaptador com uma versão falsa para os testes ([cloud-e-sandbox.md](cloud-e-sandbox.md)).
- **O mínimo que cumpre.** Sem abstrações para um só uso, sem configuração que ninguém pediu; o que não é preciso hoje não entra.
- **Configuração num sítio.** Caminhos e prefixos vêm do `forge.config.json`; as preferências de quem manda vêm do perfil do responsável; nada disso fica escrito no código.
