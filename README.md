# session-deck

Mod do Claude Code com o painel da sessão acima do prompt:

- **Uso:** quanto do contexto a conversa já ocupa (com um ícone de previsão do tempo que escurece conforme enche), os limites de 5 horas e da semana com o tempo até zerar, se o cache do prompt ainda está quente e o botão *Clear & continue*.
- **Rumo:** abaixo de um divisor, o issue de que a conversa trata, o issue pai e as PRs, cada um com número (link para o GitHub) e título. A linha em foco fica destacada.

![O session-deck no VS Code: a linha de uso e, abaixo do divisor, o issue da conversa com o pai e as PRs](docs/vscode.png)

No terminal:

```text
☁ 30%  295.8k/1M   5h 6% ↻3h40m   week 11% ↻1d 20h   cache warm 59m   [ Clear & continue ]
──────────────────────────────────────────────────────────────────────
○ #12 Painel da sessão
└ ◉ #34 mostrar o issue da conversa
  ├ ◌ #41 árvore com o pai e as PRs
  ├ ● #45 destacar a PR em foco ◂
  └ +2 PRs
```

## Instalar

```bash
claude plugin marketplace add Frasson-Ra/session-deck
claude plugin install session-deck@session-deck
```

Depois, `/reload-plugins` ou uma sessão nova. Precisa do `gh` autenticado (`gh auth status`), que é por onde o mod lê o GitHub.

Se você usa outro mod que mostra o uso da sessão acima do prompt, desative-o, para não ver a informação duas vezes.

O cache do prompt dura 1 hora por padrão. Quem não usa o cache estendido pode trocar para 5 minutos na opção *Prompt cache lifetime* do mod, em `/plugin`.

## Atualizar

Para pegar a versão mais nova:

```bash
claude plugin marketplace update session-deck
claude plugin update session-deck@session-deck
```

## Desenvolver

Clone o repositório, mude o mod e suba a `version` em `.claude-plugin/plugin.json`. Para testar: `claude plugin validate .` e `claude plugin test .`.

## Clear & continue

O botão resume a conversa, limpa a sessão e começa uma nova a partir do resumo, sem perder o fio. Antes, ele pede confirmação e avisa se o cache está quente (sai barato) ou frio (sai mais caro). Nada é limpo antes de o resumo existir; se a limpeza falhar, o resumo vai para a área de transferência.

## De onde vêm o issue e as PRs

Da própria conversa, não da branch: cada sessão mostra o que ela mesma está tratando, mesmo com várias sessões abertas na mesma pasta. Vale a referência mais recente entre:

- um link do GitHub para issue ou PR que você escreveu;
- `issue 243`, `PR 250` ou `#243` nas suas mensagens;
- um `gh issue ...` ou `gh pr ...` com número que o Claude rodou, e o link que um `gh issue create` ou `gh pr create` devolveu;
- um `git checkout`, `git switch` ou `git push` que o Claude rodou: vale a PR cuja branch é aquela (via `gh pr list --head`). Num `git push` sem branch, vale a branch que a saída do comando mostra.

As palavras do Claude e os blocos marcados com tags (lembretes, contexto colado) não contam.

Com o número, o mod pergunta ao GitHub (via `gh api`) se é issue ou PR e busca o par:

- **Issue:** traz o pai e as PRs dele, uma por linha, da mais antiga para a mais nova: as que o GitHub liga ao issue e as que citam o issue no título no formato `(#243)`. O GitHub só liga PR a issue quando a PR vai para a branch padrão. Até 4 PRs, aparecem todas. Com 5 ou mais, aparecem 3 (a em foco, depois as abertas, as com merge e as fechadas, das mais novas para as mais antigas) e um `+N PRs` com link para a busca no GitHub.
- **PR:** traz o issue que ela fecha ou, sem isso, o issue citado no título, e com ele as outras PRs desse issue.

O item em foco é a referência mais recente: o issue ou uma das PRs. A leitura acontece quando você envia uma mensagem, quando o Claude roda um desses comandos e ao fim de cada turno. Ao fim do turno a PR é consultada de novo, para acompanhar a abertura, o "ready for review" e o merge. Um `/clear` limpa a árvore.

## Aparência

O painel inteiro usa seis cores próprias, em tons que se leem no tema escuro e no claro: verde `#1F9D55`, cinza `#7D8590`, amarelo `#C98A00`, laranja `#D9622B`, vermelho `#E0464E` e roxo `#9A5CF0`. A mesma cor tem o mesmo sentido na linha de uso e na árvore.

O contexto e os limites de 5 horas e da semana seguem uma régua só:

| Ocupação | Cor | Ícone do contexto |
|---|---|---|
| 0 a 24% | verde | ☀ |
| 25 a 49% | cinza | ☁ |
| 50 a 74% | amarelo | ☂ |
| 75 a 89% | laranja | ☇ |
| 90% ou mais | vermelho | ↯ |

O cache quente aparece em verde e o frio em amarelo.

Os ícones dão a cor: pai em cinza e issue em verde. A PR segue o estado no GitHub: aberta em verde, rascunho em cinza, com merge em roxo e fechada em vermelho. Os números, que são links, ficam no azul padrão de link, e os títulos aparecem ao lado, cortados com reticências quando falta espaço.

No VS Code, no desktop e no celular os ícones são os da [Lucide](https://lucide.dev) (circle-dot-dashed para o pai, circle-dot para o issue, git-pull-request, git-pull-request-draft, git-merge e git-pull-request-closed; licença ISC). O ponto central do ícone do issue pisca devagar. A linha em foco ganha um fundo sutil e o título em destaque; os ícones ficam como a Lucide os desenha. Um traço fino separa a linha de uso da árvore.

O terminal não desenha SVG e usa símbolos de uma coluna de largura, para a árvore ficar alinhada: `○` pai, `◉` issue, `◌` rascunho, `●` aberta, `×` fechada e `◆` com merge. A linha em foco tem o título em negrito e `◂` no fim, e uma linha de `─` separa o uso da árvore.

## Licença

[MIT](LICENSE).
