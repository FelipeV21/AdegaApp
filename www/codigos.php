<?php
function migrarCodigos(PDO $db): void {
    if($db->query('SELECT 1 FROM versoes WHERE id=3')->fetchColumn()) return;
    $db->beginTransaction();
    try {
        $db->exec(<<<'SQL'
CREATE TABLE produto_codigos (
 codigo TEXT PRIMARY KEY NOT NULL,
 produto_id INTEGER NOT NULL REFERENCES produtos(id),
 tipo TEXT NOT NULL CHECK(tipo IN ('unidade','fardo')),
 criado_em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TRIGGER codigo_extra_insert BEFORE INSERT ON produto_codigos WHEN
 EXISTS(SELECT 1 FROM produtos WHERE codigo_barras=NEW.codigo OR codigo_fardo=NEW.codigo)
 BEGIN SELECT RAISE(ABORT,'Código já cadastrado'); END;
CREATE TRIGGER codigo_principal_insert BEFORE INSERT ON produtos WHEN
 EXISTS(SELECT 1 FROM produto_codigos WHERE codigo=NEW.codigo_barras OR codigo=NEW.codigo_fardo)
 BEGIN SELECT RAISE(ABORT,'Código já cadastrado como código adicional'); END;
CREATE TRIGGER codigo_principal_update BEFORE UPDATE OF codigo_barras,codigo_fardo ON produtos WHEN
 EXISTS(SELECT 1 FROM produto_codigos WHERE codigo=NEW.codigo_barras OR codigo=NEW.codigo_fardo)
 BEGIN SELECT RAISE(ABORT,'Código já cadastrado como código adicional'); END;
INSERT INTO versoes(id) VALUES(3);
SQL);
        $db->commit();
    } catch(Throwable $e) { $db->rollBack();throw $e; }
}
