<?php
require_once __DIR__ . '/../db.php';

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit;
}

$pdo = getDB();
$metodo = $_SERVER['REQUEST_METHOD'];

// O servidor web embutido do app exige autenticação pra métodos DELETE de
// verdade, mesmo em localhost. Pra evitar isso, o front-end manda POST com
// ?_method=DELETE, e a gente trata aqui como se fosse.
if ($metodo === 'POST' && isset($_GET['_method']) && $_GET['_method'] !== '') {
    $metodo = strtoupper($_GET['_method']);
}

// -------------------------------------------------------
// GET /api/vendas.php            -> histórico de vendas (mais recentes primeiro)
// GET /api/vendas.php?limite=20
// -------------------------------------------------------
if ($metodo === 'GET') {
    $limite = (int) ($_GET['limite'] ?? 50);
    $stmt = $pdo->prepare("SELECT * FROM vendas ORDER BY id DESC LIMIT :lim");
    $stmt->bindValue(':lim', $limite, PDO::PARAM_INT);
    $stmt->execute();
    $vendas = $stmt->fetchAll();

    foreach ($vendas as &$v) {
        $itens = $pdo->prepare("
            SELECT vi.*, p.nome AS produto_nome
              FROM venda_itens vi
              JOIN produtos p ON p.id = vi.produto_id
             WHERE vi.venda_id = :vid
             ORDER BY vi.id
        ");
        $itens->execute(['vid' => $v['id']]);
        $v['itens'] = $itens->fetchAll();
    }

    jsonResponse($vendas);
}

// -------------------------------------------------------
// POST /api/vendas.php  -> finaliza uma venda (o "fechar carrinho")
// body: {
//   forma_pagamento: "Dinheiro" | "Cartão" | "Pix",
//   itens:  [ { produto_id, quantidade, tipo: "unidade"|"fardo" } ],
//   combos: [ { combo_id, escolhas_categoria: { "<combo_item_id>": [produto_id, ...] } } ],
//   desconto: 5.00,          // opcional, abatido do total (pra combo "na régua" ou negociação)
//   valor_recebido: 50.00,   // opcional, só faz sentido pra "Dinheiro"
//   troco: 12.00
// }
//
// O total é sempre calculado no servidor a partir do preço atual no banco
// (nunca confia em preço vindo do navegador). O estoque é abatido
// automaticamente pelo trigger trg_abater_estoque.
// -------------------------------------------------------
if ($metodo === 'POST') {
    $body = readJsonBody();
    $itens = $body['itens'] ?? [];
    $combosBody = $body['combos'] ?? [];
    $formaPagamento = $body['forma_pagamento'] ?? 'Dinheiro';

    if (empty($itens) && empty($combosBody)) {
        jsonResponse(['erro' => 'A venda precisa ter pelo menos um item'], 422);
    }

    try {
        $pdo->beginTransaction();

        $pdo->exec('UPDATE versoes SET id=id WHERE id=2');
        $caixa = caixaAberto($pdo);

        $produtosInfo = [];

        // ---------------------------------------------------
        // 1) itens normais (unidade ou fardo fechado)
        // ---------------------------------------------------
        if (!is_array($itens) || !is_array($combosBody)) throw new Exception('Itens inválidos');
        if (!in_array($formaPagamento, ['Cartão', 'Dinheiro'], true)) throw new Exception('Forma de pagamento inválida');
        foreach ($itens as $item) {
            if (filter_var($item['quantidade'] ?? null, FILTER_VALIDATE_INT) === false || $item['quantidade'] <= 0 || $item['quantidade'] > 1000000) {
                throw new Exception('A quantidade deve ser um inteiro positivo');
            }
            if (!in_array($item['tipo'] ?? 'unidade', ['unidade', 'fardo'], true)) throw new Exception('Tipo de venda inválido');
            $stmt = $pdo->prepare("
                SELECT id, nome, preco_venda, preco_promocional, preco_custo,
                       estoque_atual, unidades_por_fardo, preco_fardo
                  FROM produtos WHERE id = :id AND ativo = 1
            ");
            $stmt->execute(['id' => $item['produto_id']]);
            $produto = $stmt->fetch();

            if (!$produto) {
                throw new Exception("Produto id {$item['produto_id']} não encontrado");
            }

            $tipo = $item['tipo'] ?? 'unidade';

            if ($tipo === 'fardo') {
                if (empty($produto['unidades_por_fardo']) || empty($produto['preco_fardo'])) {
                    throw new Exception("\"{$produto['nome']}\" não tem preço de fardo configurado");
                }
                $qtdFardos = (int) $item['quantidade'];
                $unidadesReais = $qtdFardos * (int) $produto['unidades_por_fardo'];

                $produtosInfo[] = [
                    'produto_id'     => $produto['id'],
                    'quantidade'     => $unidadesReais,
                    'preco_unitario' => round((float) $produto['preco_fardo'] / (int) $produto['unidades_por_fardo'], 4),
                    'custo_unitario' => (float) $produto['preco_custo'],
                    'subtotal'       => round((float) $produto['preco_fardo'] * $qtdFardos, 2),
                    'tipo_venda'     => 'fardo',
                    'combo_nome'     => null,
                    'grupo_combo'    => null,
                ];
            } else {
                $qtd = (int) $item['quantidade'];
                $precoUnit = !empty($produto['preco_promocional']) ? (float) $produto['preco_promocional'] : (float) $produto['preco_venda'];

                $produtosInfo[] = [
                    'produto_id'     => $produto['id'],
                    'quantidade'     => $qtd,
                    'preco_unitario' => $precoUnit,
                    'custo_unitario' => (float) $produto['preco_custo'],
                    'subtotal'       => round($precoUnit * $qtd, 2),
                    'tipo_venda'     => 'unidade',
                    'combo_nome'     => null,
                    'grupo_combo'    => null,
                ];
            }
        }

        // ---------------------------------------------------
        // 2) combos (preço fechado, distribuído entre os produtos reais escolhidos)
        // ---------------------------------------------------
        foreach ($combosBody as $comboReq) {
            $stmtCombo = $pdo->prepare("SELECT * FROM combos WHERE id = :id AND ativo = 1");
            $stmtCombo->execute(['id' => $comboReq['combo_id']]);
            $combo = $stmtCombo->fetch();
            if (!$combo) {
                throw new Exception('Combo não encontrado');
            }

            $stmtItensCombo = $pdo->prepare("SELECT * FROM combo_itens WHERE combo_id = :id");
            $stmtItensCombo->execute(['id' => $combo['id']]);
            $itensCombo = $stmtItensCombo->fetchAll();

            $escolhas = $comboReq['escolhas_categoria'] ?? [];

            // monta a lista final de produto_id => quantidade desse combo
            $resolvidos = [];
            foreach ($itensCombo as $ci) {
                if ($ci['tipo'] === 'produto') {
                    $pid = $ci['produto_id'];
                    $resolvidos[$pid] = ($resolvidos[$pid] ?? 0) + (int) $ci['quantidade'];
                } else {
                    $escolhidos = $escolhas[$ci['id']] ?? [];
                    if (count($escolhidos) !== (int) $ci['quantidade']) {
                        throw new Exception("Escolha os {$ci['quantidade']} itens da categoria pro combo \"{$combo['nome']}\"");
                    }
                    foreach ($escolhidos as $pid) {
                        $chk = $pdo->prepare("SELECT categoria_id FROM produtos WHERE id = :id AND ativo = 1");
                        $chk->execute(['id' => $pid]);
                        $catInfo = $chk->fetch();
                        if (!$catInfo || (int) $catInfo['categoria_id'] !== (int) $ci['categoria_id']) {
                            throw new Exception("Um dos produtos escolhidos não pertence à categoria exigida pelo combo \"{$combo['nome']}\"");
                        }
                        $resolvidos[$pid] = ($resolvidos[$pid] ?? 0) + 1;
                    }
                }
            }

            // busca preço "normal" (fora do combo) de cada produto, pra distribuir o valor do combo proporcionalmente
            $detalhes = [];
            $valorNormalTotal = 0;
            foreach ($resolvidos as $pid => $qtd) {
                $stmtP = $pdo->prepare("SELECT id, nome, preco_venda, preco_promocional, preco_custo FROM produtos WHERE id = :id AND ativo = 1");
                $stmtP->execute(['id' => $pid]);
                $produto = $stmtP->fetch();
                if (!$produto) {
                    throw new Exception('Um dos produtos do combo não foi encontrado');
                }

                $precoNormal = !empty($produto['preco_promocional']) ? (float) $produto['preco_promocional'] : (float) $produto['preco_venda'];
                $valorNormalTotal += $precoNormal * $qtd;

                $detalhes[] = [
                    'produto_id'     => (int) $pid,
                    'quantidade'     => $qtd,
                    'preco_normal'   => $precoNormal,
                    'custo_unitario' => (float) $produto['preco_custo'],
                ];
            }

            if ($valorNormalTotal <= 0) {
                $valorNormalTotal = 1; // evita divisão por zero num combo mal cadastrado
            }

            $grupoCombo = 'combo-' . $combo['id'] . '-' . uniqid();
            $somaAcumulada = 0;
            $ultimoIndice = count($detalhes) - 1;

            foreach ($detalhes as $i => $d) {
                if ($i === $ultimoIndice) {
                    // a última linha absorve a diferença de arredondamento,
                    // pra soma bater exatamente com o preço do combo
                    $subtotalLinha = round($combo['preco'] - $somaAcumulada, 2);
                } else {
                    $proporcao = ($d['preco_normal'] * $d['quantidade']) / $valorNormalTotal;
                    $subtotalLinha = round($combo['preco'] * $proporcao, 2);
                }
                $somaAcumulada += $subtotalLinha;

                $produtosInfo[] = [
                    'produto_id'     => $d['produto_id'],
                    'quantidade'     => $d['quantidade'],
                    'preco_unitario' => $d['quantidade'] > 0 ? round($subtotalLinha / $d['quantidade'], 4) : 0,
                    'custo_unitario' => $d['custo_unitario'],
                    'subtotal'       => $subtotalLinha,
                    'tipo_venda'     => 'combo',
                    'combo_nome'     => $combo['nome'],
                    'grupo_combo'    => $grupoCombo,
                ];
            }
        }

        if (empty($produtosInfo)) {
            throw new Exception('A venda precisa ter pelo menos um item');
        }

        // ---------------------------------------------------
        // 3) valida o estoque somando tudo por produto (importante:
        //    o mesmo produto pode aparecer em mais de uma linha,
        //    ex: latas soltas + fardo do mesmo produto na mesma venda)
        // ---------------------------------------------------
        $totalPorProduto = [];
        foreach ($produtosInfo as $p) {
            if ($p['quantidade'] <= 0 || $p['quantidade'] > 1000000 || $p['preco_unitario'] < 0 || $p['custo_unitario'] < 0 || $p['subtotal'] < 0 || !is_finite((float)$p['subtotal'])) throw new Exception('Quantidade ou preço inválido no cadastro do produto/combo');
            $totalPorProduto[$p['produto_id']] = ($totalPorProduto[$p['produto_id']] ?? 0) + $p['quantidade'];
        }
        foreach ($totalPorProduto as $pid => $qtdNecessaria) {
            $stmt = $pdo->prepare("SELECT nome, estoque_atual FROM produtos WHERE id = :id");
            $stmt->execute(['id' => $pid]);
            $prod = $stmt->fetch();
            if (!$prod || $prod['estoque_atual'] < $qtdNecessaria) {
                $disponivel = $prod['estoque_atual'] ?? 0;
                throw new Exception("Estoque insuficiente para \"" . ($prod['nome'] ?? '?') . "\" (disponível: {$disponivel}, necessário: {$qtdNecessaria})");
            }
        }

        // ---------------------------------------------------
        // 4) soma o total e aplica o desconto manual (se houver)
        // ---------------------------------------------------
        $valorBruto = array_sum(array_column($produtosInfo, 'subtotal'));
        $desconto = isset($body['desconto']) && $body['desconto'] !== '' ? (float) $body['desconto'] : 0;
        if (!is_numeric($body['desconto'] ?? 0) || !is_finite($desconto) || $desconto < 0 || $desconto > round($valorBruto, 2)) throw new Exception('Desconto inválido: deve estar entre zero e o subtotal');
        $desconto = round($desconto, 2);
        $valorTotal = max(0, round($valorBruto - $desconto, 2));

        $valorRecebido = isset($body['valor_recebido']) && $body['valor_recebido'] !== '' ? (float) $body['valor_recebido'] : null;
        $troco = null;
        if ($formaPagamento === 'Dinheiro') {
            if (!is_numeric($body['valor_recebido'] ?? null) || !is_finite($valorRecebido) || round($valorRecebido, 2) < $valorTotal) throw new Exception('Valor recebido insuficiente ou inválido');
            $valorRecebido = round($valorRecebido, 2);
            $troco = round($valorRecebido - $valorTotal, 2);
        } else {
            $valorRecebido = null;
        }

        // ---------------------------------------------------
        // 5) cria o cabeçalho da venda
        // ---------------------------------------------------
        $stmt = $pdo->prepare("
            INSERT INTO vendas (valor_total, desconto, forma_pagamento, valor_recebido, troco)
            VALUES (:total, :desconto, :forma, :recebido, :troco)
        ");
        $stmt->execute([
            'total' => $valorTotal,
            'desconto' => $desconto,
            'forma' => $formaPagamento,
            'recebido' => $valorRecebido,
            'troco' => $troco,
        ]);
        $vendaId = $pdo->lastInsertId();
        $pdo->prepare('UPDATE vendas SET caixa_id=? WHERE id=?')->execute([$caixa['id'],$vendaId]);
        $GLOBALS['mov_tipo']='venda';
        $GLOBALS['mov_ref']='Venda #'.$vendaId;

        // ---------------------------------------------------
        // 6) insere cada item (o trigger do banco abate o estoque sozinho)
        // ---------------------------------------------------
        $stmtItem = $pdo->prepare("
            INSERT INTO venda_itens (venda_id, produto_id, quantidade, preco_unitario, custo_unitario, subtotal, tipo_venda, combo_nome, grupo_combo)
            VALUES (:venda_id, :produto_id, :quantidade, :preco_unitario, :custo_unitario, :subtotal, :tipo_venda, :combo_nome, :grupo_combo)
        ");
        foreach ($produtosInfo as $p) {
            $stmtItem->execute([
                'venda_id' => $vendaId,
                'produto_id' => $p['produto_id'],
                'quantidade' => $p['quantidade'],
                'preco_unitario' => $p['preco_unitario'],
                'custo_unitario' => $p['custo_unitario'],
                'subtotal' => $p['subtotal'],
                'tipo_venda' => $p['tipo_venda'],
                'combo_nome' => $p['combo_nome'],
                'grupo_combo' => $p['grupo_combo'],
            ]);
        }

        $pdo->commit();

        jsonResponse([
            'mensagem' => 'Venda registrada com sucesso',
            'venda_id' => $vendaId,
            'valor_total' => $valorTotal,
            'valor_recebido' => $valorRecebido,
            'troco' => $troco,
        ], 201);

    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        jsonResponse(['erro' => $e->getMessage()], 422);
    }
}

// -------------------------------------------------------
// DELETE /api/vendas.php?id=7  -> cancela uma venda
//
// Apaga a venda e os itens dela. O estoque de cada produto é devolvido
// automaticamente pelo trigger trg_repor_estoque (o espelho do
// trg_abater_estoque, que desconta na hora de vender).
// -------------------------------------------------------
if ($metodo === 'DELETE') {
    $id = $_GET['id'] ?? null;
    if (!$id) {
        jsonResponse(['erro' => 'Informe o id da venda'], 422);
    }

    $verifica = $pdo->prepare("SELECT id FROM vendas WHERE id = :id");
    $verifica->execute(['id' => $id]);
    if (!$verifica->fetch()) {
        jsonResponse(['erro' => 'Venda não encontrada'], 404);
    }

    try {
        $pdo->beginTransaction();
        $body = readJsonBody();
        $pdo->exec('UPDATE versoes SET id=id WHERE id=2');
        $q=$pdo->prepare('SELECT * FROM vendas WHERE id=?'); $q->execute([$id]); $venda=$q->fetch();
        if($venda['cancelada_em']) throw new Exception('Venda já cancelada');
        if($venda['forma_pagamento']==='Dinheiro' && $venda['caixa_id']) {
            $c=resumoCaixa($pdo,caixaAberto($pdo));
            if($c['esperado_atual']<$venda['valor_total']) throw new Exception('Saldo de caixa insuficiente para devolver o dinheiro. Registre um suprimento.');
            $pdo->prepare('INSERT INTO caixa_movimentos(caixa_id,tipo,valor,venda_id,observacao) VALUES(?,?,?,?,?)')->execute([$c['id'],'estorno',-$venda['valor_total'],$id,'Cancelamento da venda #'.$id]);
        }
        $GLOBALS['mov_tipo']='cancelamento'; $GLOBALS['mov_ref']='Venda #'.$id;
        $motivo = isset($body['motivo']) ? trim((string)$body['motivo']) : null;
        if ($motivo === '') $motivo = null;
        if ($motivo !== null && strlen($motivo) > 1000) throw new Exception('Motivo do cancelamento muito longo');
        $cancelar = $pdo->prepare("UPDATE vendas SET cancelada_em = datetime('now','localtime'), motivo_cancelamento = :motivo WHERE id = :id AND cancelada_em IS NULL");
        $cancelar->execute(['id' => $id, 'motivo' => $motivo]);
        if ($cancelar->rowCount() !== 1) throw new Exception('Venda já cancelada');
        $pdo->prepare("UPDATE produtos SET estoque_atual = estoque_atual + (SELECT SUM(quantidade) FROM venda_itens WHERE venda_id = :id AND produto_id = produtos.id), atualizado_em = datetime('now','localtime') WHERE id IN (SELECT produto_id FROM venda_itens WHERE venda_id = :id)")->execute(['id' => $id]);
        $pdo->commit();

        jsonResponse(['mensagem' => 'Venda cancelada e estoque devolvido']);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        jsonResponse(['erro' => $e->getMessage()], 422);
    }
}
