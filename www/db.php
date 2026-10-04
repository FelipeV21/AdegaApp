<?php
/**
 * CONEXÃO COM O BANCO (SQLite)
 * O arquivo do banco fica em /data/adega.sqlite.
 * Na primeira execução, se o arquivo não existir, ele é criado
 * automaticamente a partir do schema.sql.
 * Em atualizações do sistema, migrarBanco() garante que bancos
 * já existentes ganhem as tabelas/colunas novas sem perder dados.
 */

function getDB(): PDO {
    $dbFile = __DIR__ . '/data/adega.sqlite';
    $precisaCriar = !file_exists($dbFile);

    if (!is_dir(__DIR__ . '/data')) {
        mkdir(__DIR__ . '/data', 0777, true);
    }

    $pdo = new PDO('sqlite:' . $dbFile);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('PRAGMA foreign_keys = ON');
    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->sqliteCreateFunction('mov_tipo', fn() => $GLOBALS['mov_tipo'] ?? 'ajuste');
    $pdo->sqliteCreateFunction('mov_ref', fn() => $GLOBALS['mov_ref'] ?? null);

    if ($precisaCriar) {
        $schema = file_get_contents(__DIR__ . '/schema.sql');
        $pdo->exec($schema);
    }

    migrarBanco($pdo);
    require_once __DIR__ . '/operacao.php';
    migrarOperacao($pdo);
    require_once __DIR__ . '/codigos.php';
    migrarCodigos($pdo);

    return $pdo;
}

/**
 * Deixa bancos criados por versões antigas do sistema em dia com o
 * schema atual (novas tabelas/colunas), sem apagar nada que já existia.
 * Roda em toda requisição, mas é uma checagem barata (PRAGMA table_info).
 */
function migrarBanco(PDO $pdo): void {
    adicionarColunaSeNaoExistir($pdo, 'vendas', 'cancelada_em', 'TEXT');
    adicionarColunaSeNaoExistir($pdo, 'vendas', 'motivo_cancelamento', 'TEXT');
    adicionarColunaSeNaoExistir($pdo, 'produtos', 'validade', 'DATE');
    adicionarColunaSeNaoExistir($pdo, 'produtos', 'preco_promocional', 'REAL');
    adicionarColunaSeNaoExistir($pdo, 'produtos', 'unidades_por_fardo', 'INTEGER');
    adicionarColunaSeNaoExistir($pdo, 'produtos', 'preco_fardo', 'REAL');
    adicionarColunaSeNaoExistir($pdo, 'vendas', 'valor_recebido', 'REAL');
    adicionarColunaSeNaoExistir($pdo, 'vendas', 'troco', 'REAL');
    adicionarColunaSeNaoExistir($pdo, 'vendas', 'desconto', 'REAL NOT NULL DEFAULT 0');
    adicionarColunaSeNaoExistir($pdo, 'venda_itens', 'custo_unitario', 'REAL NOT NULL DEFAULT 0');
    adicionarColunaSeNaoExistir($pdo, 'venda_itens', 'tipo_venda', "TEXT NOT NULL DEFAULT 'unidade'");
    adicionarColunaSeNaoExistir($pdo, 'venda_itens', 'combo_nome', 'TEXT');
    adicionarColunaSeNaoExistir($pdo, 'venda_itens', 'grupo_combo', 'TEXT');

    // tabelas de combo, pra bancos criados antes dessa funcionalidade existir
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS combos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            preco REAL NOT NULL,
            ativo INTEGER NOT NULL DEFAULT 1,
            criado_em TEXT DEFAULT (datetime('now','localtime'))
        )
    ");
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS combo_itens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            combo_id INTEGER NOT NULL,
            tipo TEXT NOT NULL CHECK (tipo IN ('produto', 'categoria')),
            produto_id INTEGER,
            categoria_id INTEGER,
            quantidade INTEGER NOT NULL DEFAULT 1,
            FOREIGN KEY (combo_id) REFERENCES combos(id) ON DELETE CASCADE,
            FOREIGN KEY (produto_id) REFERENCES produtos(id),
            FOREIGN KEY (categoria_id) REFERENCES categorias(id)
        )
    ");

    // trigger que devolve o estoque quando uma venda é cancelada (apagada)
    $pdo->exec("
        CREATE TRIGGER IF NOT EXISTS trg_repor_estoque
        AFTER DELETE ON venda_itens
        BEGIN
            UPDATE produtos
            SET estoque_atual = estoque_atual + OLD.quantidade,
                atualizado_em = datetime('now','localtime')
            WHERE id = OLD.produto_id;
        END
    ");
}

function adicionarColunaSeNaoExistir(PDO $pdo, string $tabela, string $coluna, string $definicaoSql): void {
    $colunas = $pdo->query("PRAGMA table_info($tabela)")->fetchAll(PDO::FETCH_ASSOC);
    foreach ($colunas as $c) {
        if ($c['name'] === $coluna) {
            return; // já existe
        }
    }
    $pdo->exec("ALTER TABLE $tabela ADD COLUMN $coluna $definicaoSql");
}

function jsonResponse($dados, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($dados, JSON_UNESCAPED_UNICODE);
    exit;
}

function readJsonBody(): array {
    $raw = file_get_contents('php://input');
    $dados = json_decode($raw, true);
    return is_array($dados) ? $dados : [];
}
