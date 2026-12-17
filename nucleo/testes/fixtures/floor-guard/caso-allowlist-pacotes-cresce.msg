fix(locks): o lock de GPU leva o navegador e a invariante dos pacotes conta com ele

O lock de GPU é o de produção com o runtime trocado: ganha corrotinas, emissor e navegador como o lock principal. A invariante «a base
fica igual» do test_dependencias_fixas passa a esperar também os três pacotes do navegador (como já esperava os do servidor e o leitor de PDF).

Checagem: projeto/backend/tests/test_dependencias_fixas.py
