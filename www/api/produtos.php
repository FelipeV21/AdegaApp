<?php
require_once __DIR__ . '/../db.php';

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit;
}

$pdo = getDB();
set_exception_handler(function(Throwable $e) { jsonResponse(['erro'=>$e->getMessage()],422); });
$metodo = $_SERVER['REQUEST_METHOD'];

// O servidor web embutido do app (Mongoose) exige autenticação pra métodos
// PUT/DELETE de verdade, mesmo em localhost. Pra evitar isso, o front-end manda
// POST com ?_method=PUT ou ?_method=DELETE, e a gente trata aqui como se fosse.
if ($metodo === 'POST' && isset($_GET['_method'])) {
    $metodo = strtoupper($_GET['_method']);
}

switch ($metodo) {

    // -------------------------------------------------------
    // GET /api/produtos.php             -> lista tudo (ativos)
    // GET /api/produtos.php?busca=xxx   -> busca por nome/marca
    // GET /api/produtos.php?categoria_id=2
    // GET /api/produtos.php?estoque_baixo=1  -> só os abaixo do mínimo
    // -------------------------------------------------------
    case 'GET':
        $sql = "SELECT p.*, c.nome AS categoria_nome
                  FROM produtos p
                  JOIN categorias c ON c.id = p.categoria_id
                 WHERE p.ativo = 1";
        $params = [];

        if (!empty($_GET['busca'])) {
            $sql .= " AND (p.nome LIKE :busca OR p.marca LIKE :busca OR p.codigo_barras LIKE :busca OR p.codigo_fardo LIKE :busca)";
            $params['busca'] = '%' . $_GET['busca'] . '%';
        }

        if (!empty($_GET['categoria_id'])) {
            $sql .= " AND p.categoria_id = :categoria_id";
            $params['categoria_id'] = $_GET['categoria_id'];
        }

        if (!empty($_GET['estoque_baixo'])) {
            $sql .= " AND p.estoque_atual <= p.estoque_minimo";
        }

        // produtos com validade vencida ou vencendo nos próximos 7 dias
        if (!empty($_GET['vencendo'])) {
            $sql .= " AND p.validade IS NOT NULL AND date(p.validade) <= date('now','localtime','+14 days')";
        }

        $sql .= !empty($_GET['vencendo']) ? " ORDER BY p.validade ASC" : " ORDER BY c.nome, p.nome";

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $produtos = $stmt->fetchAll();

        // calcula o lucro por unidade e a margem de cada produto, pra não
        // precisar recalcular isso em vários lugares do front-end
        foreach ($produtos as &$p) {
            $precoAtivo = !empty($p['preco_promocional']) ? (float) $p['preco_promocional'] : (float) $p['preco_venda'];
            $p['lucro_unitario'] = round($precoAtivo - (float) $p['preco_custo'], 2);
            $p['margem_percentual'] = $precoAtivo > 0 ? round(($p['lucro_unitario'] / $precoAtivo) * 100, 1) : 0;
        }

        jsonResponse($produtos);
        break;

    // -------------------------------------------------------
    // POST /api/produtos.php  -> cadastra um novo produto
    // body: { nome, marca, categoria_id, preco_custo, preco_venda,
    //         preco_promocional, unidades_por_fardo, preco_fardo,
    //         estoque_atual, estoque_minimo, validade }
    // -------------------------------------------------------
    case 'POST':
        $body = readJsonBody();
        validarProduto($body);

        if (empty($body['nome']) || empty($body['categoria_id'])) {
            jsonResponse(['erro' => 'Nome e categoria são obrigatórios'], 422);
        }

        $stmt = $pdo->prepare("
            INSERT INTO produtos (
                nome, marca, categoria_id, preco_custo, preco_venda, preco_promocional,
                unidades_por_fardo, preco_fardo, estoque_atual, estoque_minimo, validade, codigo_barras, codigo_fardo
            ) VALUES (
                :nome, :marca, :categoria_id, :preco_custo, :preco_venda, :preco_promocional,
                :unidades_por_fardo, :preco_fardo, :estoque_atual, :estoque_minimo, :validade, :codigo_barras, :codigo_fardo
            )
        ");
        $stmt->execute([
            'nome'               => $body['nome'],
            'codigo_barras' => $body['codigo_barras'] ?? null,
            'codigo_fardo' => $body['codigo_fardo'] ?? null,
            'marca'              => $body['marca'] ?? null,
            'categoria_id'       => $body['categoria_id'],
            'preco_custo'        => $body['preco_custo'] ?? 0,
            'preco_venda'        => $body['preco_venda'] ?? 0,
            'preco_promocional'  => !empty($body['preco_promocional']) ? $body['preco_promocional'] : null,
            'unidades_por_fardo' => !empty($body['unidades_por_fardo']) ? (int) $body['unidades_por_fardo'] : null,
            'preco_fardo'        => !empty($body['preco_fardo']) ? $body['preco_fardo'] : null,
            'estoque_atual'      => $body['estoque_atual'] ?? 0,
            'estoque_minimo'     => $body['estoque_minimo'] ?? 5,
            'validade'           => !empty($body['validade']) ? $body['validade'] : null,
        ]);

        jsonResponse(['id' => $pdo->lastInsertId(), 'mensagem' => 'Produto cadastrado'], 201);
        break;

    // -------------------------------------------------------
    // PUT /api/produtos.php?id=5  -> edita nome, preço, estoque etc
    // body: qualquer subconjunto dos campos do produto
    // (é assim que você muda preço rapidinho sem recriar o produto -
    //  o histórico de preço é salvo sozinho pelo trigger do banco)
    // -------------------------------------------------------
    case 'PUT':
        $id = $_GET['id'] ?? null;
        if (!$id) {
            jsonResponse(['erro' => 'Informe o id do produto'], 422);
        }

        $body = readJsonBody();
        validarProduto($body);
        $camposPermitidos = [
            'codigo_barras', 'codigo_fardo',
            'nome', 'marca', 'categoria_id', 'preco_custo', 'preco_venda', 'preco_promocional',
            'unidades_por_fardo', 'preco_fardo', 'estoque_atual', 'estoque_minimo', 'validade',
        ];
        $camposNumericosLimpaveis = ['preco_promocional', 'unidades_por_fardo', 'preco_fardo'];

        $sets = [];
        $params = ['id' => $id];
        foreach ($camposPermitidos as $campo) {
            if (array_key_exists($campo, $body)) {
                $sets[] = "$campo = :$campo";
                $valor = $body[$campo];
                if ($valor === '' && ($campo === 'validade' || in_array($campo, $camposNumericosLimpaveis, true))) {
                    $valor = null; // permite limpar esses campos opcionais
                }
                $params[$campo] = $valor;
            }
        }

        if (empty($sets)) {
            jsonResponse(['erro' => 'Nenhum campo pra atualizar'], 422);
        }

        $sets[] = "atualizado_em = datetime('now', 'localtime')";
        $sql = "UPDATE produtos SET " . implode(', ', $sets) . " WHERE id = :id";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);

        jsonResponse(['mensagem' => 'Produto atualizado']);
        break;

    // -------------------------------------------------------
    // DELETE /api/produtos.php?id=5  -> remove (exclusão lógica,
    // mantém o histórico de vendas antigas intacto)
    // -------------------------------------------------------
    case 'DELETE':
        $id = $_GET['id'] ?? null;
        if (!$id) {
            jsonResponse(['erro' => 'Informe o id do produto'], 422);
        }

        $stmt = $pdo->prepare("UPDATE produtos SET ativo = 0 WHERE id = :id");
        $stmt->execute(['id' => $id]);

        jsonResponse(['mensagem' => 'Produto removido']);
        break;

    default:
        jsonResponse(['erro' => 'Método não suportado'], 405);
}

function validarProduto(array &$b): void {
    foreach(['codigo_barras','codigo_fardo'] as $campo) if(array_key_exists($campo,$b)) {
        $v=trim((string)$b[$campo]);
        if($v!=='' && !preg_match('/^[\x21-\x7E]{1,80}$/D',$v)) throw new Exception('Código inválido (use até 80 caracteres sem espaços)');
        $b[$campo]=$v===''?null:$v;
    }
    foreach(['preco_custo','preco_venda','preco_promocional','preco_fardo'] as $campo)
        if(isset($b[$campo]) && $b[$campo]!=='') $b[$campo]=valorPositivo($b[$campo]);
    foreach(['estoque_atual','estoque_minimo','unidades_por_fardo'] as $campo)
        if(isset($b[$campo]) && $b[$campo]!=='') {
            if(filter_var($b[$campo],FILTER_VALIDATE_INT)===false || $b[$campo]<0) throw new Exception('Quantidade de estoque/fardo inválida');
        }
}
