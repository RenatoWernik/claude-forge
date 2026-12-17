# Cloud e sandbox

Regras para trabalhar perto de dinheiro, contas reais e máquinas que não são a tua. Valem para todos os agentes de código e para a CI.

## Contas reais e modo ao vivo

- **Nenhum agente de código escreve numa conta real** (pagamentos, nuvem, plataformas externas, e-mail, redes sociais). Os testes usam APIs falsas ou contas de teste.
- **O modo ao vivo liga-se só com uma variável de ativação** que o projeto escolhe (por exemplo `PROJETO_AO_VIVO=1`) e que só o responsável define, à mão, na sessão dele. O nome da variável fica escrito no `AGENTS.md` do projeto. Sem a variável, o código que fala com a conta real recusa-se a correr, e há um teste que o prova.
- **A entrega em produção** também corre atrás de uma variável de ativação, por adaptador ([ADR-0009](../docs/adr/0009-entrega-em-producao.md)). Um deploy real é decisão do responsável.
- **Ler** uma conta real pode ser permitido pelo projeto; escrever nunca, salvo pelo responsável.

## Teto de prova

Uma chamada paga que não é o produto (um modelo de IA numa prova, uma API cobrada por pedido) tem um teto por ticket: `teto_de_prova.usd_por_ticket` do perfil do responsável, que aparece no `AGENTS.md` do projeto. O padrão neutro é 0 (nenhuma chamada paga). A spec ou a issue pode baixar o teto, nunca subir sem o responsável. Cada ticket que gasta guarda o contador das chamadas na pasta de evidências da spec.

## Segredos

- Nenhum agente lê um `.env` nem imprime, copia ou regista chaves e tokens.
- Na CI, os segredos chegam só por `${{ secrets.NOME }}` nos passos que precisam deles, e nunca se imprimem.
- O pre-commit (`forge/hooks-git/segredos-no-commit.mjs`) e o portão no push barram os segredos do ambiente de testes antes de saírem da máquina.

## Ambientes isolados (sandbox)

- **Uma worktree por ticket**, com o seu ramo; o principal só recebe pelo merge verificado.
- **O ambiente de testes é próprio**: o banco de testes corre num contentor com o nome `<prefixo>-teste-<worktree>` (prefixo do `forge.config.json`), nunca no da preview nem no de produção ([infraestrutura-e-escala.md](infraestrutura-e-escala.md)).
- **Nada global:** o Forge e os agentes nunca instalam nada a nível do utilizador ou do sistema, nem criam tarefas agendadas. O que é da máquina vai para `.forge/` e para o `.claude/settings.local.json`.
- **Comandos destrutivos** (apagar bancos e volumes, matar processos pelo nome, deitar fora alterações, saltar os hooks do git) são barrados pelo portão (`forge/portao/portao.mjs`). Um falso positivo corrige-se na regra, com o caso no teste.
- **Agentes na nuvem** (sessões remotas, sandboxes de terceiros) seguem as mesmas regras: credenciais com o mínimo de permissões, nunca as de uma conta real.

## CI

- O runner escolhe-se pela variável do repositório `FORGE_RUNNER`; sem ela, o runner normal do GitHub ([ADR-0007](../docs/adr/0007-runner-da-ci.md)). Um runner externo mais rápido liga-se só por essa variável.
- Os workflows pedem `permissions: contents: read` e só pedem mais no passo que precisa.
- O que precisa de Docker, de browsers ou de muito tempo corre na CI; no PC fica a preview e o ciclo de um teste.
