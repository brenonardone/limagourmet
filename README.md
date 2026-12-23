# 🧁 Lima Gourmet

App web (PWA) para a gestão da loja de sobremesas **Lima Gourmet**: vendas do dia, catálogo com ficha técnica e margem, matéria-prima com estoque, eventos/encomendas e fechamento do mês.

- 100% HTML + CSS + JavaScript puro — sem backend, sem dependências.
- Os dados ficam salvos **no próprio celular** (localStorage).
- Funciona **offline** e pode ser **instalado na tela inicial**.
- Publicado automaticamente no **GitHub Pages** a cada push na `main`.

## Funcionalidades

| Aba | O que faz |
|---|---|
| **Início** | Vendas de hoje e do mês, lucro estimado, ticket médio, gráfico dos últimos 7 dias, top 5 produtos e alertas (estoque baixo, eventos dos próximos 7 dias, datas comemorativas). |
| **Vendas** | Lançamento em **2 toques**: toque no produto → **Finalizar** (Pix já vem marcado). Dá para ajustar a quantidade, trocar a forma de pagamento e informar o cliente. Lista do dia com editar/excluir. **Baixa automática do estoque** pela ficha técnica (e devolução ao excluir). |
| **Catálogo** | Produtos com foto, categoria, preço, custo e margem. Busca, filtro por categoria e ativar/desativar. Botão **Novo produto**. |
| **Produto** | Nome, categoria, foto, preço, rendimento e **ficha técnica** (insumos + quantidades). Custo e margem calculados na hora. |
| **Insumos** | Nome, unidade (kg, g, L, ml, un), custo por unidade, estoque atual e mínimo, fornecedor. Botões **Entrada de compra** e **Ajuste de estoque**. Fundo vermelho-claro quando abaixo do mínimo. |
| **Eventos** | Calendário e lista de encomendas: cliente, data/hora, produtos, valor, sinal, status (pendente, confirmado, entregue). Datas comemorativas destacadas com lembrete. Ao marcar como entregue, oferece lançar o pedido como venda. |
| **Mês** | Fechamento por mês/ano: faturamento, custo dos insumos, despesas extras, lucro líquido; vendas por produto, por forma de pagamento e por semana. Exporta **PDF** (impressão) e **CSV**. |
| **⚙️ Configurações** (engrenagem no topo) | **Exportar tudo (Excel)**, **Compartilhar planilha** e **Importar planilha**; backup **JSON**; CSVs separados; carregar/limpar dados de exemplo; apagar tudo. |

### Como o custo é calculado
Na ficha técnica você informa os insumos da **receita inteira** e o **rendimento** (quantas unidades ela rende).
Exemplo: uma receita de brigadeiro custa R$ 36,00 e rende 30 unidades → **custo por unidade = R$ 1,20**.
Ao vender 10 brigadeiros, o app tira do estoque 10/30 da receita.

### Exportar, compartilhar e importar a planilha
Em ⚙️ → **Exportar todos os dados**:
- **Exportar tudo (Excel)** baixa um `.xlsx` com uma aba para cada assunto: *Resumo mensal, Vendas, Produtos, Ficha técnica, Insumos, Eventos e Despesas*. Os valores em R$ já vêm formatados, prontos para somar e filtrar.
- **Compartilhar planilha** abre o menu do celular (WhatsApp, e-mail, Drive…) com o arquivo anexado. Se o navegador não suportar, o arquivo é baixado.
- **Importar planilha** carrega no app uma planilha exportada por ele, com **todos** os dados (fotos e fichas técnicas inclusive). Serve para passar os dados para outro celular ou receber os dados de outra pessoa.

> A planilha tem uma aba oculta chamada `_dados`, que é a cópia exata usada na importação. Editar as abas visíveis no Excel **não** muda o que é importado. A importação **substitui** os dados do aparelho que recebe, e o app sempre pede confirmação antes.

### Dados de exemplo
No primeiro uso o app já vem com produtos, insumos, vendas e eventos de exemplo para testar.
Para começar de verdade: **Início → Limpar** (ou ⚙️ → *Limpar dados de exemplo*). Só os exemplos são removidos; o que você cadastrou fica.

> ⚠️ **Faça backup!** Os dados ficam só no aparelho. Se limpar os dados do navegador ou trocar de celular, eles se perdem. Use ⚙️ → **Exportar backup (JSON)** toda semana e guarde no Google Drive/WhatsApp. Para levar a outro celular, use **Importar backup**.

## Sincronização com o GitHub (opcional)

Guarda os dados num arquivo `dados.json` do seu repositório, numa branch separada. Assim nada se perde ao limpar o navegador ou trocar de celular, e dá para usar o app em mais de um aparelho.

> ⚠️ **Use um repositório PRIVADO.** Num repositório público, qualquer pessoa pode ver no github.com as vendas, os clientes e os valores. O app mostra um aviso quando o repositório é público. Uma saída é criar um repositório privado só para os dados (por exemplo, `limagourmet-dados`), já que o GitHub Pages do site precisa de um repositório público nos planos gratuitos.

