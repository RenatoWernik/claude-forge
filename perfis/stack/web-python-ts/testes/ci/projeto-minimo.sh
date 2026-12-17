#!/usr/bin/env bash
# Passos do job perfil-web-python-ts da CI do Forge (P19-CI; critérios 1 e 3 do P19): o projeto de exemplo exemplos/projeto-minimo-web instalado
# pelo forge init com o perfil web-python-ts, a suíte pelo executor (Postgres pelo compose do perfil, Playwright), os mesmos testes corridos
# diretamente (a paridade), o oráculo real do next build, o limpar-testes real e as saídas reais (verdes e vermelhas) dos formatos do perfil.
# Docker e Playwright só aqui, na CI (PLANO 6.1). Uso: PROJETO=<pasta> SAIDAS=<pasta> projeto-minimo.sh <passo>
set -euo pipefail
FORGE="$(cd "$(dirname "$0")/../../../../.." && pwd)"
PERFIL="$FORGE/perfis/stack/web-python-ts"
ESTE="$PERFIL/testes/ci/projeto-minimo.sh" # absoluto: os passos no ambiente correm com o cwd no projeto
P="${PROJETO:?defina PROJETO}"
S="${SAIDAS:?defina SAIDAS}"
mkdir -p "$S"
no_ambiente() { (cd "$P" && node forge/motor/suite.mjs --so-ambiente -- "$@"); }

