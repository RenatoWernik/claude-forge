# ADR-0009: Entrega em produção por adaptador escolhido no perfil; Cloud Run + Cloud SQL por omissão

- Estado: **aceite** (2026-12-07; formulário do responsável de 07/12 21:34, pergunta 1, resposta a) com nota vinculativa)
- Data: 2026-12-07
- Emendada pela ADR-0020 (09/12/2026, decisão 7): os adaptadores vivem na pasta neutra `nucleo/entrega/adaptadores/<nome>/` (instalada em `forge/entrega/adaptadores/`), e não em `perfis/stack/<perfil>/entrega/adaptadores/`; o perfil declara só o artefacto (`entrega.imagem`). Implementado no P20 (ver o «Como ficou» do P20 no PLANO).

## Contexto
Decisão 4 do brief: entrega por perfil, Docker + cloud, Vercel para o front. O projeto anterior não faz deploy (o SC é local-first), por isso não há mecanismo para copiar. Falta escolher onde corre o contentor da API e o Postgres.

## Decisão
1. **A entrega do backend é feita por um ADAPTADOR**, escolhido no perfil do responsável ou na configuração do projeto (nota vinculativa do responsável: cada utilizador escolhe o seu). Adaptadores previstos: `cloud-run` (Google Cloud Run + Cloud SQL), `fly` (Fly.io), `railway`, `render`, `vps` (Docker Compose num servidor) e `outro`, por um contrato de adaptador documentado.
2. **Por omissão:** `cloud-run` (Cloud Run + Cloud SQL), a opção a) do formulário.
3. O front-end Next.js vai para a Vercel em todos os casos (decisão 4 do brief).
4. Nenhum deploy corre sem a variável de ativação no repositório (a conta e a faturação são do utilizador).

## O contrato de adaptador (a escrever no P20)
Um adaptador é uma pasta `perfis/stack/<perfil>/entrega/adaptadores/<nome>/` com:
- `adaptador.json`: nome, o que precisa (variáveis e segredos do repositório, por nome; nunca os valores), a variável de ativação, os comandos de `construir`, `publicar`, `verificar` (teste de fumo depois do deploy) e `reverter`;
- o passo do workflow `entrega.yml` que chama esses comandos (autenticação por OIDC quando a cloud o permite);
- a gravação de cada deploy no formato que a DORA lê (frequência de entrega, tempo de recuperação);
- um teste `node --test` que valida o `adaptador.json` e simula o fluxo com comandos falsos.
O adaptador `outro` é um esqueleto com este contrato, para o utilizador preencher.

## Porquê
A nota do responsável manda: cada utilizador tem a sua conta e a sua cloud. Um contrato comum deixa o workflow, a DORA e os testes iguais para todos, e a omissão (Cloud Run) é a cloud cuja ferramenta (`gcloud`) já está na máquina do responsável.

## Consequências
- P20 ganha o critério do contrato de adaptador e dos adaptadores (ver PLANO).
- O perfil do responsável e o `forge.config.json` ganham a escolha do adaptador (P20).
