<?php
require_once __DIR__.'/../db.php';
$db=getDB();
try {
    if($_SERVER['REQUEST_METHOD']==='GET') {
        $tipo=$_GET['tipo']??'caixa';
        if($tipo==='caixa') {
            $c=$db->query('SELECT * FROM caixas WHERE fechado_em IS NULL')->fetch();
            jsonResponse(['atual'=>$c?resumoCaixa($db,$c):null,'historico'=>$db->query('SELECT * FROM caixas ORDER BY id DESC LIMIT 50')->fetchAll()]);
        }
        if($tipo==='estoque') {
            $sql='SELECT m.*,p.nome FROM estoque_movimentos m JOIN produtos p ON p.id=m.produto_id';
            $params=[]; $filtros=[];
            if(!empty($_GET['produto_id'])) { $filtros[]='m.produto_id=?'; $params[]=$_GET['produto_id']; }
            if(!empty($_GET['categoria_id'])) { $filtros[]='p.categoria_id=?'; $params[]=$_GET['categoria_id']; }
            if($filtros) $sql.=' WHERE '.implode(' AND ',$filtros);
            $q=$db->prepare($sql.' ORDER BY m.id DESC LIMIT 300'); $q->execute($params); jsonResponse($q->fetchAll());
        }
        if($tipo==='compras') {
            $lista=$db->query('SELECT * FROM compras ORDER BY id DESC LIMIT 100')->fetchAll();
            foreach($lista as &$c) { $q=$db->prepare('SELECT i.*,p.nome FROM compra_itens i JOIN produtos p ON p.id=i.produto_id WHERE compra_id=?'); $q->execute([$c['id']]); $c['itens']=$q->fetchAll(); }
            jsonResponse($lista);
        }
        if($tipo==='codigo') {
            $codigo=trim((string)($_GET['codigo']??''));
            $q=$db->prepare('SELECT * FROM produtos WHERE ativo=1 AND (codigo_barras=? OR codigo_fardo=?)'); $q->execute([$codigo,$codigo]); $p=$q->fetch();
            if($p) $p['tipo_leitura']=$p['codigo_fardo']===$codigo?'fardo':'unidade';
            else { $q=$db->prepare('SELECT p.*,c.tipo AS tipo_leitura FROM produto_codigos c JOIN produtos p ON p.id=c.produto_id WHERE c.codigo=? AND p.ativo=1');$q->execute([$codigo]);$p=$q->fetch(); }
            if(!$p) jsonResponse(['erro'=>'Código não cadastrado'],404);
            jsonResponse($p);
        }
        throw new Exception('Consulta inválida');
    }
    if($_SERVER['REQUEST_METHOD']!=='POST') jsonResponse(['erro'=>'Método inválido'],405);
    $b=readJsonBody(); $acao=$b['acao']??''; $db->beginTransaction();
    // Obtém o bloqueio de escrita antes de ler saldos, serializando operações.
    $db->exec('UPDATE versoes SET id=id WHERE id=2');
    if($acao==='abrir') {
        if($db->query('SELECT id FROM caixas WHERE fechado_em IS NULL')->fetchColumn()) throw new Exception('Já existe um caixa aberto');
        $db->prepare('INSERT INTO caixas(inicial) VALUES(?)')->execute([valorPositivo($b['valor']??null)]);
    } elseif($acao==='fechar') {
        $c=resumoCaixa($db,caixaAberto($db)); $contado=valorPositivo($b['valor']??null);
        $db->prepare("UPDATE caixas SET fechado_em=datetime('now','localtime'),esperado=?,contado=?,diferenca=? WHERE id=?")->execute([$c['esperado_atual'],$contado,round($contado-$c['esperado_atual'],2),$c['id']]);
    } elseif(in_array($acao,['sangria','suprimento'],true)) {
        $c=resumoCaixa($db,caixaAberto($db)); $v=valorPositivo($b['valor']??null,false);
        if($acao==='sangria' && $v>$c['esperado_atual']) throw new Exception('Retirada maior que o saldo disponível');
        $db->prepare('INSERT INTO caixa_movimentos(caixa_id,tipo,valor,observacao) VALUES(?,?,?,?)')->execute([$c['id'],$acao,$acao==='sangria'?-$v:$v,trim($b['observacao']??'')]);
    } elseif($acao==='estoque') {
        $tipo=$b['tipo']??'';
        if(!in_array($tipo,['entrada','perda','consumo','vencimento','ajuste'],true)) throw new Exception('Tipo de movimento inválido');
        $q=$db->prepare('SELECT * FROM produtos WHERE id=? AND ativo=1'); $q->execute([$b['produto_id']??0]); $p=$q->fetch();
        if(!$p) throw new Exception('Produto não encontrado');
        $n=$tipo==='ajuste'?valorPositivo($b['quantidade']??null):quantidadeValida($b['quantidade']??null);
        if($n!=(int)$n) throw new Exception('Estoque deve ser inteiro');
        $saldo=$tipo==='ajuste'?$n:($p['estoque_atual']+($tipo==='entrada'?$n:-$n));
        if($saldo<0) throw new Exception('Estoque insuficiente');
        $GLOBALS['mov_tipo']=$tipo; $GLOBALS['mov_ref']=trim($b['observacao']??'');
        $db->prepare("UPDATE produtos SET estoque_atual=?,atualizado_em=datetime('now','localtime') WHERE id=?")->execute([$saldo,$p['id']]);
    } elseif($acao==='compra') {
        $fornecedor=trim($b['fornecedor']??''); $itens=$b['itens']??[]; $data=$b['data_compra']??'';
        if(!$fornecedor || !is_array($itens) || !$itens) throw new Exception('Informe fornecedor e itens');
        $dt=DateTime::createFromFormat('!Y-m-d',$data); if(!$dt || $dt->format('Y-m-d')!==$data) throw new Exception('Data inválida');
        $total=0; $vistos=[];
        foreach($itens as &$i) {
            if(isset($vistos[$i['produto_id']])) throw new Exception('Agrupe as quantidades do mesmo produto numa linha');
            $vistos[$i['produto_id']]=true; $i['quantidade']=quantidadeValida($i['quantidade']??null); $i['custo']=valorPositivo($i['custo']??null);
            $q=$db->prepare('SELECT id FROM produtos WHERE id=? AND ativo=1'); $q->execute([$i['produto_id']]); if(!$q->fetchColumn()) throw new Exception('Produto não encontrado');
            $total+=round($i['quantidade']*$i['custo'],2);
        } unset($i);
        $db->prepare('INSERT INTO compras(fornecedor,documento,observacao,data_compra,total) VALUES(?,?,?,?,?)')->execute([$fornecedor,trim($b['documento']??''),trim($b['observacao']??''),$data,$total]);
        $id=$db->lastInsertId(); $GLOBALS['mov_tipo']='compra'; $GLOBALS['mov_ref']='Compra #'.$id;
        foreach($itens as $i) {
            $db->prepare('INSERT INTO compra_itens(compra_id,produto_id,quantidade,custo) VALUES(?,?,?,?)')->execute([$id,$i['produto_id'],$i['quantidade'],$i['custo']]);
            $db->prepare("UPDATE produtos SET estoque_atual=estoque_atual+?,preco_custo=?,atualizado_em=datetime('now','localtime') WHERE id=?")->execute([$i['quantidade'],$i['custo'],$i['produto_id']]);
        }
    } else throw new Exception('Operação inválida');
    $db->commit(); jsonResponse(['mensagem'=>'Operação registrada']);
} catch(Throwable $e) { if($db->inTransaction()) $db->rollBack(); jsonResponse(['erro'=>$e->getMessage()],422); }
