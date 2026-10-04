// ============================================================
// ESTOQUE ADEGA — front-end
// Tudo aqui fala com api/*.php via fetch. Sem frameworks.
// ============================================================

const API = {
  produtos:   'api/produtos.php',
  categorias: 'api/categorias.php',
  vendas:     'api/vendas.php',
  relatorios: 'api/relatorios.php',
  backup:     'api/backup.php',
  combos:     'api/combos.php',
};

let CATEGORIAS = [];
let PRODUTOS = [];
let COMBOS = [];
let CARRINHO = []; // [{ tipo: 'unidade'|'fardo'|'combo', produto_id, nome, preco, quantidade, ... }]

// ------------------------------------------------------------
// Helpers gerais
// ------------------------------------------------------------
function formatarMoeda(valor) {
  return 'R$ ' + Number(valor || 0).toFixed(2).replace('.', ',');
}

function textoSeguro(valor) {
  const el = document.createElement('span');
  el.textContent = String(valor ?? '');
  return el.innerHTML;
}

function montarTagValidade(validade) {
  if (!validade) return '<span style="color:var(--texto-fraco)">—</span>';

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const dataValidade = new Date(validade + 'T00:00:00');
  const diffDias = Math.round((dataValidade - hoje) / 86400000);
  const dataFormatada = dataValidade.toLocaleDateString('pt-BR');

  let classe = 'ok';
  if (diffDias < 0) classe = 'vencido';
  else if (diffDias <= 14) classe = 'perto';

  return `<span class="tag-validade ${classe}">${dataFormatada}</span>`;
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function mostrarToast(mensagem, tipo = 'ok') {
  const toast = document.getElementById('toast');
  toast.textContent = mensagem;
  toast.className = 'toast' + (tipo === 'erro' ? ' erro' : '');
  toast.hidden = false;
  clearTimeout(mostrarToast._timer);
  mostrarToast._timer = setTimeout(() => { toast.hidden = true; }, 3200);
}

async function chamarApi(url, opcoes = {}) {
  const resp = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opcoes,
  });
  const dados = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(dados.erro || 'Erro na requisição');
  }
  return dados;
}

// ------------------------------------------------------------
// Navegação entre seções
// ------------------------------------------------------------
document.querySelectorAll('.nav__item').forEach(botao => {
  botao.addEventListener('click', () => {
    // "Backup" não é uma tela, é uma ação: baixa o arquivo na hora
    if (botao.dataset.acao === 'backup') {
      mostrarToast('Baixando backup do banco de dados...');
      window.location.href = API.backup;
      return;
    }

    document.querySelectorAll('.nav__item[data-secao]').forEach(b => b.classList.remove('is-ativo'));
    document.querySelectorAll('.secao').forEach(s => s.classList.remove('is-visivel'));

    botao.classList.add('is-ativo');
    document.getElementById('secao-' + botao.dataset.secao).classList.add('is-visivel');

    if (botao.dataset.secao === 'produtos') {
      carregarTabelaProdutos();
      carregarListaCategorias();
    }
    if (botao.dataset.secao === 'combos') carregarListaCombosAdmin();
    if (botao.dataset.secao === 'historico') carregarHistorico();
    if (botao.dataset.secao === 'fechamento') carregarFechamento();
    if (botao.dataset.secao === 'mais-vendidos') carregarMaisVendidos();
  });
});

// ============================================================
// CATEGORIAS
// ============================================================
async function carregarCategorias() {
  CATEGORIAS = await chamarApi(API.categorias);

  const selects = [
    document.getElementById('produto-categoria'),
    document.getElementById('filtro-categoria'),
    document.getElementById('filtro-categoria-pdv'),
  ];

  selects.forEach(select => {
    const valorAtual = select.value;
    const manterPrimeira = select.id !== 'produto-categoria';
    select.innerHTML = manterPrimeira ? '<option value="">Todas as categorias</option>' : '';
    CATEGORIAS.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat.id;
      opt.textContent = cat.nome;
      select.appendChild(opt);
    });
    if (valorAtual) select.value = valorAtual;
  });
}

async function carregarListaCategorias() {
  await carregarCategorias();
  const lista = document.getElementById('lista-categorias');

  lista.innerHTML = CATEGORIAS.map(c => `
    <li>
      <span>${c.nome}</span>
      <button class="acao-link remover" data-excluir-categoria="${c.id}" title="Excluir categoria">Excluir</button>
    </li>
  `).join('') || '<li>Nenhuma categoria ainda.</li>';

  lista.querySelectorAll('[data-excluir-categoria]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const categoria = CATEGORIAS.find(c => c.id == btn.dataset.excluirCategoria);
      const ok = await confirmarAcao('Excluir categoria', `Excluir a categoria "${categoria.nome}"?`);
      if (!ok) return;
      try {
        await chamarApi(`${API.categorias}?id=${categoria.id}&_method=DELETE`, { method: 'POST' });
        mostrarToast('Categoria excluída');
        await carregarListaCategorias();
      } catch (err) {
        // erro comum: categoria ainda tem produtos vinculados
        mostrarToast(err.message, 'erro');
      }
    });
  });
}

document.getElementById('form-categoria').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nomeInput = document.getElementById('categoria-nome');
  try {
    await chamarApi(API.categorias, {
      method: 'POST',
      body: JSON.stringify({ nome: nomeInput.value.trim() }),
    });
    mostrarToast('Categoria adicionada');
    nomeInput.value = '';
    await carregarListaCategorias(); // já atualiza o <select> do formulário de produto também
  } catch (err) {
    mostrarToast(err.message, 'erro');
  }
});

// painel de categorias fica dentro da aba Produtos, escondido até o usuário pedir
document.getElementById('btn-alternar-categorias').addEventListener('click', () => {
  const painel = document.getElementById('painel-categorias');
  painel.hidden = !painel.hidden;
});

// ============================================================
// PRODUTOS — cadastro / edição
// ============================================================
const formProduto = document.getElementById('form-produto');
const btnCancelarEdicao = document.getElementById('btn-cancelar-edicao');
const btnSalvarProduto = document.getElementById('btn-salvar-produto');

