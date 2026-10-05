<?php
function migrarOperacao(PDO $db): void {
    $db->exec('CREATE TABLE IF NOT EXISTS versoes (id INTEGER PRIMARY KEY)');
    if ($db->query('SELECT 1 FROM versoes WHERE id=2')->fetchColumn()) return;
    $db->beginTransaction();
    try {
        adicionarColunaSeNaoExistir($db, 'produtos', 'codigo_barras', 'TEXT');
        adicionarColunaSeNaoExistir($db, 'produtos', 'codigo_fardo', 'TEXT');
        adicionarColunaSeNaoExistir($db, 'vendas', 'caixa_id', 'INTEGER');
        $db->exec(<<<'SQL'
CREATE TABLE caixas (
 id INTEGER PRIMARY KEY, aberto_em TEXT DEFAULT (datetime('now','localtime')), fechado_em TEXT,
 inicial REAL NOT NULL, esperado REAL, contado REAL, diferenca REAL
);
CREATE UNIQUE INDEX caixa_unico_aberto ON caixas((1)) WHERE fechado_em IS NULL;
CREATE TABLE caixa_movimentos (
 id INTEGER PRIMARY KEY, caixa_id INTEGER NOT NULL REFERENCES caixas(id),
 tipo TEXT NOT NULL, valor REAL NOT NULL, observacao TEXT, venda_id INTEGER,
 data_hora TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE estoque_movimentos (
 id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produtos(id),
 tipo TEXT NOT NULL, quantidade INTEGER NOT NULL, anterior INTEGER NOT NULL, saldo INTEGER NOT NULL,
 referencia TEXT, data_hora TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE compras (
 id INTEGER PRIMARY KEY, fornecedor TEXT NOT NULL, documento TEXT, observacao TEXT,
 data_compra TEXT NOT NULL, total REAL NOT NULL, criado_em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE compra_itens (
 id INTEGER PRIMARY KEY, compra_id INTEGER REFERENCES compras(id), produto_id INTEGER REFERENCES produtos(id),
 quantidade INTEGER NOT NULL, custo REAL NOT NULL
);
INSERT INTO estoque_movimentos(produto_id,tipo,quantidade,anterior,saldo,referencia)
 SELECT id,'saldo inicial',estoque_atual,0,estoque_atual,'Saldo na implantação' FROM produtos;
CREATE TRIGGER estoque_registro AFTER UPDATE OF estoque_atual ON produtos
 WHEN NEW.estoque_atual <> OLD.estoque_atual BEGIN
 INSERT INTO estoque_movimentos(produto_id,tipo,quantidade,anterior,saldo,referencia)
 VALUES(NEW.id,mov_tipo(),NEW.estoque_atual-OLD.estoque_atual,OLD.estoque_atual,NEW.estoque_atual,mov_ref());
END;
CREATE TRIGGER estoque_cadastro AFTER INSERT ON produtos BEGIN
 INSERT INTO estoque_movimentos(produto_id,tipo,quantidade,anterior,saldo)
 VALUES(NEW.id,'cadastro',NEW.estoque_atual,0,NEW.estoque_atual);
END;
CREATE TRIGGER validar_estoque_update BEFORE UPDATE OF estoque_atual ON produtos
 WHEN NEW.estoque_atual < 0 OR NEW.estoque_atual != CAST(NEW.estoque_atual AS INTEGER)
 BEGIN SELECT RAISE(ABORT,'Estoque deve ser inteiro e não negativo'); END;
CREATE TRIGGER validar_estoque_insert BEFORE INSERT ON produtos
 WHEN NEW.estoque_atual < 0 OR NEW.estoque_atual != CAST(NEW.estoque_atual AS INTEGER)
 BEGIN SELECT RAISE(ABORT,'Estoque deve ser inteiro e não negativo'); END;
CREATE TRIGGER codigo_insert BEFORE INSERT ON produtos WHEN
 (NEW.codigo_barras IS NOT NULL AND (NEW.codigo_barras=NEW.codigo_fardo OR EXISTS(SELECT 1 FROM produtos WHERE codigo_barras=NEW.codigo_barras OR codigo_fardo=NEW.codigo_barras))) OR
 (NEW.codigo_fardo IS NOT NULL AND EXISTS(SELECT 1 FROM produtos WHERE codigo_barras=NEW.codigo_fardo OR codigo_fardo=NEW.codigo_fardo))
 BEGIN SELECT RAISE(ABORT,'Código de barras já cadastrado'); END;
CREATE TRIGGER codigo_update BEFORE UPDATE OF codigo_barras,codigo_fardo ON produtos WHEN
 (NEW.codigo_barras IS NOT NULL AND (NEW.codigo_barras=NEW.codigo_fardo OR EXISTS(SELECT 1 FROM produtos WHERE id<>NEW.id AND (codigo_barras=NEW.codigo_barras OR codigo_fardo=NEW.codigo_barras)))) OR
 (NEW.codigo_fardo IS NOT NULL AND EXISTS(SELECT 1 FROM produtos WHERE id<>NEW.id AND (codigo_barras=NEW.codigo_fardo OR codigo_fardo=NEW.codigo_fardo)))
 BEGIN SELECT RAISE(ABORT,'Código de barras já cadastrado'); END;
INSERT INTO versoes(id) VALUES(2);
SQL);
        $db->commit();
    } catch(Throwable $e) { $db->rollBack(); throw $e; }
}
function caixaAberto(PDO $db): array {
    $c=$db->query('SELECT * FROM caixas WHERE fechado_em IS NULL')->fetch();
    if (!$c) throw new Exception('Abra o caixa antes de registrar esta operação');
    return $c;
}
function resumoCaixa(PDO $db, array $c): array {
    $q=$db->prepare("SELECT forma_pagamento,SUM(valor_total) AS total,COUNT(*) AS quantidade FROM vendas WHERE caixa_id=? GROUP BY forma_pagamento");
    $q->execute([$c['id']]); $c['vendas']=$q->fetchAll();
    $q=$db->prepare('SELECT * FROM caixa_movimentos WHERE caixa_id=? ORDER BY id DESC');
    $q->execute([$c['id']]); $c['movimentos']=$q->fetchAll();
    $dinheiro=0; foreach($c['vendas'] as $v) if($v['forma_pagamento']==='Dinheiro') $dinheiro+=(float)$v['total'];
    $c['esperado_atual']=round($c['inicial']+$dinheiro+array_sum(array_column($c['movimentos'],'valor')),2);
    return $c;
}
function valorPositivo($v, bool $zero=true): float {
    if(!is_numeric($v) || !is_finite((float)$v) || $v<0 || (!$zero && $v<=0) || $v>100000000) throw new Exception('Informe um valor válido');
    return round((float)$v,2);
}
function quantidadeValida($v): int {
    if(filter_var($v,FILTER_VALIDATE_INT)===false || $v<=0 || $v>1000000) throw new Exception('Quantidade deve ser um inteiro positivo');
    return (int)$v;
}
