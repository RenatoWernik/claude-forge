"""API mínima do projeto de exemplo do perfil web-python-ts: a saúde e uma lista de itens guardada num Postgres (DATABASE_URL)."""
import os
from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel


def url_do_banco() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("defina DATABASE_URL")
    return url


def criar_tabelas() -> None:
    with psycopg.connect(url_do_banco(), autocommit=True) as c:
        c.execute("CREATE TABLE IF NOT EXISTS itens (id SERIAL PRIMARY KEY, nome TEXT NOT NULL UNIQUE)")


@asynccontextmanager
async def ciclo(_app: FastAPI):
    criar_tabelas()
    yield


app = FastAPI(lifespan=ciclo)


class NovoItem(BaseModel):
    nome: str


@app.get("/api/health")
def saude() -> dict:
    return {"ok": True}


@app.get("/api/itens")
def listar() -> list[dict]:
    with psycopg.connect(url_do_banco()) as c:
        return [{"id": i, "nome": n} for i, n in c.execute("SELECT id, nome FROM itens ORDER BY id")]


@app.post("/api/itens", status_code=201)
def acrescentar(item: NovoItem) -> dict:
    nome = item.nome.strip()
    if not nome:
        raise HTTPException(422, "o nome não pode ficar vazio")
    try:
        with psycopg.connect(url_do_banco()) as c:
            (novo,) = c.execute("INSERT INTO itens (nome) VALUES (%s) RETURNING id", (nome,)).fetchone()
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "esse item já existe") from None
    return {"id": novo, "nome": nome}