formProduto.addEventListener('submit', async (e) => {
  e.preventDefault();

  const id = document.getElementById('produto-id').value;
  const corpo = {
    nome: document.getElementById('produto-nome').value.trim(),
    marca: document.getElementById('produto-marca').value.trim(),
    codigo_barras: document.getElementById('produto-codigo').value.trim(),
    codigo_fardo: document.getElementById('produto-codigo-fardo').value.trim(),
    categoria_id: Number(document.getElementById('produto-categoria').value),
    preco_custo: Number(document.getElementById('produto-custo').value),
    preco_venda: Number(document.getElementById('produto-venda').value),
    preco_promocional: document.getElementById('produto-promocional').value || null,
    unidades_por_fardo: document.getElementById('produto-unidades-fardo').value || null,
    preco_fardo: document.getElementById('produto-preco-fardo').value || null,
    estoque_atual: Number(document.getElementById('produto-estoque').value),
    estoque_minimo: Number(document.getElementById('produto-estoque-minimo').value),
    validade: obterDataValidadeSelecionada(),
  };

  try {
    if (id) {
      // POST com _method=PUT (o servidor local exige login pra PUT/DELETE de verdade)
      await chamarApi(`${API.produtos}?id=${id}&_method=PUT`, { method: 'POST', body: JSON.stringify(corpo) });
      mostrarToast('Produto atualizado');
    } else {
      await chamarApi(API.produtos, { method: 'POST', body: JSON.stringify(corpo) });
      mostrarToast('Produto cadastrado');
    }
    resetarFormularioProduto();
    await Promise.all([carregarTabelaProdutos(), carregarProdutosPDV(), atualizarAlertaEstoqueBaixo(), atualizarAlertaValidade()]);
  } catch (err) {
    mostrarToast(err.message, 'erro');
  }
});

function resetarFormularioProduto() {
  formProduto.reset();
  document.getElementById('produto-id').value = '';
  document.getElementById('produto-estoque-minimo').value = 5;
  document.getElementById('calc-fardos').value = '';
  document.getElementById('calc-soltas').value = '';
  document.querySelector('#form-produto-painel .painel-form__titulo').textContent = 'Novo produto';
  btnSalvarProduto.textContent = 'Cadastrar produto';
  btnCancelarEdicao.hidden = true;
  atualizarLucroCalculado();
}

btnCancelarEdicao.addEventListener('click', resetarFormularioProduto);

function preencherFormularioParaEdicao(produto) {
  document.getElementById('produto-id').value = produto.id;
  document.getElementById('produto-nome').value = produto.nome;
  document.getElementById('produto-marca').value = produto.marca || '';
  document.getElementById('produto-codigo').value = produto.codigo_barras || '';
  document.getElementById('produto-codigo-fardo').value = produto.codigo_fardo || '';
  document.getElementById('produto-categoria').value = produto.categoria_id;
  document.getElementById('produto-custo').value = produto.preco_custo;
  document.getElementById('produto-venda').value = produto.preco_venda;
  document.getElementById('produto-promocional').value = produto.preco_promocional || '';
  document.getElementById('produto-unidades-fardo').value = produto.unidades_por_fardo || '';
  document.getElementById('produto-preco-fardo').value = produto.preco_fardo || '';
  document.getElementById('produto-estoque').value = produto.estoque_atual;
  document.getElementById('produto-estoque-minimo').value = produto.estoque_minimo;
  definirDataValidadeSelecionada(produto.validade);

  document.querySelector('#form-produto-painel .painel-form__titulo').textContent = `Editando: ${produto.nome}`;
  btnSalvarProduto.textContent = 'Salvar alterações';
  btnCancelarEdicao.hidden = false;
  document.getElementById('form-produto-painel').scrollIntoView({ behavior: 'smooth' });
  atualizarLucroCalculado();
}

// ------------------------------------------------------------
// Lucro por unidade — recalcula sozinho enquanto a pessoa digita
// ------------------------------------------------------------
function atualizarLucroCalculado() {
  const custo = Number(document.getElementById('produto-custo').value) || 0;
  const vendaNormal = Number(document.getElementById('produto-venda').value) || 0;
  const promocional = Number(document.getElementById('produto-promocional').value) || 0;

  const precoAtivo = promocional > 0 ? promocional : vendaNormal;
  const lucro = precoAtivo - custo;
  const margem = precoAtivo > 0 ? (lucro / precoAtivo) * 100 : 0;

  const saida = document.getElementById('produto-lucro-saida');
  saida.textContent = `${formatarMoeda(lucro)} (${margem.toFixed(1)}%)`;
  saida.classList.toggle('negativo', lucro < 0);
}

['produto-custo', 'produto-venda', 'produto-promocional'].forEach(id => {
  document.getElementById(id).addEventListener('input', atualizarLucroCalculado);
});

// ------------------------------------------------------------
// Calculadora rápida de estoque: "tenho X fardos + Y soltas" -> preenche
// o campo de estoque atual já convertido pra unidades (evita conta de cabeça)
// ------------------------------------------------------------
document.getElementById('btn-calcular-estoque').addEventListener('click', () => {
  const fardos = Number(document.getElementById('calc-fardos').value) || 0;
  const soltas = Number(document.getElementById('calc-soltas').value) || 0;
  const unidadesPorFardo = Number(document.getElementById('produto-unidades-fardo').value) || 0;

  if (fardos > 0 && unidadesPorFardo <= 0) {
    mostrarToast('Preencha "Un. por fardo" ali em cima primeiro', 'erro');
    return;
  }

  const total = (fardos * unidadesPorFardo) + soltas;
  document.getElementById('produto-estoque').value = total;
  mostrarToast(`Estoque preenchido: ${total} unidades`);
});

// ------------------------------------------------------------
// Validade do produto: 3 seletores (dia/mês por extenso/ano) em vez
// de <input type="date">, pelo mesmo motivo do fechamento de caixa —
// o navegador embutido mostra esse campo no formato dos EUA mesmo com
// a página em português. Os 3 seletores começam em branco (= sem
// validade), já que esse campo é opcional.
// ------------------------------------------------------------
function montarSeletorValidadeProduto() {
  const selDia = document.getElementById('produto-validade-dia');
  const selMes = document.getElementById('produto-validade-mes');
  const selAno = document.getElementById('produto-validade-ano');

  selDia.innerHTML = '<option value="">Dia</option>' +
    Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  selMes.innerHTML = '<option value="">Mês</option>' +
    MESES_NOME.map((nome, i) => `<option value="${i + 1}">${nome}</option>`).join('');

  const anoAtual = new Date().getFullYear();
  const anos = Array.from({ length: 7 }, (_, i) => anoAtual - 1 + i); // ano passado até +5 anos
  selAno.innerHTML = '<option value="">Ano</option>' +
    anos.map(a => `<option value="${a}">${a}</option>`).join('');
}

