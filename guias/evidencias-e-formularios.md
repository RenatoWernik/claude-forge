# Evidências, previews e formulários

## Evidências

Cada funcionalidade tem a sua pasta `specs/NNN-nome/evidencia/`, versionada com a spec. Lá fica o que prova um critério e que não é um teste versionado:

- a saída do comando que verifica cada critério, com o commit em que correu;
- capturas e números medidos (antes e depois), com o passo que os produziu (ver [ferramentas.md](ferramentas.md));
- o contador das chamadas pagas de prova, quando o ticket as usa (teto em [cloud-e-sandbox.md](cloud-e-sandbox.md)).

Regras:

- nada de segredos nem de dados pessoais: o pre-commit (`forge/hooks-git/segredos-no-commit.mjs`) barra os segredos de teste;
- uma evidência é do commit em que foi tirada; uma mudança depois dela pede uma evidência nova;
- «não correu» nunca conta como prova.

## Previews

Uma página nova tem um protótipo antes do código: a skill `prototype` faz uma versão descartável, o responsável vê-a e guia-a, e só depois se escreve a spec da página. O protótipo e as capturas ficam na evidência da spec.

## Perguntas ao responsável

A via vem do perfil do responsável, `perguntas.modo`:

| `perguntas.modo` | Como a pergunta chega |
|---|---|
| `chat` (o padrão neutro) | na conversa, agrupadas, cada uma com o contexto e a recomendação |
| `formulario`, no Claude Code | um Artifact com base de dados: a página guarda as respostas onde o agente as lê |
| `formulario`, noutros agentes | a página local do Forge (abaixo), que grava as respostas num ficheiro |

As situações de `perguntas.excecoes_no_chat` (por exemplo, as rondas de uma entrevista) ficam no chat mesmo com formulário.

Cada pergunta leva:

- o contexto do zero: o que é, onde encaixa, porque surgiu;
- os termos técnicos explicados na primeira vez;
- um exemplo concreto do projeto e, quando ajuda, um visual (tabela comparativa, «hoje × proposta», números medidos);
- as opções, cada uma com o que muda na prática;
- a recomendação e o porquê;
- a origem de cada facto.

A decisão que sai da resposta fica numerada em `docs/agents/decisoes.md`, com a origem.

## A página local

Para os agentes sem Artifact:

```
node forge/formularios/pagina-local.mjs --perguntas perguntas.json --respostas respostas.json [--porta 0] [--uma-vez]
```

- Escreve no stdout o endereço (`http://127.0.0.1:<porta>/`); o responsável abre-o no browser da mesma máquina.
- Só escuta em 127.0.0.1, sem opção para mudar: a página nunca fica visível na rede, por isso não abre num telemóvel. Para responder no telemóvel, usa-se o Artifact.
- As respostas vão para o ficheiro de `--respostas`, fixado no arranque; cada envio substitui o anterior. Com `--uma-vez`, a página fecha depois do primeiro envio gravado e o processo sai 0.
- Imagens só embutidas (`data:image/...;base64`), para a página não depender de ficheiros externos.

O ficheiro de perguntas:

```json
{
  "titulo": "Decisões da spec 004",
  "perguntas": [
    {
      "id": "q1",
      "titulo": "Onde ficam as sessões dos utilizadores?",
      "contexto": "A API precisa de lembrar quem entrou. Hoje não guarda nada.",
      "opcoes": [
        { "id": "a", "texto": "No banco principal", "o_que_muda": "uma tabela nova; nada a instalar" },
        { "id": "b", "texto": "Num cache em memória", "o_que_muda": "mais rápido; perde as sessões ao reiniciar" }
      ],
      "recomendacao": "a",
      "porque": "o banco já existe e as sessões sobrevivem a um reinício",
      "origem": "plan.md da spec 004"
    }
  ]
}
```

O ficheiro de respostas: `{ "formulario", "enviado_em", "respostas": { "q1": { "opcao": "a", "nota": "" } } }`. Uma pergunta sem escolha fica com `"opcao": null`.
