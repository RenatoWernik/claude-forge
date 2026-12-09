"""Servidor da API para o E2E (python -m tests.e2e_serve, com o cwd no backend): recria o banco E2E_DB no Postgres de testes do perfil
(FORGE_TEST_DATABASE_URL) e serve a API em 127.0.0.1:E2E_API_PORT. Chamado pelo playwright.config.ts e pelo e2e-servidor.mjs do perfil."""
import os
import re
import sys
from urllib.parse import urlsplit, urlunsplit

import psycopg
import uvicorn


def main() -> int:
    admin, banco, porta = (os.environ.get(n) for n in ("FORGE_TEST_DATABASE_URL", "E2E_DB", "E2E_API_PORT"))
    if not (admin and banco and porta):
        print("e2e_serve: defina FORGE_TEST_DATABASE_URL, E2E_DB e E2E_API_PORT", file=sys.stderr)
        return 2
    if not re.fullmatch(r"[a-z0-9_]+", banco):
        print(f"e2e_serve: E2E_DB inválido ({banco}): só [a-z0-9_]", file=sys.stderr)
        return 2
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute(f'DROP DATABASE IF EXISTS "{banco}" WITH (FORCE)')
        c.execute(f'CREATE DATABASE "{banco}"')
    os.environ["DATABASE_URL"] = urlunsplit(urlsplit(admin)._replace(path=f"/{banco}"))
    from app.main import app

    uvicorn.run(app, host="127.0.0.1", port=int(porta), log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