function obterDataValidadeSelecionada() {
  const dia = document.getElementById('produto-validade-dia').value;
  const mes = document.getElementById('produto-validade-mes').value;
  const ano = document.getElementById('produto-validade-ano').value;

  if (!dia || !mes || !ano) return null; // qualquer um em branco = sem validade
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

function definirDataValidadeSelecionada(validadeISO) {
  const selDia = document.getElementById('produto-validade-dia');
  const selMes = document.getElementById('produto-validade-mes');
  const selAno = document.getElementById('produto-validade-ano');

  if (!validadeISO) {
    selDia.value = '';
    selMes.value = '';
    selAno.value = '';
    return;
  }

  const [ano, mes, dia] = validadeISO.split('-');
  selDia.value = String(Number(dia));
  selMes.value = String(Number(mes));
  selAno.value = ano;
}

// ------------------------------------------------------------
// PRODUTOS — tabela de listagem
// ------------------------------------------------------------
async function carregarTabelaProdutos() {
  await carregarCategorias();

  const busca = document.getElementById('busca-lista-produtos').value;
  const categoriaId = document.getElementById('filtro-categoria').value;

  const params = new URLSearchParams();
  if (busca) params.set('busca', busca);
  if (categoriaId) params.set('categoria_id', categoriaId);

  const produtos = await chamarApi(`${API.produtos}?${params}`);
  const corpo = document.getElementById('tabela-produtos');

  corpo.innerHTML = produtos.map(p => {
    const estoqueBaixo = Number(p.estoque_atual) <= Number(p.estoque_minimo);
    const validadeHtml = montarTagValidade(p.validade);
    const vendaHtml = p.preco_promocional
      ? `<span style="text-decoration:line-through;color:var(--texto-fraco);font-size:12px">${formatarMoeda(p.preco_venda)}</span><br>${formatarMoeda(p.preco_promocional)} <small style="color:var(--destaque-forte)">promo</small>`
      : formatarMoeda(p.preco_venda);
    return `
      <tr>
        <td><strong>${p.nome}</strong>${p.marca ? `<br><small style="color:var(--texto-fraco)">${p.marca}</small>` : ''}</td>
        <td>${p.categoria_nome}</td>
        <td>${formatarMoeda(p.preco_custo)}</td>
        <td>${vendaHtml}</td>
        <td class="${p.lucro_unitario < 0 ? 'lucro-negativo' : ''}">${formatarMoeda(p.lucro_unitario)}<br><small style="color:var(--texto-fraco)">${p.margem_percentual}%</small></td>
        <td><span class="tag-estoque ${estoqueBaixo ? 'baixo' : ''}">${p.estoque_atual} un.</span></td>
        <td>${validadeHtml}</td>
        <td>
          <button class="acao-link" data-editar="${p.id}">Editar</button>
          <button class="acao-link remover" data-remover="${p.id}">Remover</button>
        </td>
      </tr>`;
  }).join('') || `<tr><td colspan="8" style="text-align:center;color:var(--texto-fraco);padding:24px">Nenhum produto encontrado.</td></tr>`;

  corpo.querySelectorAll('[data-editar]').forEach(btn => {
    btn.addEventListener('click', () => {
      const produto = produtos.find(p => p.id == btn.dataset.editar);
      preencherFormularioParaEdicao(produto);
    });
  });

  corpo.querySelectorAll('[data-remover]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const produto = produtos.find(p => p.id == btn.dataset.remover);
      const ok = await confirmarAcao('Remover produto', `Remover "${produto.nome}" do catálogo?`);
      if (!ok) return;
      try {
        await chamarApi(`${API.produtos}?id=${produto.id}&_method=DELETE`, { method: 'POST' });
        mostrarToast('Produto removido');
        await Promise.all([carregarTabelaProdutos(), carregarProdutosPDV(), atualizarAlertaEstoqueBaixo(), atualizarAlertaValidade()]);
      } catch (err) {
        mostrarToast(err.message, 'erro');
      }
    });
  });
}

document.getElementById('busca-lista-produtos').addEventListener('input', debounce(carregarTabelaProdutos, 250));
document.getElementById('filtro-categoria').addEventListener('change', carregarTabelaProdutos);

// ============================================================
// PDV — VENDA
// ============================================================
async function carregarProdutosPDV() {
  const busca = document.getElementById('busca-produto').value;
  const categoriaId = document.getElementById('filtro-categoria-pdv').value;

  const params = new URLSearchParams();
  if (busca) params.set('busca', busca);
  if (categoriaId) params.set('categoria_id', categoriaId);

  PRODUTOS = await chamarApi(`${API.produtos}?${params}`);
  renderizarGradeProdutos();
}

function renderizarGradeProdutos() {
  const grade = document.getElementById('grade-produtos');
  const subtitulo = document.getElementById('pdv-produtos-subtitulo');
  subtitulo.hidden = PRODUTOS.length === 0;

  grade.innerHTML = PRODUTOS.map(p => {
    const semEstoque = Number(p.estoque_atual) <= 0;
    const estoqueBaixo = Number(p.estoque_atual) <= Number(p.estoque_minimo);
    const temFardo = Number(p.unidades_por_fardo) > 0 && Number(p.preco_fardo) > 0;
    const precoAtivo = p.preco_promocional ? Number(p.preco_promocional) : Number(p.preco_venda);
    const precoHtml = p.preco_promocional
      ? `<span class="cartao-produto__preco-riscado">${formatarMoeda(p.preco_venda)}</span> ${formatarMoeda(precoAtivo)}`
      : formatarMoeda(precoAtivo);

    return `
      <div class="cartao-produto ${semEstoque ? 'sem-estoque' : ''}" data-id="${p.id}">
        <p class="cartao-produto__categoria">${p.categoria_nome}${p.marca ? ' · ' + p.marca : ''}</p>
        <p class="cartao-produto__nome">${p.nome}</p>
        <div class="cartao-produto__rodape">
          <span class="cartao-produto__preco">${precoHtml}</span>
          <span class="cartao-produto__estoque ${estoqueBaixo ? 'baixo' : ''}">${p.estoque_atual} un.</span>
        </div>
        <div class="cartao-produto__botoes">
          <button class="botao-add" data-add-unidade="${p.id}" ${semEstoque ? 'disabled' : ''}>+ Unidade</button>
          ${temFardo ? `<button class="botao-add botao-add--fardo" data-add-fardo="${p.id}" ${semEstoque ? 'disabled' : ''}>+ Fardo (${p.unidades_por_fardo}un) — ${formatarMoeda(p.preco_fardo)}</button>` : ''}
        </div>
      </div>`;
  }).join('') || '<p style="color:var(--texto-fraco)">Nenhum produto encontrado.</p>';

  grade.querySelectorAll('[data-add-unidade]').forEach(b => {
    b.addEventListener('click', () => adicionarAoCarrinho(b.dataset.addUnidade, 'unidade'));
  });
  grade.querySelectorAll('[data-add-fardo]').forEach(b => {
    b.addEventListener('click', () => adicionarAoCarrinho(b.dataset.addFardo, 'fardo'));
  });
}

document.getElementById('busca-produto').addEventListener('input', debounce(carregarProdutosPDV, 250));
document.getElementById('filtro-categoria-pdv').addEventListener('change', carregarProdutosPDV);

// ------------------------------------------------------------
// Quantas unidades desse produto já estão na comanda, somando
// linhas de unidade solta + linhas de fardo (cada fardo "vale"
// várias unidades pro controle de estoque)
// ------------------------------------------------------------
function unidadesNoCarrinho(produtoId, produto) {
  return CARRINHO.reduce((soma, item) => {
    if (item.tipo === 'unidade' && item.produto_id == produtoId) return soma + item.quantidade;
    if (item.tipo === 'fardo' && item.produto_id == produtoId) return soma + item.quantidade * Number(produto.unidades_por_fardo || 0);
    return soma;
  }, 0);
}

