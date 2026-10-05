<?php
require_once __DIR__ . '/../db.php';

// garante que o banco existe e está com o schema em dia
getDB();

$dbFile = __DIR__ . '/../data/adega.sqlite';

if (!file_exists($dbFile)) {
    http_response_code(404);
    echo 'Banco de dados não encontrado.';
    exit;
}

$nomeArquivo = 'adega-backup-' . date('Y-m-d_His') . '.sqlite';

header('Content-Type: application/octet-stream');
header('Content-Disposition: attachment; filename="' . $nomeArquivo . '"');
header('Content-Length: ' . filesize($dbFile));
header('Cache-Control: no-cache, must-revalidate');
readfile($dbFile);
exit;
