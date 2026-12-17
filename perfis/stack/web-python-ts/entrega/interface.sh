#!/usr/bin/env bash
# Executado pelo motor depois da verificação do serviço, no mesmo commit e ambiente aprovado.
set -euo pipefail
cd frontend
npx --yes vercel@39.3.0 pull --yes --environment=production
npx --yes vercel@39.3.0 build --prod
npx --yes vercel@39.3.0 deploy --prebuilt --prod
curl --proto '=https' -fsS --max-time 20 --retry 5 --retry-delay 5 --retry-all-errors "$FORGE_ENTREGA_URL_INTERFACE" >/dev/null
