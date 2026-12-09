def test_a_saude_responde(cliente):
    r = cliente.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"ok": True}
