# ADR-0012: Língua do Forge (documentação, mensagens dos scripts, modelos)

- Estado: **aceite** (2026-12-07; formulário do responsável de 07/12 21:34, pergunta 2, resposta a): PT na v2.0, inglês depois)
- Data: 2026-12-07
- Pergunta ao responsável: sim (pergunta 3).

## Contexto
O projeto anterior escreve tudo em português (PT-PT nos scripts e documentos, PT-BR nas explicações ao responsável). O v1 escrevia em inglês. O Forge v2 quer ser «plug-and-play para o Claude Code de cada pessoa». As mensagens dos scripts são instruções que os agentes leem no momento certo (método da Lauren Tan): traduzi-las é trabalho e risco.

## Opções
1. **PT na v2.0 (como as fontes), inglês depois**: o porte é direto; a língua das explicações ao responsável vem do perfil.
2. Inglês desde já: serve a mais pessoas; traduzir ~100 mensagens e os modelos atrasa o porte e pode mudar o sentido de mensagens que hoje funcionam.
3. Bilingue com catálogo de mensagens: o mais caro.

## Recomendação
Opção 1.

## Porquê
O primeiro utilizador é o responsável; a prova do P26a mede o método, não a tradução. A tradução fica como pacote depois da v2.0, com os testes de cada mensagem já escritos.

## Consequências
- Os modelos têm a língua como marcador do perfil onde for texto para pessoas.
