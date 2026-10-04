<?php
require_once __DIR__.'/../db.php';
$db=getDB();
try {
    if($_SERVER['REQUEST_METHOD']==='GET') {
        $q=$db->prepare("SELECT codigo_barras AS codigo,'unidade' AS tipo,0 AS adicional FROM produtos WHERE id=? AND codigo_barras IS NOT NULL UNION ALL SELECT codigo_fardo,'fardo',0 FROM produtos WHERE id=? AND codigo_fardo IS NOT NULL UNION ALL SELECT codigo,tipo,1 FROM produto_codigos WHERE produto_id=?");
        $id=$_GET['produto_id']??0;$q->execute([$id,$id,$id]);jsonResponse($q->fetchAll());
    }
    if($_SERVER['REQUEST_METHOD']!=='POST') jsonResponse(['erro'=>'Método inválido'],405);
    $b=readJsonBody();$codigo=trim((string)($b['codigo']??''));$tipo=$b['tipo']??'unidade';$id=$b['produto_id']??0;
    if(!preg_match('/^[\x21-\x7E]{1,80}$/D',$codigo))throw new Exception('Informe um código válido, sem espaços');
    $db->beginTransaction();$db->exec('UPDATE versoes SET id=id WHERE id=3');
    if(($b['acao']??'vincular')==='remover') {
        $db->prepare('DELETE FROM produto_codigos WHERE codigo=? AND produto_id=?')->execute([$codigo,$id]);
    } else {
        if(!in_array($tipo,['unidade','fardo'],true))throw new Exception('Tipo inválido');
        $q=$db->prepare('SELECT * FROM produtos WHERE id=? AND ativo=1');$q->execute([$id]);$p=$q->fetch();
        if(!$p)throw new Exception('Escolha um produto ativo');
        if($tipo==='fardo' && ($p['unidades_por_fardo']<=0 || $p['preco_fardo']<=0))throw new Exception('Configure primeiro a quantidade e o preço do fardo no cadastro');
        $q=$db->prepare('SELECT codigo FROM produto_codigos WHERE codigo=? UNION ALL SELECT codigo_barras FROM produtos WHERE codigo_barras=? OR codigo_fardo=?');$q->execute([$codigo,$codigo,$codigo]);
        if($q->fetch())throw new Exception('Código já cadastrado. Confira a associação existente');
        $db->prepare('INSERT INTO produto_codigos(codigo,produto_id,tipo) VALUES(?,?,?)')->execute([$codigo,$id,$tipo]);
    }
    $db->commit();jsonResponse(['mensagem'=>'Código atualizado']);
}catch(Throwable $e){if($db->inTransaction())$db->rollBack();jsonResponse(['erro'=>$e->getMessage()],422);}
