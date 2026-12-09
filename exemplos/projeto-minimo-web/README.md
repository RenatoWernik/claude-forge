# Projeto mínimo web (exemplo do perfil `web-python-ts`)

Um projeto pequeno com as peças que o perfil `web-python-ts` espera, para o job `perfil-web-python-ts` da CI do Forge o instalar com `forge init --perfil web-python-ts` e correr a suíte de ponta a ponta (P19-CI):

- `backend/`: API em FastAPI (`/api/health` e `/api/itens`, guardados num Postgres pelo `DATABASE_URL`), testes em pytest com um banco por sessão no Postgres de testes do perfil (`FORGE_TEST_DATABASE_URL`), e `tests/e2e_serve.py`, o servidor da API para o E2E (`python -m tests.e2e_serve`). Dependências fixadas em `requirements-dev.lock`.
- `frontend/`: Next.js com um ecrã (a lista de itens, com o estado «A carregar…»), ESLint, `tsc`, testes unitários em `lib/*.test.mjs` (`node --test`, só a biblioteca padrão) e o E2E em Playwright (`e2e/*.spec.ts`, `playwright.config.ts`).

Não é para correr no PC de quem desenvolve o Forge: o Docker e o Playwright correm só na CI (PLANO 6.1). Os passos do job estão em `perfis/stack/web-python-ts/testes/ci/projeto-minimo.sh`.
