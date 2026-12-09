# Documentação do domínio

Como as skills de engenharia usam a documentação do domínio deste repositório ao explorar o código.

## Antes de explorar, leia isto

- **`GLOSSARY.md`** na raiz do repositório, ou
- **`GLOSSARY-MAP.md`** na raiz, se existir: aponta para um `GLOSSARY.md` por contexto. Leia cada um que toque no tema.
- **`docs/adr/`**: leia os ADRs da área em que vai trabalhar. Em repositórios com vários contextos, veja também `src/<contexto>/docs/adr/` para as decisões de cada contexto.

Se algum destes ficheiros não existir, **continue em silêncio**. Não assinale a falta nem sugira criá-los de antemão. A skill `/domain-modeling` (pelo `/grill-with-docs` e pelo `/improve-codebase-architecture`) cria-os quando os termos ou as decisões se resolvem de facto.

## Estrutura

Repositório com um contexto (a maioria):

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-encomendas-por-eventos.md
│   └── 0002-banco-relacional-no-modelo-de-escrita.md
└── src/
```

Repositório com vários contextos (há um `GLOSSARY-MAP.md` na raiz):

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← decisões de todo o sistema
└── src/
    ├── encomendas/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← decisões do contexto
    └── faturacao/
        ├── GLOSSARY.md
        └── docs/adr/
```

## Use o vocabulário do glossário

Quando o que escreve nomeia um conceito do domínio (título de issue, proposta de refatoração, hipótese, nome de teste), use o termo como o `GLOSSARY.md` o define. Não derive para sinónimos que o glossário evita.

Se o conceito ainda não está no glossário, é um sinal: ou está a inventar linguagem que o projeto não usa (reconsidere) ou há uma lacuna real (anote-a para o `/domain-modeling`).

## Assinale conflitos com ADRs

Se o que escreve contradiz um ADR existente, diga-o explicitamente em vez de o ignorar:

> _Contradiz o ADR-0007 (encomendas por eventos), mas vale reabrir porque…_
