# A imagem da API do perfil web-python-ts (P20, ADR-0009). Contexto: backend/ (entrega.imagem do perfil). As dependências vêm do lock de
# produção (requirements.lock) quando existe, senão do de desenvolvimento (requirements-dev.lock, o que os testes usam). A aplicação ASGI é
# app.main:app; a porta vem da cloud (PORT, 8080 por omissão). Nenhum segredo aqui: chegam pelo ambiente do serviço na cloud.
FROM python:3.12.8-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
COPY requirements*.lock ./
RUN pip install -r "$(ls requirements.lock 2>/dev/null || echo requirements-dev.lock)"
COPY . .

RUN useradd --create-home --uid 10001 app
USER app

EXPOSE 8080
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
