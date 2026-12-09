# Plano 001: pesquisa de itens

> Texto fixo da prova P26a do Forge (o que o `speckit-plan` daria).

## Seams (onde a `tdd` testa)
- A API HTTP do backend pelo `TestClient` do FastAPI (`backend/tests/`), com o banco de testes do perfil (fixture `cliente`).

## Desenho
- R1: `acrescentar` normaliza o nome com `.strip().lower()` antes do `INSERT`; a restrição `UNIQUE` já dá o 409.
- R2/R3: `listar` ganha o parâmetro opcional `q`; com ele, `WHERE nome ILIKE %q%`.

## Tickets (fatias verticais, sem bloqueio entre elas)
- #1 nomes em minúsculas (R1, C1).
- #2 pesquisa por parte do nome (R2, R3, C2).
