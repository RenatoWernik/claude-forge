# Tarefas 001: pesquisa de itens

> Texto fixo da prova P26a do Forge (o que o `speckit-tasks` daria; o `speckit-analyze` não deu críticos).

## Ticket #1 (nomes em minúsculas)
- [ ] T1.1 Teste: «Pão» guarda-se como «pão»; «Leite» e «LEITE» dão 201 e 409 (`backend/tests/test_minusculas.py`).
- [ ] T1.2 `acrescentar` guarda o nome em minúsculas (`backend/app/main.py`).

## Ticket #2 (pesquisa por parte do nome)
- [ ] T2.1 Teste: `GET /api/itens?q=Forma` devolve só «Pão de Forma» (`backend/tests/test_pesquisa.py`).
- [ ] T2.2 `listar` aceita `q` e filtra sem olhar a maiúsculas (`backend/app/main.py`).