function adicionarAoCarrinho(produtoId, tipo) {
  const produto = PRODUTOS.find(p => p.id == produtoId);
  if (!produto) return;

  const estoqueDisponivel = Number(produto.estoque_atual);
  const jaNoCarrinho = unidadesNoCarrinho(produtoId, produto);
  const unidadesDessaAdicao = tipo === 'fardo' ? Number(produto.unidades_por_fardo) : 1;

  if (jaNoCarrinho + unidadesDessaAdicao > estoqueDisponivel) {
    mostrarToast('Estoque insuficiente pra adicionar mais um', 'erro');
    return;
  }

  const itemExistente = CARRINHO.find(i => i.tipo === tipo && i.produto_id == produtoId);
  if (itemExistente) {
    itemExistente.quantidade += 1;
  } else {
    const precoAtivo = produto.preco_promocional ? Number(produto.preco_promocional) : Number(produto.preco_venda);
    CARRINHO.push({
      tipo,
      produto_id: produto.id,
      nome: produto.nome,
      preco: tipo === 'fardo' ? Number(produto.preco_fardo) : precoAtivo,
      quantidade: 1,
      unidades_por_fardo: Number(produto.unidades_por_fardo || 0),
      estoque_atual: estoqueDisponivel,
    });
  }

  renderizarCupom();
}

function alterarQuantidade(produtoId, tipo, delta) {
  const item = CARRINHO.find(i => i.produto_id == produtoId && i.tipo === tipo);
  if (!item) return;

  const produto = PRODUTOS.find(p => p.id == produtoId) || item;
  const novaQtd = item.quantidade + delta;

  if (novaQtd <= 0) {
    CARRINHO = CARRINHO.filter(i => !(i.produto_id == produtoId && i.tipo === tipo));
  } else {
    const unidadesDessaLinha = tipo === 'fardo' ? novaQtd * item.unidades_por_fardo : novaQtd;
    const unidadesOutrasLinhas = unidadesNoCarrinho(produtoId, produto) - (tipo === 'fardo' ? item.quantidade * item.unidades_por_fardo : item.quantidade);
    if (unidadesDessaLinha + unidadesOutrasLinhas > item.estoque_atual) {
      mostrarToast('Estoque insuficiente', 'erro');
      return;
    }
    item.quantidade = novaQtd;
  }

  renderizarCupom();
}

function removerLinhaCombo(indice) {
  CARRINHO.splice(indice, 1);
  renderizarCupom();
}

function calcularSubtotalItem(item) {
  return item.preco * item.quantidade;
}

function calcularTotalCarrinho() {
  return CARRINHO.reduce((soma, item) => soma + calcularSubtotalItem(item), 0);
}

function calcularDescontoAplicado() {
  const desconto = Number(document.getElementById('cupom-desconto').value) || 0;
  return Math.max(0, desconto);
}

function calcularTotalComDesconto() {
  return Math.max(0, calcularTotalCarrinho() - calcularDescontoAplicado());
}

function renderizarCupom() {
  const container = document.getElementById('cupom-itens');
  const totalEl = document.getElementById('cupom-total');
  const btnFinalizar = document.getElementById('btn-finalizar-venda');

  if (CARRINHO.length === 0) {
    container.innerHTML = '<p class="cupom__vazio">Nenhum item adicionado ainda.</p>';
    totalEl.textContent = formatarMoeda(0);
    btnFinalizar.disabled = true;
    return;
  }

  container.innerHTML = CARRINHO.map((item, indice) => {
    if (item.tipo === 'combo') {
      return `
        <div class="cupom__item cupom__item--combo">
          <span class="cupom__item-nome">${item.nome}<br><small style="color:var(--texto-fraco)">${item.resumo}</small></span>
          <button class="cupom__qtd-botao" data-remover-combo="${indice}" title="Remover combo">✕</button>
          <span class="cupom__item-subtotal">${formatarMoeda(item.preco)}</span>
        </div>`;
    }
    const rotulo = item.tipo === 'fardo' ? `${item.nome} <small style="color:var(--texto-fraco)">(fardo ${item.unidades_por_fardo}un)</small>` : item.nome;
    return `
      <div class="cupom__item">
        <span class="cupom__item-nome">${rotulo}</span>
        <span class="cupom__item-qtd">
          <button class="cupom__qtd-botao" data-menos="${item.produto_id}" data-tipo="${item.tipo}">−</button>
          ${item.quantidade}
          <button class="cupom__qtd-botao" data-mais="${item.produto_id}" data-tipo="${item.tipo}">+</button>
        </span>
        <span class="cupom__item-subtotal">${formatarMoeda(calcularSubtotalItem(item))}</span>
      </div>`;
  }).join('');

  totalEl.textContent = formatarMoeda(calcularTotalComDesconto());
  btnFinalizar.disabled = false;

  container.querySelectorAll('[data-mais]').forEach(b => b.addEventListener('click', () => alterarQuantidade(b.dataset.mais, b.dataset.tipo, 1)));
  container.querySelectorAll('[data-menos]').forEach(b => b.addEventListener('click', () => alterarQuantidade(b.dataset.menos, b.dataset.tipo, -1)));
  container.querySelectorAll('[data-remover-combo]').forEach(b => b.addEventListener('click', () => removerLinhaCombo(Number(b.dataset.removerCombo))));
}

document.getElementById('cupom-desconto').addEventListener('input', () => {
  document.getElementById('cupom-total').textContent = formatarMoeda(calcularTotalComDesconto());
});

document.getElementById('btn-limpar-cupom').addEventListener('click', () => {
  CARRINHO = [];
  document.getElementById('cupom-desconto').value = 0;
  renderizarCupom();
});

// ------------------------------------------------------------
// Finalizar venda
// Se a forma de pagamento for "Dinheiro", abre a calculadora de
// troco antes de mandar pro servidor. Cartão/Pix finalizam direto.
// ------------------------------------------------------------
document.getElementById('btn-finalizar-venda').addEventListener('click', () => {
  if (CARRINHO.length === 0) return;

  const formaPagamento = document.getElementById('forma-pagamento').value;

  if (formaPagamento === 'Dinheiro') {
    abrirModalTroco();
  } else {
    finalizarVenda(formaPagamento, null, null);
  }
});

