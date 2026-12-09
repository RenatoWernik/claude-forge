"""Banco dos testes: um banco novo por sessão no Postgres de testes do perfil (FORGE_TEST_DATABASE_URL), apagado no fim."""
import os
import secrets
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest
from fastapi.testclient import TestClient


def com_banco(url: str, banco: str) -> str:
    return urlunsplit(urlsplit(url)._replace(path=f"/{banco}"))


@pytest.fixture(scope="session")
def url_banco():
    admin = os.environ.get("FORGE_TEST_DATABASE_URL")
    if not admin:
        pytest.exit("FORGE_TEST_DATABASE_URL em falta: corra pela suíte do Forge (node forge/motor/suite.mjs)", returncode=4)
    prefixo = os.environ.get("FORGE_TEST_PREFIXO", "").rstrip("_")
    banco = f"{prefixo + '_' if prefixo else ''}t_{secrets.token_hex(4)}"
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute(f'CREATE DATABASE "{banco}"')
    try:
        yield com_banco(admin, banco)
    finally:
        with psycopg.connect(admin, autocommit=True) as c:
            c.execute(f'DROP DATABASE IF EXISTS "{banco}" WITH (FORCE)')


@pytest.fixture
def cliente(url_banco, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", url_banco)
    with psycopg.connect(url_banco, autocommit=True) as c:
        c.execute("DROP TABLE IF EXISTS itens")
    from app.main import app

    with TestClient(app) as c:
        yield c
