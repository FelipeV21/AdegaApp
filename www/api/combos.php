<?php
require_once __DIR__ . '/../db.php';

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit;
}

$pdo = getDB();
$metodo = $_SERVER['REQUEST_METHOD'];

if ($metodo === 'POST' && isset($_GET['_method'])) {
    $metodo = strtoupper($_GET['_method']);
}

function buscarItensDoCombo(PDO $pdo, int $comboId): array {
    $stmt = $pdo->prepare("
        SELECT ci.*, p.nome AS produto_nome, cat.nome AS categoria_nome
          FROM combo_itens ci
          LEFT JOIN produtos p ON p.id = ci.produto_id
          LEFT JOIN categorias cat ON cat.id = ci.categoria_id
         WHERE ci.combo_id = :id
         ORDER BY ci.id
    ");
    $stmt->execute(['id' => $comboId]);
    return $stmt->fetchAll();
}

switch ($metodo) {

    // -------------------------------------------------------
    // GET /api/combos.php  -> lista combos ativos, com os itens de cada um
    // -------------------------------------------------------
    case 'GET':
        $combos = $pdo->query("SELECT * FROM combos WHERE ativo = 1 ORDER BY nome")->fetchAll();
        foreach ($combos as &$c) {
            $c['itens'] = buscarItensDoCombo($pdo, $c['id']);
        }
        jsonResponse($combos);
        break;

    // -------------------------------------------------------
    // POST /api/combos.php  -> cria um combo novo
    // body: {
    //   nome: "Combo Red Label",
    //   preco: 130.00,
    //   itens: [
    //     { tipo: "produto", produto_id: 12, quantidade: 1 },
    //     { tipo: "categoria", categoria_id: 4, quantidade: 4 }
    //   ]
    // }
    // -------------------------------------------------------
    case 'POST':
        $body = readJsonBody();

        if (empty($body['nome']) || empty($body['preco']) || empty($body['itens'])) {
            jsonResponse(['erro' => 'Nome, preço e ao menos um item são obrigatórios'], 422);
        }

        try {
            $pdo->beginTransaction();

            $stmt = $pdo->prepare("INSERT INTO combos (nome, preco) VALUES (:nome, :preco)");
            $stmt->execute(['nome' => $body['nome'], 'preco' => $body['preco']]);
            $comboId = $pdo->lastInsertId();

            $stmtItem = $pdo->prepare("
                INSERT INTO combo_itens (combo_id, tipo, produto_id, categoria_id, quantidade)
                VALUES (:combo_id, :tipo, :produto_id, :categoria_id, :quantidade)
            ");
            foreach ($body['itens'] as $item) {
                if (empty($item['tipo']) || !in_array($item['tipo'], ['produto', 'categoria'], true)) {
                    throw new Exception('Cada item precisa ser do tipo "produto" ou "categoria"');
                }
                $stmtItem->execute([
                    'combo_id'     => $comboId,
                    'tipo'         => $item['tipo'],
                    'produto_id'   => $item['tipo'] === 'produto' ? $item['produto_id'] : null,
                    'categoria_id' => $item['tipo'] === 'categoria' ? $item['categoria_id'] : null,
                    'quantidade'   => $item['quantidade'] ?? 1,
                ]);
            }

            $pdo->commit();
            jsonResponse(['id' => $comboId, 'mensagem' => 'Combo cadastrado'], 201);
        } catch (Exception $e) {
            $pdo->rollBack();
            jsonResponse(['erro' => $e->getMessage()], 422);
        }
        break;

    // -------------------------------------------------------
    // PUT /api/combos.php?id=3  -> edita nome/preço e substitui os itens
    // (mais simples do que tentar "casar" item por item: apaga os
    //  itens antigos e recria com o que veio no body)
    // -------------------------------------------------------
    case 'PUT':
        $id = $_GET['id'] ?? null;
        if (!$id) {
            jsonResponse(['erro' => 'Informe o id do combo'], 422);
        }

        $body = readJsonBody();

        try {
            $pdo->beginTransaction();

            if (isset($body['nome']) || isset($body['preco'])) {
                $sets = [];
                $params = ['id' => $id];
                if (isset($body['nome'])) { $sets[] = 'nome = :nome'; $params['nome'] = $body['nome']; }
                if (isset($body['preco'])) { $sets[] = 'preco = :preco'; $params['preco'] = $body['preco']; }
                $pdo->prepare("UPDATE combos SET " . implode(', ', $sets) . " WHERE id = :id")->execute($params);
            }

            if (!empty($body['itens'])) {
                $pdo->prepare("DELETE FROM combo_itens WHERE combo_id = :id")->execute(['id' => $id]);
                $stmtItem = $pdo->prepare("
                    INSERT INTO combo_itens (combo_id, tipo, produto_id, categoria_id, quantidade)
                    VALUES (:combo_id, :tipo, :produto_id, :categoria_id, :quantidade)
                ");
                foreach ($body['itens'] as $item) {
                    $stmtItem->execute([
                        'combo_id'     => $id,
                        'tipo'         => $item['tipo'],
                        'produto_id'   => $item['tipo'] === 'produto' ? $item['produto_id'] : null,
                        'categoria_id' => $item['tipo'] === 'categoria' ? $item['categoria_id'] : null,
                        'quantidade'   => $item['quantidade'] ?? 1,
                    ]);
                }
            }

            $pdo->commit();
            jsonResponse(['mensagem' => 'Combo atualizado']);
        } catch (Exception $e) {
            $pdo->rollBack();
            jsonResponse(['erro' => $e->getMessage()], 422);
        }
        break;

    // -------------------------------------------------------
    // DELETE /api/combos.php?id=3  -> desativa o combo (não apaga
    // histórico de vendas antigas que usaram ele)
    // -------------------------------------------------------
    case 'DELETE':
        $id = $_GET['id'] ?? null;
        if (!$id) {
            jsonResponse(['erro' => 'Informe o id do combo'], 422);
        }
        $pdo->prepare("UPDATE combos SET ativo = 0 WHERE id = :id")->execute(['id' => $id]);
        jsonResponse(['mensagem' => 'Combo removido']);
        break;

    default:
        jsonResponse(['erro' => 'Método não suportado'], 405);
}