// ------------------------------------------------------------
// Comprovante de impressão (não-fiscal) — monta o HTML a partir
// do que estava no carrinho no momento da venda, e dispara a
// impressão do navegador sozinha.
// ------------------------------------------------------------
function montarComprovanteImpressao(dados) {
  const nomeLoja = document.querySelector('.lateral__titulo')?.textContent.trim() || 'Comprovante de venda';
  const dataHora = new Date().toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  const linhasItens = dados.itens.map(item => {
    if (item.tipo === 'combo') {
      return `
        <div class="comprovante__linha">
          <span class="comprovante__item-nome">${item.nome}</span>
          <span>${formatarMoeda(item.preco)}</span>
        </div>
        <div class="comprovante__linha"><span class="comprovante__item-nome" style="font-size:10px">${item.resumo}</span></div>`;
    }
    const rotulo = item.tipo === 'fardo' ? `${item.nome} (fardo ${item.unidades_por_fardo}un)` : item.nome;
    return `
      <div class="comprovante__linha">
        <span class="comprovante__item-nome">${item.quantidade}x ${rotulo}</span>
        <span>${formatarMoeda(item.preco * item.quantidade)}</span>
      </div>`;
  }).join('');

  let descontoHtml = '';
  if (dados.desconto > 0) {
    descontoHtml = `
      <div class="comprovante__linha"><span>Subtotal</span><span>${formatarMoeda(dados.subtotalBruto)}</span></div>
      <div class="comprovante__linha"><span>Desconto</span><span>-${formatarMoeda(dados.desconto)}</span></div>`;
  }

  let pagamentoHtml = `<div class="comprovante__linha"><span>Forma de pagamento</span><span>${dados.formaPagamento}</span></div>`;
  if (dados.formaPagamento === 'Dinheiro' && dados.valorRecebido != null) {
    pagamentoHtml += `
      <div class="comprovante__linha"><span>Recebido</span><span>${formatarMoeda(dados.valorRecebido)}</span></div>
      <div class="comprovante__linha"><span>Troco</span><span>${formatarMoeda(dados.troco)}</span></div>`;
  }

  document.getElementById('comprovante-impressao').innerHTML = `
    <div class="comprovante">
      <p class="comprovante__titulo">${nomeLoja}</p>
      <p class="comprovante__subtitulo">Venda #${dados.vendaId} — ${dataHora}</p>
      <hr>
      ${linhasItens}
      <hr>
      ${descontoHtml}
      <div class="comprovante__linha comprovante__total"><span>TOTAL</span><span>${formatarMoeda(dados.total)}</span></div>
      <hr>
      ${pagamentoHtml}
      <p class="comprovante__aviso">Este documento não possui valor fiscal.<br>Simples comprovante de compra.</p>
    </div>
  `;
}

let vendaEmAndamento = false;
async function finalizarVenda(formaPagamento, valorRecebido, troco) {
  if (vendaEmAndamento) return;
  vendaEmAndamento = true;
  const itens = CARRINHO
    .filter(i => i.tipo === 'unidade' || i.tipo === 'fardo')
    .map(i => ({ produto_id: i.produto_id, quantidade: i.quantidade, tipo: i.tipo }));

  const combos = CARRINHO
    .filter(i => i.tipo === 'combo')
    .map(i => ({ combo_id: i.combo_id, escolhas_categoria: i.escolhas_categoria }));

  const desconto = calcularDescontoAplicado();
  const corpo = {
    forma_pagamento: formaPagamento,
    itens,
    combos,
    desconto,
    valor_recebido: valorRecebido,
    troco: troco,
  };

  const btn = document.getElementById('btn-finalizar-venda');
  btn.disabled = true;
  btn.textContent = 'Finalizando...';

  try {
    const resultado = await chamarApi(API.vendas, { method: 'POST', body: JSON.stringify(corpo) });

    // Guarda o comprovante internamente, sem abrir impressão.
    montarComprovanteImpressao({
      itens: [...CARRINHO],
      desconto,
      subtotalBruto: calcularTotalCarrinho(),
      total: resultado.valor_total,
      formaPagamento,
      valorRecebido: resultado.valor_recebido,
      troco: resultado.troco,
      vendaId: resultado.venda_id,
    });


    mostrarToast(`Venda registrada: ${formatarMoeda(resultado.valor_total)}`);
    CARRINHO = [];
    document.getElementById('cupom-desconto').value = 0;
    document.getElementById('forma-pagamento').value = 'Cartão';
    renderizarCupom();
    await Promise.all([carregarProdutosPDV(), atualizarAlertaEstoqueBaixo()]);
    // depois de salvar, manda pra tela de histórico pra deixar claro que a venda entrou
    document.querySelector('.nav__item[data-secao="historico"]').click();
  } catch (err) {
    mostrarToast(err.message, 'erro');
  } finally {
    vendaEmAndamento = false;
    btn.textContent = 'Finalizar venda';
    btn.disabled = CARRINHO.length === 0;
  }
}

// ------------------------------------------------------------
// Modal — calculadora de troco (só aparece ao fechar a venda)
// ------------------------------------------------------------
const modalTroco = document.getElementById('modal-troco');
const inputValorRecebido = document.getElementById('input-valor-recebido');
const avisoTroco = document.getElementById('modal-troco-aviso');

function abrirModalTroco() {
  const total = calcularTotalComDesconto();
  document.getElementById('modal-troco-total').textContent = formatarMoeda(total);
  document.getElementById('modal-troco-valor').textContent = formatarMoeda(0);
  inputValorRecebido.value = '';
  avisoTroco.hidden = true;
  modalTroco.hidden = false;
  inputValorRecebido.focus();
}

function fecharModalTroco() {
  modalTroco.hidden = true;
}

inputValorRecebido.addEventListener('input', () => {
  const total = calcularTotalComDesconto();
  const recebido = Number(inputValorRecebido.value) || 0;
  const troco = recebido - total;

  document.getElementById('modal-troco-valor').textContent = formatarMoeda(Math.max(troco, 0));
  avisoTroco.hidden = recebido === 0 || troco >= 0;
});

document.getElementById('btn-cancelar-troco').addEventListener('click', fecharModalTroco);

modalTroco.addEventListener('click', (e) => {
  if (e.target === modalTroco) fecharModalTroco();
});

document.getElementById('btn-confirmar-troco').addEventListener('click', () => {
  const total = calcularTotalComDesconto();
  const recebido = Number(inputValorRecebido.value) || 0;

  if (recebido < total) {
    avisoTroco.hidden = false;
    inputValorRecebido.focus();
    return;
  }

  const troco = recebido - total;
  fecharModalTroco();
  finalizarVenda('Dinheiro', recebido, troco);
});

function atualizarRelogioCupom() {
  const agora = new Date();
  document.getElementById('cupom-hora').textContent = agora.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}
setInterval(atualizarRelogioCupom, 30000);

// ------------------------------------------------------------
// Modal de confirmação genérico — substitui o confirm() nativo
// do navegador, que não abre dentro do app empacotado.
// Uso: if (await confirmarAcao('Título', 'Pergunta...')) { ...segue... }
// ------------------------------------------------------------
const modalConfirmar = document.getElementById('modal-confirmar');
let resolverConfirmacao = null;

function confirmarAcao(titulo, texto) {
  document.getElementById('modal-confirmar-titulo').textContent = titulo;
  document.getElementById('modal-confirmar-texto').textContent = texto;
  modalConfirmar.hidden = false;

  return new Promise(resolve => {
    resolverConfirmacao = resolve;
  });
}

