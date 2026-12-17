# ADR-0002: O núcleo é copiado para o projeto (`forge/`), com versão

- Estado: **aceite** (2026-12-07; formulário do responsável de 07/12 21:34, pergunta 5, resposta «confirmo»)
- Data: 2026-12-07
- Pergunta ao responsável: sim, confirmar ou mudar (pergunta 6).

## Contexto
No projeto anterior os scripts vivem no próprio repositório (`projeto-anterior`), versionados com o código, e cada worktree usa a versão do seu ramo. O v1 copiava `templates/` para o projeto. A alternativa é os hooks e scripts correrem da pasta do plugin.

## Opções
1. **Copiar `nucleo/` para `<projeto>/forge/`**, com `forge/VERSAO`; `forge update` mostra o diff e aplica.
2. Correr tudo da pasta do plugin (cache do Claude Code).
3. Submódulo ou subtree do git.

## Recomendação
Opção 1.

## Porquê
- O merge verificado e a CI correm os scripts dentro de worktrees descartáveis e em runners Linux, onde o plugin não existe; tem de estar no repositório.
- A versão do método fica no histórico do projeto (uma mudança de mecanismo é um commit revisto, como no projeto anterior).
- Um submódulo complica as worktrees e o clone na CI.

## Consequências
- `forge update` precisa de saber o que o projeto alterou em `forge/` (aviso, nunca sobrescrever em silêncio).
- O estado local continua em `.forge/` (ignorado), como no projeto anterior.
