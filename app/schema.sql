-- ============================================
-- BANCO DE DADOS - CONTROLE DE ADEGA (SQLite)
-- ============================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------
-- CATEGORIAS (bebidas, doces, ices, tabacaria...)
-- ---------------------------------------------
CREATE TABLE categorias (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL UNIQUE
);

INSERT INTO categorias (nome) VALUES
('Bebidas'), ('Guaraná/Refrigerante'), ('Doces'), ('Ices'), ('Litros'), ('Tabacaria');

-- ---------------------------------------------
-- PRODUTOS
-- ---------------------------------------------
CREATE TABLE produtos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    marca TEXT,
    categoria_id INTEGER NOT NULL,
    preco_custo REAL NOT NULL DEFAULT 0,
    preco_venda REAL NOT NULL DEFAULT 0,
    preco_promocional REAL,
    unidades_por_fardo INTEGER,
    preco_fardo REAL,
    estoque_atual INTEGER NOT NULL DEFAULT 0,
    estoque_minimo INTEGER NOT NULL DEFAULT 5,
    validade DATE,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT DEFAULT (datetime('now','localtime')),
    atualizado_em TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (categoria_id) REFERENCES categorias(id)
);

-- ---------------------------------------------
-- HISTÓRICO DE PREÇOS (registra toda mudança de preço)
-- ---------------------------------------------
CREATE TABLE historico_precos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    produto_id INTEGER NOT NULL,
    preco_antigo REAL NOT NULL,
    preco_novo REAL NOT NULL,
    alterado_em TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (produto_id) REFERENCES produtos(id)
);

-- ---------------------------------------------
-- VENDAS (cabeçalho de cada venda)
-- ---------------------------------------------
CREATE TABLE vendas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    data_hora TEXT DEFAULT (datetime('now','localtime')),
    valor_total REAL NOT NULL DEFAULT 0,
    desconto REAL NOT NULL DEFAULT 0,
    forma_pagamento TEXT DEFAULT 'Dinheiro',
    valor_recebido REAL,
    troco REAL
);

-- ---------------------------------------------
-- ITENS DA VENDA (cada produto pego pelo cliente)
-- ---------------------------------------------
CREATE TABLE venda_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venda_id INTEGER NOT NULL,
    produto_id INTEGER NOT NULL,
    quantidade INTEGER NOT NULL,
    preco_unitario REAL NOT NULL,
    custo_unitario REAL NOT NULL DEFAULT 0,
    subtotal REAL NOT NULL,
    tipo_venda TEXT NOT NULL DEFAULT 'unidade',
    combo_nome TEXT,
    grupo_combo TEXT,
    FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE CASCADE,
    FOREIGN KEY (produto_id) REFERENCES produtos(id)
);

-- ---------------------------------------------
-- COMBOS (preço fechado com itens fixos e/ou "escolha da categoria")
-- ---------------------------------------------
CREATE TABLE combos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    preco REAL NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT DEFAULT (datetime('now','localtime'))
);

-- Cada linha é um "slot" do combo: ou um produto fixo (ex: 1x Red Label),
-- ou uma categoria com quantidade livre (ex: 4x qualquer sabor de Ices,
-- escolhido na hora da venda).
CREATE TABLE combo_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    combo_id INTEGER NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('produto', 'categoria')),
    produto_id INTEGER,
    categoria_id INTEGER,
    quantidade INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (combo_id) REFERENCES combos(id) ON DELETE CASCADE,
    FOREIGN KEY (produto_id) REFERENCES produtos(id),
    FOREIGN KEY (categoria_id) REFERENCES categorias(id)
);

-- ============================================
-- TRIGGERS (automação principal do sistema)
-- ============================================

CREATE TRIGGER trg_abater_estoque
AFTER INSERT ON venda_itens
BEGIN
    UPDATE produtos
    SET estoque_atual = estoque_atual - NEW.quantidade,
        atualizado_em = datetime('now','localtime')
    WHERE id = NEW.produto_id;
END;

CREATE TRIGGER trg_repor_estoque
AFTER DELETE ON venda_itens
BEGIN
    UPDATE produtos
    SET estoque_atual = estoque_atual + OLD.quantidade,
        atualizado_em = datetime('now','localtime')
    WHERE id = OLD.produto_id;
END;

CREATE TRIGGER trg_historico_preco
AFTER UPDATE OF preco_venda ON produtos
WHEN OLD.preco_venda <> NEW.preco_venda
BEGIN
    INSERT INTO historico_precos (produto_id, preco_antigo, preco_novo)
    VALUES (OLD.id, OLD.preco_venda, NEW.preco_venda);
END;

-- ============================================
-- PRODUTOS DE EXEMPLO (edite/apague à vontade)
-- ============================================
INSERT INTO produtos (nome, marca, categoria_id, preco_custo, preco_venda, estoque_atual, estoque_minimo) VALUES
('Cerveja Lata 350ml', 'Skol', 1, 2.50, 4.50, 48, 12),
('Guaraná 2L', 'Antarctica', 2, 5.00, 8.00, 20, 6),
('Bala de Goma', 'Fini', 3, 0.30, 1.00, 100, 20),
('Picolé Ice', 'Kibon', 4, 1.50, 3.00, 30, 10),
('Vodka 1L', 'Smirnoff', 5, 20.00, 35.00, 10, 3),
('Cigarro Maço', 'Marlboro', 6, 6.50, 9.00, 25, 5);