function fecharModalConfirmar(resultado) {
  modalConfirmar.hidden = true;
  if (resolverConfirmacao) {
    resolverConfirmacao(resultado);
    resolverConfirmacao = null;
  }
}

document.getElementById('btn-confirmar-nao').addEventListener('click', () => fecharModalConfirmar(false));
document.getElementById('btn-confirmar-sim').addEventListener('click', () => fecharModalConfirmar(true));
modalConfirmar.addEventListener('click', (e) => {
  if (e.target === modalConfirmar) fecharModalConfirmar(false);
});

// ============================================================
// COMBOS — no PDV (escolher e adicionar à comanda)
// ============================================================
async function carregarCombos() {
  COMBOS = await chamarApi(API.combos);
  renderizarGradeCombos();
}

function renderizarGradeCombos() {
  const wrapper = document.getElementById('pdv-combos-wrapper');
  const grade = document.getElementById('grade-combos');

  wrapper.hidden = COMBOS.length === 0;
  if (COMBOS.length === 0) return;

  grade.innerHTML = COMBOS.map(c => `
    <button class="cartao-produto cartao-combo" data-combo="${c.id}">
      <p class="cartao-produto__categoria">Combo</p>
      <p class="cartao-produto__nome">${c.nome}</p>
      <div class="cartao-produto__rodape">
        <span class="cartao-produto__preco">${formatarMoeda(c.preco)}</span>
      </div>
    </button>
  `).join('');

  grade.querySelectorAll('[data-combo]').forEach(btn => {
    btn.addEventListener('click', () => iniciarAdicaoDeCombo(Number(btn.dataset.combo)));
  });
}

// ------------------------------------------------------------
// Ao clicar num combo: se ele tem algum item "escolha a categoria",
// abre o modal pra escolher os sabores. Se for só produto fixo,
// adiciona direto na comanda.
// ------------------------------------------------------------
async function iniciarAdicaoDeCombo(comboId) {
  const combo = COMBOS.find(c => c.id === comboId);
  if (!combo) return;

  const itensCategoria = combo.itens.filter(i => i.tipo === 'categoria');

  if (itensCategoria.length === 0) {
    const resumo = combo.itens.map(i => `${i.quantidade}x ${i.produto_nome}`).join(' + ');
    adicionarComboAoCarrinho(combo, {}, resumo);
    return;
  }

  await abrirModalCombo(combo, itensCategoria);
}

const modalCombo = document.getElementById('modal-combo');

async function abrirModalCombo(combo, itensCategoria) {
  document.getElementById('modal-combo-titulo').textContent = combo.nome;
  document.getElementById('modal-combo-preco').innerHTML = `Preço do combo: <strong>${formatarMoeda(combo.preco)}</strong>`;

  const corpo = document.getElementById('modal-combo-corpo');
  corpo.innerHTML = '<p style="color:var(--texto-fraco)">Carregando opções…</p>';
  modalCombo.hidden = false;

  // busca os produtos de cada categoria envolvida, pra montar os <select>
  const produtosPorCategoria = {};
  for (const item of itensCategoria) {
    if (!produtosPorCategoria[item.categoria_id]) {
      produtosPorCategoria[item.categoria_id] = await chamarApi(`${API.produtos}?categoria_id=${item.categoria_id}`);
    }
  }

  const itensFixos = combo.itens.filter(i => i.tipo === 'produto');
  const fixosHtml = itensFixos.length
    ? `<p class="modal-combo__fixos">${itensFixos.map(i => `${i.quantidade}x ${i.produto_nome}`).join(' + ')} (já incluso)</p>`
    : '';

  corpo.innerHTML = fixosHtml + itensCategoria.map(item => {
    const opcoes = produtosPorCategoria[item.categoria_id] || [];
    const selects = Array.from({ length: item.quantidade }, (_, i) => `
      <select class="combo-select-sabor" data-combo-item="${item.id}">
        ${opcoes.map(p => `<option value="${p.id}">${p.nome}${p.marca ? ' · ' + p.marca : ''}</option>`).join('')}
      </select>
    `).join('');

    return `
      <div class="modal-combo__slot">
        <p class="modal-combo__slot-titulo">Escolha ${item.quantidade}x — ${item.categoria_nome}</p>
        <div class="modal-combo__selects">${selects}</div>
      </div>`;
  }).join('');

  document.getElementById('btn-confirmar-combo').onclick = () => {
    const escolhas_categoria = {};
    const resumoPartes = itensFixos.map(i => `${i.quantidade}x ${i.produto_nome}`);

    itensCategoria.forEach(item => {
      const selects = corpo.querySelectorAll(`[data-combo-item="${item.id}"]`);
      const escolhidos = Array.from(selects).map(s => Number(s.value));
      escolhas_categoria[item.id] = escolhidos;

      const nomes = Array.from(selects).map(s => s.options[s.selectedIndex].text);
      resumoPartes.push(`${nomes.length}x (${nomes.join(', ')})`);
    });

    adicionarComboAoCarrinho(combo, escolhas_categoria, resumoPartes.join(' + '));
    fecharModalCombo();
  };
}

function fecharModalCombo() {
  modalCombo.hidden = true;
}

document.getElementById('btn-cancelar-combo').addEventListener('click', fecharModalCombo);
modalCombo.addEventListener('click', (e) => {
  if (e.target === modalCombo) fecharModalCombo();
});

function adicionarComboAoCarrinho(combo, escolhas_categoria, resumo) {
  CARRINHO.push({
    tipo: 'combo',
    combo_id: combo.id,
    nome: combo.nome,
    preco: Number(combo.preco),
    quantidade: 1,
    resumo,
    escolhas_categoria,
  });
  renderizarCupom();
  mostrarToast(`"${combo.nome}" adicionado à comanda`);
}

// ============================================================
// COMBOS — administração (criar / listar / excluir)
// ============================================================
let CONTADOR_ITEM_COMBO = 0;

function adicionarLinhaItemCombo(tipo) {
  CONTADOR_ITEM_COMBO += 1;
  const linhaId = `combo-item-${CONTADOR_ITEM_COMBO}`;
  const container = document.getElementById('combo-itens-form');

  const linha = document.createElement('div');
  linha.className = 'combo-item-linha';
  linha.id = linhaId;
  linha.dataset.tipo = tipo;

  if (tipo === 'produto') {
    linha.innerHTML = `
      <span class="combo-item-linha__tag">Produto fixo</span>
      <select class="combo-item-produto">
        ${PRODUTOS_TODOS.map(p => `<option value="${p.id}">${p.nome}${p.marca ? ' · ' + p.marca : ''}</option>`).join('')}
      </select>
      <input type="number" class="combo-item-qtd" min="1" value="1" title="Quantidade">
      <button type="button" class="acao-link remover" data-remover-linha="${linhaId}">Remover</button>
    `;
  } else {
    linha.innerHTML = `
      <span class="combo-item-linha__tag combo-item-linha__tag--categoria">Escolha a categoria</span>
      <select class="combo-item-categoria">
        ${CATEGORIAS.map(c => `<option value="${c.id}">${c.nome}</option>`).join('')}
      </select>
      <input type="number" class="combo-item-qtd" min="1" value="1" title="Quantidade">
      <button type="button" class="acao-link remover" data-remover-linha="${linhaId}">Remover</button>
    `;
  }

  container.appendChild(linha);
  linha.querySelector('[data-remover-linha]').addEventListener('click', () => linha.remove());
}