case "${1:-}" in
  preparar)
    rm -rf "$P"
    cp -r "$FORGE/exemplos/projeto-minimo-web" "$P"
    cd "$P"
    git init -q -b main
    git config user.email ci@forge.invalid
    git config user.name forge-ci
    git add -A
    git commit -qm "projeto mínimo"
    node "$FORGE/bin/forge.mjs" init "$P" --nome projeto-minimo --perfil web-python-ts
    # o manifesto e o mapa modelo do perfil (o init ainda não os gera: E3 do P19c-2)
    cp "$PERFIL/suites.json" "$PERFIL/mapa-suites.json" forge/
    git add -A
    git commit -qm "forge init --perfil web-python-ts"
    node "$FORGE/bin/forge.mjs" doctor "$P" | tee "$S/doctor.txt"
    ;;
  deps)
    cd "$P"
    node forge/motor/cache-deps.mjs --raiz .
    (cd frontend && npx playwright install --with-deps chromium)
    ;;
  preflight)
    no_ambiente node forge/motor/preflight.mjs
    ;;
  suite)
    cd "$P"
    set +e
    node forge/motor/suite.mjs; s=$?
    while [ "$s" -eq 3 ]; do node forge/motor/suite.mjs --continuar; s=$?; done
    set -e
    r="$(ls -t .forge/resultados/*.json | head -1)"
    cp "$r" "$S/resultado-executor.json"
    cp -r .forge/resultados/logs "$S/logs-executor"
    git status --porcelain > "$S/arvore-depois-da-suite.txt"
    exit "$s"
    ;;
  diretos)
    no_ambiente bash "$ESTE" diretos-no-ambiente
    node "$PERFIL/testes/paridade.mjs" "$S/resultado-executor.json" "$S/resultado-diretos.json"
    ;;
  diretos-no-ambiente)
    cd "$P"
    D="$S/diretos"
    mkdir -p "$D"
    set +e
    (cd backend && .venv/bin/python -m pytest tests -p no:cacheprovider --junitxml="$D/backend-01.xml") > "$D/pytest.txt" 2>&1
    npm --prefix frontend run lint > "$D/eslint.txt" 2>&1; rc_eslint=$?
    npm --prefix frontend run typecheck > "$D/tsc.txt" 2>&1; rc_tsc=$?
    node --test --test-reporter=junit --test-reporter-destination="$D/frontend-unit.xml" frontend/lib/*.test.mjs > "$D/node.txt" 2>&1
    PLAYWRIGHT_JUNIT_OUTPUT_FILE="$D/e2e-1.xml" npm --prefix frontend run e2e > "$D/playwright.txt" 2>&1
    set -e
    node "$PERFIL/testes/paridade.mjs" --diretos "$S/resultado-diretos.json" "backend-01=junit:$D/backend-01.xml" "eslint=codigo:$rc_eslint" \
      "tsc=codigo:$rc_tsc" "frontend-unit=junit:$D/frontend-unit.xml" "e2e-1=junit:$D/e2e-1.xml"
    ;;
  next-build)
    # o oráculo real do infra-01-c6-cache-copia do projeto anterior (P14b → P19): o node_modules do frontend é uma pasta real (cópia da cache, nunca um link),
    # o next build correu sobre ela (BUILD_ID) e o E2E (next start + pedidos reais) ficou verde no executor
    cd "$P"
    [ -d frontend/node_modules ] && [ ! -L frontend/node_modules ] || { echo "next-build: frontend/node_modules não é uma pasta real"; exit 1; }
    [ -f frontend/.next/BUILD_ID ] || { echo "next-build: sem frontend/.next/BUILD_ID"; exit 1; }
    node -e "const r=require(process.argv[1]).suites['e2e-1'];if(!r||r.estado!=='pass'||!(r.pass>0)){console.log('next-build: o E2E não ficou verde',JSON.stringify(r));process.exit(1)}console.log('next-build: provado (node_modules cópia, BUILD_ID, E2E',r.pass,'passados)')" "$S/resultado-executor.json"
    ;;
  config)
    PROJETO="$P" node --test "$PERFIL/testes/config-playwright-real.mjs"
    # os JUnit da suíte ficaram na .forge/relatorios da RAIZ (a que a CI recolhe), nunca na do frontend
    for f in backend-01 e2e-1; do [ -s "$P/.forge/relatorios/$f.xml" ] || { echo "relatorios: falta .forge/relatorios/$f.xml na raiz"; exit 1; }; done
    [ ! -e "$P/frontend/.forge" ] || { echo "relatorios: o frontend tem uma .forge própria"; exit 1; }
    cp -r "$P/.forge/relatorios" "$S/relatorios"
    ;;
  modo-lote)
    # FORGE_MODO_LOTE=1: o executor dá ao bloco do E2E o E2E_RELATORIO, o Playwright repete as falhas até 2 vezes e escreve o relatório JSON, e o
    # gancho flaky do perfil lê-o (verde, sem flakies: sai 0 sem chamar o gh). Um commit vazio dá um sha novo (o resultado anterior não se reusa).
    cd "$P"
    git commit -q --allow-empty -m "modo lote"
    set +e
    FORGE_MODO_LOTE=1 node forge/motor/suite.mjs --suites e2e-1; s=$?
    while [ "$s" -eq 3 ]; do FORGE_MODO_LOTE=1 node forge/motor/suite.mjs --continuar; s=$?; done
    set -e
    cp "$(ls -t .forge/resultados/*.json | head -1)" "$S/resultado-modo-lote.json"
    [ "$s" -eq 0 ] || { echo "modo-lote: a suíte saiu $s"; exit 1; }
    R=.forge/e2e/relatorio-e2e-1.json
    [ -s "$R" ] || { echo "modo-lote: sem o relatório $R"; exit 1; }
    cp "$R" "$S/relatorio-modo-lote.json"
    node -e "const r=require(require('path').resolve(process.argv[1]));const rep=r.config.projects.map(p=>p.retries);const st=r.stats;if(!rep.every(x=>x===2)||!(st.expected>0)||st.unexpected){console.log('modo-lote: retries',rep,'stats',JSON.stringify(st));process.exit(1)}console.log('modo-lote: provado (retries 2, relatório JSON com',st.expected,'esperados, gancho flaky verde)')" "$R"
    ;;
  vermelhos)
    # saídas reais com passados, falhados e saltados (os formatos do perfil leem-nas na ronda 2); num ramo à parte, que se apaga
    cd "$P"
    V="$S/vermelhos"
    mkdir -p "$V"
    git switch -q -c vermelhos
    printf 'import pytest\n\n\ndef test_passa():\n    assert 1 == 1\n\n\ndef test_falha():\n    assert 1 == 2\n\n\ndef test_salta():\n    pytest.skip("saltado de propósito")\n' > backend/tests/test_vermelho.py
    printf "import { expect, test } from '@playwright/test';\n\ntest('passa', () => { expect(1).toBe(1); });\ntest('falha', () => { expect(1).toBe(2); });\ntest.skip('salta', () => {});\n" > frontend/e2e/vermelho.spec.ts
    set +e
    no_ambiente node forge/perfis/web-python-ts/pytest-bloco.mjs tests/test_vermelho.py --tb=short --durations=15 -p no:cacheprovider "--junitxml=$V/pytest.xml" > "$V/pytest.txt" 2>&1
    echo "saída $?" >> "$V/pytest.rc"
    PLAYWRIGHT_JUNIT_OUTPUT_FILE="$V/playwright.xml" no_ambiente npm --prefix frontend run e2e -- e2e/vermelho.spec.ts > "$V/playwright.txt" 2>&1
    echo "saída $?" >> "$V/playwright.rc"
    set -e
    rm -f backend/tests/test_vermelho.py frontend/e2e/vermelho.spec.ts
    git switch -q main
    git branch -q -D vermelhos
    ;;
  limpar)
    docker pull -q alpine:3
    node "$FORGE/nucleo/testes/limpar-testes-real.mjs"
    ;;
  afetadas)
    # por último: um commit que toca só no backend; as afetadas contra o commit anterior trazem o bloco do backend e não os do frontend
    cd "$P"
    echo "# alteração para as afetadas" >> backend/app/main.py
    git commit -qam "toca no backend"
    node forge/motor/afetadas.mjs --base HEAD~1 | tee "$S/afetadas.txt"
    grep -q '^backend-01 ' "$S/afetadas.txt" || { echo "afetadas: falta backend-01"; exit 1; }
    if grep -qE '^(eslint|tsc|frontend-unit) ' "$S/afetadas.txt"; then echo "afetadas: uma suíte do frontend num diff só do backend"; exit 1; fi
    ;;
  *)
    echo "uso: projeto-minimo.sh preparar|deps|preflight|suite|diretos|next-build|config|vermelhos|limpar|afetadas" >&2
    exit 2
    ;;
esac
