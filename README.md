# AdegaApp

Sistema local de vendas, caixa e controle de estoque para adega. O projeto usa PHP 8, SQLite e HTML/CSS/JavaScript e pode funcionar como aplicativo de Windows por meio do PHP Desktop.

## Funcionalidades

- Venda por unidade ou fardo, com baixa automática no estoque.
- Leitura de código de barras e vários códigos vinculados ao mesmo produto.
- Cadastro de produtos, categorias, preços, custos, validade e estoque mínimo.
- Entrada de compras e reposição de estoque em unidades ou fardos.
- Abertura e fechamento de caixa, sangria e suprimento.
- Cancelamento de venda com devolução automática ao estoque.
- Combos de produtos e categorias.
- Histórico de vendas e movimentações de estoque.
- Resumo diário, lucro e ranking dos produtos mais vendidos.
- Backup manual do banco de dados.

## Estrutura

```text
AdegaApp/
├── icone.ico
├── settings.json
└── app/
    ├── api/
    ├── app.js
    ├── codigos.js
    ├── codigos.php
    ├── db.php
    ├── index.html
    ├── operacao.js
    ├── operacao.php
    ├── schema.sql
    └── style.css
```

O banco `app/data/adega.sqlite` é criado automaticamente na primeira execução. Ele não faz parte do repositório para impedir a publicação de estoque, vendas e outros dados reais.

## Executar com PHP

É necessário ter PHP 8 ou mais recente com as extensões PDO e SQLite habilitadas.

```bash
cd app
php -S localhost:8000
```

Depois, abra `http://localhost:8000` no navegador.

## Executar como aplicativo no Windows

1. Baixe uma distribuição compatível do PHP Desktop Chrome.
2. Copie a pasta `app`, o arquivo `settings.json` e o `icone.ico` deste repositório para a pasta do PHP Desktop.
3. Coloque uma versão compatível do PHP na pasta `php` do runtime.
4. Abra `phpdesktop-chrome.exe`.

O runtime, o banco de dados e os arquivos de cache ficam fora do Git por serem grandes, gerados localmente ou conterem dados da operação.
