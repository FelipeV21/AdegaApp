<?php
require_once __DIR__ . '/../db.php';

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit;
}

$pdo = getDB();
$metodo = $_SERVER['REQUEST_METHOD'];

// O servidor web embutido do app (Mongoose) exige autenticação pra DELETE de
// verdade, mesmo em localhost. Pra evitar isso, o front-end manda POST com
// ?_method=DELETE, e a gente trata aqui como se fosse.
if ($metodo === 'POST' && isset($_GET['_method'])) {
    $metodo = strtoupper($_GET['_method']);
}

if ($metodo === 'GET') {
    $stmt = $pdo->query("SELECT * FROM categorias ORDER BY nome");
    jsonResponse($stmt->fetchAll());
}

// POST /api/categorias.php  body: { nome: "Salgadinhos" }
if ($metodo === 'POST') {
    $body = readJsonBody();
    if (empty($body['nome'])) {
        jsonResponse(['erro' => 'Informe o nome da categoria'], 422);
    }
    try {
        $stmt = $pdo->prepare("INSERT INTO categorias (nome) VALUES (:nome)");
        $stmt->execute(['nome' => trim($body['nome'])]);
        jsonResponse(['id' => $pdo->lastInsertId(), 'mensagem' => 'Categoria criada'], 201);
    } catch (PDOException $e) {
        jsonResponse(['erro' => 'Essa categoria já existe'], 422);
    }
}

// DELETE /api/categorias.php?id=3
if ($metodo === 'DELETE') {
    $id = $_GET['id'] ?? null;
    if (!$id) {
        jsonResponse(['erro' => 'Informe o id da categoria'], 422);
    }

    // conta quantos produtos (ativos ou não) ainda apontam pra essa categoria
    $stmt = $pdo->prepare("SELECT COUNT(*) AS total FROM produtos WHERE categoria_id = :id");
    $stmt->execute(['id' => $id]);
    $total = (int) $stmt->fetch()['total'];

    if ($total > 0) {
        jsonResponse([
            'erro' => "Essa categoria tem $total produto(s) cadastrado(s). Mova ou remova esses produtos antes de excluir a categoria."
        ], 422);
    }

    $stmt = $pdo->prepare("DELETE FROM categorias WHERE id = :id");
    $stmt->execute(['id' => $id]);
    jsonResponse(['mensagem' => 'Categoria excluída']);
}

jsonResponse(['erro' => 'Método não suportado'], 405);