document.getElementById('btn-add-item-produto').addEventListener('click', () => adicionarLinhaItemCombo('produto'));
document.getElementById('btn-add-item-categoria').addEventListener('click', () => adicionarLinhaItemCombo('categoria'));

document.getElementById('form-combo').addEventListener('submit', async (e) => {
  e.preventDefault();

  const linhas = document.querySelectorAll('#combo-itens-form .combo-item-linha');
  if (linhas.length === 0) {
    mostrarToast('Adicione ao menos um item ao combo', 'erro');
    return;
  }

  const itens = Array.from(linhas).map(linha => {
    if (linha.dataset.tipo === 'produto') {
      return {
        tipo: 'produto',
        produto_id: Number(linha.querySelector('.combo-item-produto').value),
        quantidade: Number(linha.querySelector('.combo-item-qtd').value) || 1,
      };
    }
    return {
      tipo: 'categoria',
      categoria_id: Number(linha.querySelector('.combo-item-categoria').value),
      quantidade: Number(linha.querySelector('.combo-item-qtd').value) || 1,
    };
  });

  try {
    await chamarApi(API.combos, {
      method: 'POST',
      body: JSON.stringify({
        nome: document.getElementById('combo-nome').value.trim(),
        preco: Number(document.getElementById('combo-preco').value),
        itens,
      }),
    });
    mostrarToast('Combo cadastrado');
    document.getElementById('form-combo').reset();
    document.getElementById('combo-itens-form').innerHTML = '';
    await Promise.all([carregarCombos(), carregarListaCombosAdmin()]);
  } catch (err) {
    mostrarToast(err.message, 'erro');
  }
});

async function carregarListaCombosAdmin() {
  await Promise.all([carregarCategorias(), carregarTodosOsProdutos()]);
  COMBOS = await chamarApi(API.combos);

  const lista = document.getElementById('lista-combos');
  lista.innerHTML = COMBOS.map(c => {
    const resumo = c.itens.map(i => i.tipo === 'produto'
      ? `${i.quantidade}x ${i.produto_nome}`
      : `${i.quantidade}x (escolha: ${i.categoria_nome})`
    ).join(' + ');

    return `
      <div class="combo-cartao">
        <div class="combo-cartao__topo">
          <strong>${c.nome}</strong>
          <span>${formatarMoeda(c.preco)}</span>
        </div>
        <p class="combo-cartao__itens">${resumo}</p>
        <button class="acao-link remover" data-excluir-combo="${c.id}">Excluir combo</button>
      </div>`;
  }).join('') || '<p style="color:var(--texto-fraco)">Nenhum combo cadastrado ainda.</p>';

  lista.querySelectorAll('[data-excluir-combo]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const combo = COMBOS.find(c => c.id == btn.dataset.excluirCombo);
      const ok = await confirmarAcao('Excluir combo', `Excluir o combo "${combo.nome}"?`);
      if (!ok) return;
      try {
        await chamarApi(`${API.combos}?id=${combo.id}&_method=DELETE`, { method: 'POST' });
        mostrarToast('Combo excluído');
        await Promise.all([carregarCombos(), carregarListaCombosAdmin()]);
      } catch (err) {
        mostrarToast(err.message, 'erro');
      }
    });
  });
}

// lista completa de produtos (sem filtro), usada pro seletor de "produto fixo" no combo
let PRODUTOS_TODOS = [];
async function carregarTodosOsProdutos() {
  PRODUTOS_TODOS = await chamarApi(API.produtos);
}

// ============================================================
// HISTÓRICO DE VENDAS
// (a API já retorna cada venda com seus itens embutidos)
// ============================================================
async function carregarHistorico() {
  const vendas = await chamarApi(`${API.vendas}?limite=50`);
  const container = document.getElementById('lista-vendas');

  if (vendas.length === 0) {
    container.innerHTML = '<p style="color:var(--texto-fraco)">Nenhuma venda registrada ainda.</p>';
    return;
  }

  container.innerHTML = vendas.map(v => {
    const dataFormatada = new Date(v.data_hora.replace(' ', 'T')).toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    const itensHtml = v.itens.map(i =>
      `<p>${i.quantidade}x ${i.produto_nome} — ${formatarMoeda(i.subtotal)}</p>`
    ).join('');
    const trocoHtml = (v.valor_recebido != null)
      ? `<p>Recebido: ${formatarMoeda(v.valor_recebido)} · Troco: ${formatarMoeda(v.troco)}</p>`
      : '';

    return `
      <div class="venda-cartao" data-id="${v.id}">
        <div class="venda-cartao__topo">
          <span class="venda-cartao__data">Venda #${v.id} — ${dataFormatada} — ${v.forma_pagamento}</span>
          <span class="venda-cartao__total">${formatarMoeda(v.valor_total)}</span>
        </div>
        <div class="venda-cartao__itens">
          ${itensHtml}${trocoHtml}
          ${Number(v.desconto) > 0 ? `<p>Desconto: ${formatarMoeda(v.desconto)}</p>` : ''}
          ${v.cancelada_em ? `<p><strong>CANCELADA</strong> — ${textoSeguro(v.cancelada_em)}</p>${v.motivo_cancelamento ? `<p>Motivo: ${textoSeguro(v.motivo_cancelamento)}</p>` : ''}` : `<button class="acao-link remover venda-cartao__cancelar" data-cancelar-venda="${v.id}">Cancelar esta venda</button>`}
        </div>
      </div>`;
  }).join('');

  container.querySelectorAll('.venda-cartao').forEach(cartao => {
    cartao.addEventListener('click', (e) => {
      if (e.target.closest('[data-cancelar-venda]')) return; // não abre/fecha o card ao clicar no botão
      cartao.classList.toggle('is-aberta');
    });
  });

  container.querySelectorAll('[data-cancelar-venda]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.cancelarVenda;
      const ok = await confirmarAcao(
        'Cancelar venda',
        `Cancelar a venda #${id}? O estoque dos produtos será devolvido.`
      );
      if (!ok) return;
      try {
        await chamarApi(`${API.vendas}?id=${id}&_method=DELETE`, { method: 'POST', body: '{}' });
        mostrarToast('Venda cancelada e estoque devolvido');
        await Promise.all([carregarHistorico(), carregarProdutosPDV(), atualizarAlertaEstoqueBaixo()]);
      } catch (err) {
        mostrarToast(err.message, 'erro');
      }
    });
  });
}