**1. Criar o token (uma vez):**
1. Abra github.com › **Settings** › **Developer settings** › **Personal access tokens** › **Fine-grained tokens** › **Generate new token**.
2. Em **Repository access**, escolha **Only select repositories** e marque só o repositório dos dados.
3. Em **Permissions › Repository permissions**, coloque **Contents: Read and write**.
4. Gere o token e copie (ele começa com `github_pat_`).

**2. Conectar no app:** abra ⚙️ **Configurações › Sincronização**. Preencha:
- **Repositório:** no formato `usuario/repositorio`. Ele já vem preenchido quando o app está em `usuario.github.io/repositorio`.
- **Branch:** o padrão é `dados`. Se ela não existir, o app cria.
- **Token:** o que você copiou no passo 1.

Toque em **Conectar**.

**Como funciona:**
- **Quando envia:** cada alteração é enviada uns 4 segundos depois, e várias mudanças seguidas vão num envio só. O app também busca os dados ao abrir, ao voltar para ele e quando a internet volta, e tenta enviar o que estiver pendente ao fechar.
- **Branch principal recusada:** o app nunca grava na branch principal, a que publica o site.
- **Ao conectar:**
  - Aparelho vazio, ou só com os exemplos: recupera tudo do GitHub.
  - GitHub vazio: envia os dados do aparelho.
  - Os dois com dados diferentes: o app pergunta qual versão manter.
- **Mudanças nos dois lados:** vale a versão alterada por último.
- **Cópias de segurança:** a versão substituída fica guardada em **Configurações › Cópias de segurança** (as 8 últimas), com o botão **Restaurar**.
- **Sem internet:** a alteração fica pendente e é enviada depois. Se a sincronização falhar, aparece uma faixa na tela inicial.
- **Onde fica o token:** só no aparelho. Ele não entra no backup, nas planilhas, nas cópias nem no `dados.json`. Para tirar, toque em **Desconectar**.
- **Formato do arquivo:** o `dados.json` tem o mesmo formato do backup (.json), mais o campo `atualizadoEm`.

## Publicar no GitHub Pages

1. Envie os arquivos para a branch **`main`** do repositório no GitHub.
2. No GitHub, abra o repositório → **Settings** → **Pages**.
3. Em **Build and deployment** → **Source**, escolha **GitHub Actions**.
4. Pronto. A cada push na `main`, o workflow `.github/workflows/deploy.yml` publica o site.
   Acompanhe na aba **Actions**. Se o primeiro deploy rodou antes do passo 3, clique em *Deploy no GitHub Pages* → **Run workflow**.
5. O endereço será: `https://<seu-usuario>.github.io/<nome-do-repositorio>/`

> Ao publicar uma versão nova, aumente `CACHE_VERSION` em `sw.js` (ex.: `lima-gourmet-v2`) para que os celulares baixem a atualização. Ela aparece na segunda vez que o app é aberto.

## Instalar no celular

**Android (Chrome):** abra o endereço do site → menu **⋮** → **Instalar app** (ou *Adicionar à tela inicial*). Também dá para usar o botão em ⚙️ → *Instalar Lima Gourmet*.

**iPhone (Safari):** abra o endereço no **Safari** → botão **Compartilhar** (quadrado com seta ⬆️) → **Adicionar à Tela de Início** → *Adicionar*.

Depois de instalado, o app abre em tela cheia e funciona sem internet.

## Rodar no computador (teste local)

O service worker exige um servidor (não funciona abrindo o arquivo direto). Na pasta do projeto:

```bash
python3 -m http.server 8080
```

Abra http://localhost:8080 no navegador.

## Estrutura

```
index.html              Estrutura da página
style.css               Design system (tokens no topo) + componentes + telas + impressão
app.js                  Toda a lógica, comentada por seções
manifest.json           Configuração do PWA (nome, ícones, cores)
sw.js                   Service worker (cache para uso offline)
icons/                  Ícones do app (SVG original + PNGs)
fonts/                  Fraunces (títulos) e Inter (interface), licença SIL OFL
.github/workflows/deploy.yml   Deploy automático no GitHub Pages
```

## Design

- **Tokens centralizados** no início de `style.css` (`:root`): cores da marca (dourado, creme, chocolate), neutros, cores de estado (sucesso, alerta, erro, informação), tipografia, espaçamentos, raios, sombras, alturas e larguras. Os componentes usam só esses tokens.
- **Tipografia:** Fraunces nos títulos de página e Inter no restante, com números tabulares nos valores. As fontes vão junto com o app, então funcionam offline.
- **Tamanhos de tela:**
  - Celular: menu inferior, botão flutuante e barra de "Finalizar" fixa nas vendas.
  - Tablet (a partir de 720px): mais colunas e janelas centralizadas.
  - Computador (a partir de 1024px): menu lateral, tabelas com colunas e carrinho fixo à direita.
- **Ícones** em traço fino (SVG desenhado no próprio `app.js`), sem emojis.
