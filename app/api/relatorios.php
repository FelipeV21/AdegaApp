<?php
require_once __DIR__ . '/../db.php';

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit;
}

$pdo = getDB();
$tipo = $_GET['tipo'] ?? '';

// -------------------------------------------------------
// GET /api/relatorios.php?tipo=fechamento&data=2026-08-12
// -> totais do dia por forma de pagamento + lucro do dia
// -------------------------------------------------------
if ($tipo === 'fechamento') {
    $data = $_GET['data'] ?? date('Y-m-d');

    $stmt = $pdo->prepare("
        SELECT forma_pagamento, COUNT(*) AS qtd, SUM(valor_total) AS total
          FROM vendas
         WHERE cancelada_em IS NULL AND date(data_hora) = :data
         GROUP BY forma_pagamento
    ");
    $stmt->execute(['data' => $data]);
    $porFormaPagamento = $stmt->fetchAll();

    $totalGeralStmt = $pdo->prepare("SELECT COUNT(*) AS qtd, COALESCE(SUM(valor_total),0) AS total FROM vendas WHERE cancelada_em IS NULL AND date(data_hora) = :data");
    $totalGeralStmt->execute(['data' => $data]);
    $totalGeral = $totalGeralStmt->fetch();

    // lucro do dia: usa o custo "fotografado" em cada item no momento da venda
    $lucroStmt = $pdo->prepare("
        SELECT COALESCE(SUM(vi.subtotal), 0) AS receita,
               COALESCE(SUM(vi.quantidade * vi.custo_unitario), 0) AS custo
          FROM venda_itens vi
          JOIN vendas v ON v.id = vi.venda_id
         WHERE v.cancelada_em IS NULL AND date(v.data_hora) = :data
    ");
    $lucroStmt->execute(['data' => $data]);
    $lucro = $lucroStmt->fetch();
    $receita = (float) $totalGeral['total'];
    $custo = (float) $lucro['custo'];

    jsonResponse([
        'data' => $data,
        'total_geral' => (float) $totalGeral['total'],
        'quantidade_vendas' => (int) $totalGeral['qtd'],
        'por_forma_pagamento' => $porFormaPagamento,
        'lucro' => [
            'receita' => $receita,
            'custo' => $custo,
            'lucro' => $receita - $custo,
            'margem' => $receita > 0 ? (($receita - $custo) / $receita) * 100 : 0,
        ],
    ]);
}

// -------------------------------------------------------
// GET /api/relatorios.php?tipo=mais_vendidos&periodo=hoje|semana|mes|tudo
// -------------------------------------------------------
if ($tipo === 'mais_vendidos') {
    $periodo = $_GET['periodo'] ?? 'tudo';
    $filtro = '';
    switch ($periodo) {
        case 'hoje':
            $filtro = "AND date(v.data_hora) = date('now','localtime')";
            break;
        case 'semana':
            $filtro = "AND date(v.data_hora) >= date('now','localtime','-6 days')";
            break;
        case 'mes':
            $filtro = "AND strftime('%Y-%m', v.data_hora) = strftime('%Y-%m','now','localtime')";
            break;
        default:
            $filtro = '';
    }

    $stmt = $pdo->query("
        SELECT p.nome, p.marca, SUM(vi.quantidade) AS total_qtd, SUM(vi.subtotal) AS total_valor
          FROM venda_itens vi
          JOIN produtos p ON p.id = vi.produto_id
          JOIN vendas v ON v.id = vi.venda_id
         WHERE v.cancelada_em IS NULL $filtro
         GROUP BY p.id
         ORDER BY total_qtd DESC
         LIMIT 10
    ");
    jsonResponse($stmt->fetchAll());
}

jsonResponse(['erro' => 'Informe um tipo de relatório válido (fechamento ou mais_vendidos)'], 422);