// ============================================================
// ALERTA DE ESTOQUE BAIXO (barra lateral)
// ============================================================
async function atualizarAlertaEstoqueBaixo() {
  const produtos = await chamarApi(`${API.produtos}?estoque_baixo=1`);
  const caixa = document.getElementById('alerta-estoque-baixo');
  const texto = document.getElementById('alerta-estoque-texto');

  if (produtos.length === 0) {
    caixa.hidden = true;
    return;
  }

  caixa.hidden = false;
  texto.textContent = produtos.length === 1
    ? `${produtos[0].nome} está acabando.`
    : `${produtos.length} produtos estão acabando.`;
}

// ============================================================
// ALERTA DE VALIDADE (barra lateral)
// ============================================================
async function atualizarAlertaValidade() {
  const produtos = await chamarApi(`${API.produtos}?vencendo=1`);
  const caixa = document.getElementById('alerta-validade');
  const texto = document.getElementById('alerta-validade-texto');

  if (produtos.length === 0) {
    caixa.hidden = true;
    return;
  }

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const vencidos = produtos.filter(p => new Date(p.validade + 'T00:00:00') < hoje);

  caixa.hidden = false;
  if (vencidos.length > 0) {
    texto.textContent = vencidos.length === 1
      ? `${vencidos[0].nome} já venceu.`
      : `${vencidos.length} produtos já venceram.`;
  } else {
    texto.textContent = produtos.length === 1
      ? `${produtos[0].nome} vence nas próximas 2 semanas.`
      : `${produtos.length} produtos vencem nas próximas 2 semanas.`;
  }
}

// ============================================================
// FECHAMENTO DE CAIXA (por dia, com lucro do período)
//
// Usamos 3 seletores (dia/mês/ano) em vez de <input type="date">
// porque o navegador embutido do app mostra esse campo no formato
// dos EUA (mês/dia/ano) mesmo com a página em português — assim
// não tem como dar confusão de qual número é o dia e qual é o mês.
// ============================================================
const MESES_NOME = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function montarSeletorFechamento() {
  const selDia = document.getElementById('fechamento-dia');
  const selMes = document.getElementById('fechamento-mes');
  const selAno = document.getElementById('fechamento-ano');

  if (selDia.options.length === 0) {
    selDia.innerHTML = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
    selMes.innerHTML = MESES_NOME.map((nome, i) => `<option value="${i + 1}">${nome}</option>`).join('');

    const anoAtual = new Date().getFullYear();
    selAno.innerHTML = [anoAtual - 1, anoAtual, anoAtual + 1]
      .map(a => `<option value="${a}">${a}</option>`).join('');
  }

  definirSeletorFechamentoParaHoje();
}

function definirSeletorFechamentoParaHoje() {
  const hoje = new Date();
  document.getElementById('fechamento-dia').value = hoje.getDate();
  document.getElementById('fechamento-mes').value = hoje.getMonth() + 1;
  document.getElementById('fechamento-ano').value = hoje.getFullYear();
}

function obterDataFechamentoSelecionada() {
  const dia = String(document.getElementById('fechamento-dia').value).padStart(2, '0');
  const mes = String(document.getElementById('fechamento-mes').value).padStart(2, '0');
  const ano = document.getElementById('fechamento-ano').value;
  return `${ano}-${mes}-${dia}`;
}

async function carregarFechamento() {
  montarSeletorFechamento();
  await atualizarFechamento();
}

async function atualizarFechamento() {
  const data = obterDataFechamentoSelecionada();
  const dados = await chamarApi(`${API.relatorios}?tipo=fechamento&data=${data}`);

  const resumo = document.getElementById('fechamento-resumo');
  resumo.innerHTML = `
    <div class="cartao-resumo">
      <p class="cartao-resumo__rotulo">Total vendido</p>
      <p class="cartao-resumo__valor">${formatarMoeda(dados.total_geral)}</p>
    </div>
    <div class="cartao-resumo">
      <p class="cartao-resumo__rotulo">Vendas no dia</p>
      <p class="cartao-resumo__valor">${dados.quantidade_vendas}</p>
    </div>
    <div class="cartao-resumo">
      <p class="cartao-resumo__rotulo">Lucro do dia</p>
      <p class="cartao-resumo__valor cartao-resumo__valor--lucro">${formatarMoeda(dados.lucro.lucro)}</p>
    </div>
    <div class="cartao-resumo">
      <p class="cartao-resumo__rotulo">Margem</p>
      <p class="cartao-resumo__valor">${dados.lucro.margem.toFixed(1)}%</p>
    </div>
  `;

  const corpo = document.getElementById('fechamento-formas');
  corpo.innerHTML = dados.por_forma_pagamento.map(f => `
    <tr>
      <td>${f.forma_pagamento}</td>
      <td>${f.qtd}</td>
      <td>${formatarMoeda(f.total)}</td>
    </tr>
  `).join('') || `<tr><td colspan="3" style="text-align:center;color:var(--texto-fraco);padding:24px">Nenhuma venda nesse dia.</td></tr>`;
}

document.getElementById('fechamento-dia').addEventListener('change', atualizarFechamento);
document.getElementById('fechamento-mes').addEventListener('change', atualizarFechamento);
document.getElementById('fechamento-ano').addEventListener('change', atualizarFechamento);
document.getElementById('btn-fechamento-hoje').addEventListener('click', () => {
  definirSeletorFechamentoParaHoje();
  atualizarFechamento();
});

// ============================================================
// PRODUTOS MAIS VENDIDOS (ranking por período)
// ============================================================
async function carregarMaisVendidos() {
  const periodo = document.getElementById('mais-vendidos-periodo').value;
  const ranking = await chamarApi(`${API.relatorios}?tipo=mais_vendidos&periodo=${periodo}`);
  const lista = document.getElementById('ranking-mais-vendidos');

  lista.innerHTML = ranking.map((p, i) => `
    <li class="ranking__item">
      <span class="ranking__posicao">${i + 1}</span>
      <span class="ranking__nome">${p.nome}${p.marca ? ' · ' + p.marca : ''}</span>
      <span class="ranking__qtd">${p.total_qtd} un.</span>
      <span class="ranking__valor">${formatarMoeda(p.total_valor)}</span>
    </li>
  `).join('') || '<p style="color:var(--texto-fraco)">Nenhuma venda registrada nesse período.</p>';
}

document.getElementById('mais-vendidos-periodo').addEventListener('change', carregarMaisVendidos);

// ============================================================
// INICIALIZAÇÃO
// ============================================================
(async function iniciar() {
  atualizarRelogioCupom();
  montarSeletorValidadeProduto();
  await carregarCategorias();
  await Promise.all([carregarProdutosPDV(), carregarCombos()]);
  await Promise.all([atualizarAlertaEstoqueBaixo(), atualizarAlertaValidade()]);
  atualizarLucroCalculado();
})();
