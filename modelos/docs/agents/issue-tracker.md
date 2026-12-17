# Issue tracker: GitHub

As issues e as specs deste repositório vivem como issues do GitHub. Use a CLI `gh` em todas as operações. A conta do `gh` vem do perfil do responsável (campo `gh.conta`), nunca deste ficheiro; nunca troque a conta global do `gh` e nunca imprima tokens. O `gh` infere o repositório do `git remote -v` dentro do clone.

## Convenções

- **Criar uma issue**: `gh issue create --title "..." --body "..."`. Use um heredoc para corpos com várias linhas.
- **Ler uma issue**: `gh issue view <número> --json number,title,body,labels,comments`.
- **Listar issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`, com os filtros `--label` e `--state` adequados.
- **Sub-issue de uma issue-mãe**: `gh issue create --parent <mãe> ...`, ou depois `gh issue edit <mãe> --add-sub-issue <filha>` (`gh` 2.94+). Num `gh` mais antigo: `gh api --method POST repos/<owner>/<repo>/issues/<mãe>/sub_issues -F sub_issue_id=<id-da-filha-na-base>` (o id da base de dados, como em **Bloqueios** abaixo). Sem sub-issues, ponha `Part of #<mãe>` no topo do corpo da filha.
- **Comentar**: `gh issue comment <número> --body "..."`
- **Pôr / tirar rótulos**: `gh issue edit <número> --add-label "..."` / `--remove-label "..."`
- **Fechar**: `gh issue close <número> --comment "..."`

## Pull requests como superfície de triagem

**PRs as a request surface: no.** _(Mude para `yes` se este repositório trata PRs externos como pedidos de funcionalidade; o `/triage` lê esta linha.)_

Com `yes`, os PRs passam pelos mesmos rótulos e estados das issues, com os equivalentes `gh pr`:

- **Ler um PR**: `gh pr view <número> --comments` e `gh pr diff <número>` para o diff.
- **Listar PRs externos para triagem**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comentar / rotular / fechar**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

O GitHub partilha a numeração entre issues e PRs, por isso um `#42` pode ser qualquer um: resolva com `gh pr view 42` e, se falhar, `gh issue view 42`.

## Quando uma skill diz «publish to the issue tracker»

Crie uma issue no GitHub.

## Quando uma skill diz «fetch the relevant ticket»

Leia-a como em **Ler uma issue**.

## Operações de wayfinding

Usadas pelo `/wayfinder`. O **mapa** é uma issue com issues **filhas** como tickets.

- **Mapa**: uma issue com o rótulo `wayfinder:map`, com o corpo Notes / Decisions-so-far / Fog. `gh issue create --label wayfinder:map`.
- **Ticket filho**: uma issue ligada ao mapa como sub-issue (ver **Sub-issue**). Sem sub-issues, junte a filha a uma lista de tarefas no corpo do mapa e ponha `Part of #<mapa>` no topo do corpo da filha. Rótulos: `wayfinder:<tipo>` (`research`/`prototype`/`grilling`/`task`). Depois de reclamado, o ticket fica atribuído a quem o conduz.
- **Bloqueios**: as **dependências nativas** das issues do GitHub. Acrescente uma aresta com `gh api --method POST repos/<owner>/<repo>/issues/<filha>/dependencies/blocked_by -F issue_id=<id-do-bloqueio-na-base>`, onde `<id-do-bloqueio-na-base>` é o **id da base de dados** do bloqueio (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _não_ o `#número` nem o `node_id`). O GitHub mostra `issue_dependencies_summary.blocked_by` (só os bloqueios abertos). Sem dependências, use uma linha `Blocked by: #<n>, #<n>` no topo do corpo da filha. Um ticket fica desbloqueado quando todos os bloqueios estão fechados.
- **Fronteira**: liste as filhas abertas do mapa (`gh issue list --state open`, limitado às sub-issues ou à lista de tarefas do mapa), tire as que têm um bloqueio aberto ou alguém atribuído; ganha a primeira pela ordem do mapa.
- **Reclamar**: `gh issue edit <n> --add-assignee @me`, a primeira escrita da sessão.
- **Resolver**: `gh issue comment <n> --body "<resposta>"`, depois `gh issue close <n>`, e acrescente um ponteiro (resumo + ligação) às Decisions-so-far do mapa.
