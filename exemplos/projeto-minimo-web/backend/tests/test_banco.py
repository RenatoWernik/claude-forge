"""O banco dos testes vem do serviço do compose do perfil (300 ligações, sem durabilidade): prova que a suíte usa esse contentor."""
import psycopg


def test_o_banco_de_testes_e_o_do_compose_do_perfil(url_banco):
    with psycopg.connect(url_banco) as c:
        assert int(c.execute("SHOW max_connections").fetchone()[0]) >= 300
        assert c.execute("SHOW fsync").fetchone()[0] == "off"
