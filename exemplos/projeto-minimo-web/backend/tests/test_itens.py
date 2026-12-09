def test_a_lista_comeca_vazia(cliente):
    assert cliente.get("/api/itens").json() == []


def test_acrescenta_e_lista(cliente):
    r = cliente.post("/api/itens", json={"nome": "  pão  "})
    assert r.status_code == 201
    assert r.json()["nome"] == "pão"
    assert [i["nome"] for i in cliente.get("/api/itens").json()] == ["pão"]


def test_um_nome_repetido_da_409(cliente):
    assert cliente.post("/api/itens", json={"nome": "leite"}).status_code == 201
    assert cliente.post("/api/itens", json={"nome": "leite"}).status_code == 409


def test_um_nome_vazio_da_422(cliente):
    assert cliente.post("/api/itens", json={"nome": "   "}).status_code == 422
