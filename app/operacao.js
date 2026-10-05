// Operação diária: caixa, compras, estoque e leitura USB em modo teclado.
const operacaoUrl = 'api/operacao.php';
const secaoOperacao = document.createElement('section');
secaoOperacao.id='secao-operacao'; secaoOperacao.className='secao';
secaoOperacao.innerHTML=`
<header class="secao__cabecalho"><h2>Caixa e estoque</h2><p>Abra o caixa para começar as vendas. Compras registram a entrada de mercadoria.</p></header>
<div class="painel-form"><h3>Caixa</h3><div id="op-caixa-resumo">Carregando…</div>
<form id="op-caixa-form" class="grade-form">
 <label class="campo"><span>Operação</span><select id="op-caixa-acao"><option value="abrir">Abrir caixa</option><option value="suprimento">Adicionar dinheiro (suprimento)</option><option value="sangria">Retirar dinheiro (sangria)</option><option value="fechar">Fechar caixa</option></select></label>
 <label class="campo"><span id="op-caixa-valor-label">Dinheiro inicial (R$)</span><input id="op-caixa-valor" type="number" min="0" step="0.01" required></label>
 <label class="campo"><span>Observação (opcional)</span><input id="op-caixa-obs" maxlength="300"></label>
 <button class="botao botao--primario" type="submit">Registrar</button>
</form><div id="op-caixa-historico"></div></div>
<div class="painel-form"><h3>Entrada de compras</h3><p>Quantidades em unidades. O custo cadastrado passa a ser o custo unitário desta compra. O pagamento ao fornecedor não é retirado automaticamente do caixa.</p>
<form id="op-compra-form">
 <div class="grade-form"><label class="campo"><span>Fornecedor</span><input id="op-fornecedor" required maxlength="150"></label>
 <label class="campo"><span>Data da compra</span><input id="op-data-compra" type="date" required></label>
 <label class="campo"><span>Nota / documento (opcional)</span><input id="op-documento" maxlength="100"></label>
 <label class="campo"><span>Observação (opcional)</span><input id="op-compra-obs" maxlength="300"></label></div>
 <div id="op-compra-itens"></div>
 <button type="button" class="botao botao--fantasma" id="op-add-item">+ Produto</button>
 <strong id="op-compra-total"></strong>
 <button type="submit" class="botao botao--primario">Registrar compra</button>
</form><div id="op-compras-historico"></div></div>
<div class="painel-form"><h3>Movimentação de estoque</h3>
<form id="op-estoque-form" class="grade-form">
 <label class="campo"><span>Produto</span><select id="op-estoque-produto" required></select></label>
 <label class="campo"><span>Tipo</span><select id="op-estoque-tipo"><option value="entrada">Entrada avulsa</option><option value="perda">Perda / quebra</option><option value="consumo">Consumo próprio</option><option value="vencimento">Vencimento</option><option value="ajuste">Ajuste para quantidade contada</option></select></label>
 <label class="campo"><span id="op-estoque-qtd-label">Unidades a movimentar</span><input type="number" id="op-estoque-qtd" min="1" step="1" required></label>
 <label class="campo"><span>Observação (opcional)</span><input id="op-estoque-obs" maxlength="300"></label>
 <button type="submit" class="botao botao--primario">Registrar movimento</button>
</form><div class="grade-form"><label class="campo"><span>Filtrar histórico por categoria</span><select id="op-filtro-categoria"><option value="">Todas as categorias</option></select></label><label class="campo"><span>Filtrar histórico por produto</span><select id="op-filtro-estoque"></select></label></div>
<div id="op-estoque-historico"></div></div>`;
document.querySelector('main').append(secaoOperacao);
const opEl=id=>document.getElementById(id);
let opProdutos=[];
function opTabela(cabecalhos,linhas) {
 return `<div style="overflow:auto;margin-top:16px"><table style="width:100%"><thead><tr>${cabecalhos.map(t=>`<th>${textoSeguro(t)}</th>`).join('')}</tr></thead><tbody>${linhas.join('')||'<tr><td>Sem registros.</td></tr>'}</tbody></table></div>`;
}
function opLinha(valores) { return `<tr>${valores.map(v=>`<td>${textoSeguro(v)}</td>`).join('')}</tr>`; }
function opOpcoes(todos=false) { return (todos?'<option value="">Todos os produtos</option>':'<option value="">Escolha um produto</option>')+opProdutos.map(p=>`<option value="${p.id}">${textoSeguro(p.nome)} — ${p.estoque_atual} un.</option>`).join(''); }
async function carregarOperacao() {
 const [prod,caixas,compras,categorias]=await Promise.all([chamarApi(API.produtos),chamarApi(operacaoUrl+'?tipo=caixa'),chamarApi(operacaoUrl+'?tipo=compras'),chamarApi(API.categorias)]);
 opProdutos=prod;
 const selProduto=opEl('op-estoque-produto'),produtoAtual=selProduto.value;selProduto.innerHTML=opOpcoes();selProduto.value=produtoAtual;
 const selCategoria=opEl('op-filtro-categoria'),categoriaAtual=selCategoria.value;
 selCategoria.innerHTML='<option value="">Todas as categorias</option>'+categorias.map(c=>`<option value="${c.id}">${textoSeguro(c.nome)}</option>`).join('');
 selCategoria.value=categorias.some(c=>String(c.id)===categoriaAtual)?categoriaAtual:'';
 opFiltrarProdutosHistorico();
 if(!opEl('op-compra-itens').children.length) opAdicionarItem();
 const c=caixas.atual;
 opEl('op-caixa-resumo').innerHTML=c?`<p><strong>Caixa #${c.id} aberto</strong> em ${textoSeguro(c.aberto_em)}</p><p>Inicial: ${formatarMoeda(c.inicial)} · Dinheiro esperado: <strong>${formatarMoeda(c.esperado_atual)}</strong></p>`+opTabela(['Vendas registradas','Valor'],c.vendas.map(v=>opLinha([v.forma_pagamento,formatarMoeda(v.total)])))+opTabela(['Movimento','Valor','Observação'],c.movimentos.map(m=>opLinha([m.tipo,formatarMoeda(m.valor),m.observacao]))):'<p><strong>Caixa fechado.</strong> Informe o dinheiro inicial para começar.</p>';
 for(const o of opEl('op-caixa-acao').options) o.disabled=c?o.value==='abrir':o.value!=='abrir';
 opEl('op-caixa-acao').value=c?'fechar':'abrir'; opLabelCaixa();
 opEl('op-caixa-historico').innerHTML='<h4>Últimos caixas</h4>'+opTabela(['Caixa','Abertura','Fechamento','Esperado','Contado','Diferença'],caixas.historico.map(h=>opLinha([h.id,h.aberto_em,h.fechado_em||'Aberto',h.esperado===null?'—':formatarMoeda(h.esperado),h.contado===null?'—':formatarMoeda(h.contado),h.diferenca===null?'—':formatarMoeda(h.diferenca)])));
 opEl('op-compras-historico').innerHTML='<h4>Últimas compras</h4>'+compras.map(c=>`<details style="padding:10px"><summary>Compra #${c.id} · ${textoSeguro(c.fornecedor)} · ${textoSeguro(c.data_compra)} · ${formatarMoeda(c.total)}</summary><p>Documento: ${textoSeguro(c.documento||'—')} · ${textoSeguro(c.observacao||'')}</p>${opTabela(['Produto','Unidades','Custo unitário'],c.itens.map(i=>opLinha([i.nome,i.quantidade,formatarMoeda(i.custo)])))}</details>`).join('');
 await opCarregarEstoque();
}
function opFiltrarProdutosHistorico() {
 const categoria=opEl('op-filtro-categoria').value,sel=opEl('op-filtro-estoque'),atual=sel.value;
 const produtos=opProdutos.filter(p=>!categoria||String(p.categoria_id)===categoria);
 sel.innerHTML=`<option value="">${categoria?'Todos os produtos da categoria':'Todos os produtos'}</option>`+produtos.map(p=>`<option value="${p.id}">${textoSeguro(p.nome)} — ${p.estoque_atual} un.</option>`).join('');
 sel.value=produtos.some(p=>String(p.id)===atual)?atual:'';
}
let opConsultaEstoque=0;
async function opCarregarEstoque() {
 const consulta=++opConsultaEstoque;
 const lista=await chamarApi(operacaoUrl+'?tipo=estoque&produto_id='+encodeURIComponent(opEl('op-filtro-estoque').value)+'&categoria_id='+encodeURIComponent(opEl('op-filtro-categoria').value));
 if(consulta!==opConsultaEstoque)return;
 opEl('op-estoque-historico').innerHTML='<p>Últimos 300 movimentos. Ajustes de cadastro também aparecem aqui.</p>'+opTabela(['Data','Produto','Tipo','Variação','Antes','Saldo','Referência'],lista.map(m=>opLinha([m.data_hora,m.nome,m.tipo,(m.quantidade>0?'+':'')+m.quantidade,m.anterior,m.saldo,m.referencia||''])));
}
function opLabelCaixa() { opEl('op-caixa-valor-label').textContent=opEl('op-caixa-acao').value==='fechar'?'Dinheiro contado na gaveta (R$)':opEl('op-caixa-acao').value==='abrir'?'Dinheiro inicial (R$)':'Valor (R$)'; }
opEl('op-caixa-acao').onchange=opLabelCaixa;
opEl('op-estoque-tipo').onchange=()=> { const ajuste=opEl('op-estoque-tipo').value==='ajuste';opEl('op-estoque-qtd-label').textContent=ajuste?'Quantidade total contada':'Unidades a movimentar';opEl('op-estoque-qtd').min=ajuste?'0':'1'; };
opEl('op-filtro-estoque').onchange=()=>opCarregarEstoque().catch(e=>mostrarToast(e.message,'erro'));
opEl('op-filtro-categoria').onchange=()=>{opFiltrarProdutosHistorico();opCarregarEstoque().catch(e=>mostrarToast(e.message,'erro'));};
function opAdicionarItem() {
 const linha=document.createElement('div');linha.className='grade-form';linha.style.margin='12px 0';
 linha.innerHTML=`<label class="campo"><span>Produto</span><select class="op-prod" required>${opOpcoes()}</select></label><label class="campo"><span>Unidades recebidas</span><input class="op-qtd" type="number" min="1" step="1" value="1" required></label><label class="campo"><span>Custo por unidade (R$)</span><input class="op-custo" type="number" min="0" step="0.01" value="0" required></label><button class="botao botao--fantasma" type="button">Remover linha</button>`;
 linha.querySelector('button').onclick=()=>{linha.remove();opTotalCompra();};
 linha.querySelector('select').onchange=()=> {const p=opProdutos.find(p=>p.id==linha.querySelector('select').value); if(p)linha.querySelector('.op-custo').value=p.preco_custo;opTotalCompra();};
 linha.oninput=opTotalCompra;opEl('op-compra-itens').append(linha);opTotalCompra();
}
function opTotalCompra() { const total=[...opEl('op-compra-itens').children].reduce((s,l)=>s+Number(l.querySelector('.op-qtd').value)*Number(l.querySelector('.op-custo').value),0);opEl('op-compra-total').textContent=' Total: '+formatarMoeda(total)+' '; }
opEl('op-add-item').onclick=opAdicionarItem;
opEl('op-data-compra').value=new Date().toLocaleDateString('en-CA');
async function opEnviar(form,corpo,limpar) {
 const btn=form.querySelector('[type=submit]');if(btn.disabled)return;btn.disabled=true;
 try {await chamarApi(operacaoUrl,{method:'POST',body:JSON.stringify(corpo)});limpar?.();mostrarToast('Operação registrada');await Promise.all([carregarOperacao(),carregarProdutosPDV(),atualizarAlertaEstoqueBaixo()]);}
 catch(e){mostrarToast(e.message,'erro');}finally{btn.disabled=false;}
}
opEl('op-caixa-form').onsubmit=async e=> {e.preventDefault(); const acao=opEl('op-caixa-acao').value;if(acao==='fechar'&&!await confirmarAcao('Fechar caixa','Confirma o dinheiro contado? O fechamento ficará registrado.'))return;await opEnviar(e.target,{acao,valor:opEl('op-caixa-valor').value,observacao:opEl('op-caixa-obs').value},()=>{opEl('op-caixa-valor').value='';opEl('op-caixa-obs').value='';});};
opEl('op-estoque-form').onsubmit=async e=> {e.preventDefault();if(!await confirmarAcao('Movimentar estoque','Confirma a alteração de estoque deste produto?'))return;await opEnviar(e.target,{acao:'estoque',tipo:opEl('op-estoque-tipo').value,produto_id:opEl('op-estoque-produto').value,quantidade:opEl('op-estoque-qtd').value,observacao:opEl('op-estoque-obs').value},()=>{opEl('op-estoque-qtd').value='';});};
opEl('op-compra-form').onsubmit=async e=> {e.preventDefault();const itens=[...opEl('op-compra-itens').children].map(l=>({produto_id:l.querySelector('.op-prod').value,quantidade:l.querySelector('.op-qtd').value,custo:l.querySelector('.op-custo').value}));await opEnviar(e.target,{acao:'compra',fornecedor:opEl('op-fornecedor').value,data_compra:opEl('op-data-compra').value,documento:opEl('op-documento').value,observacao:opEl('op-compra-obs').value,itens},()=>{e.target.reset();opEl('op-data-compra').value=new Date().toLocaleDateString('en-CA');opEl('op-compra-itens').replaceChildren();});};
document.querySelector('[data-secao="operacao"]').addEventListener('click',()=>carregarOperacao().catch(e=>mostrarToast(e.message,'erro')));
// Uma fila preserva a ordem mesmo se o operador passar vários produtos rapidamente.
let filaLeitura=Promise.resolve();
opEl('leitor-codigo').addEventListener('keydown',e=> {
 if(e.key!=='Enter')return;e.preventDefault();const codigo=e.target.value.trim();e.target.value='';if(!codigo)return;
 filaLeitura=filaLeitura.then(async()=>{
  let p;
  try {p=await chamarApi(operacaoUrl+'?tipo=codigo&codigo='+encodeURIComponent(codigo));}
  catch(err) {if(err.message==='Código não cadastrado')await abrirVinculoCodigo(codigo);else mostrarToast(err.message,'erro');return;}
  if(p.tipo_leitura==='fardo' && (!Number(p.unidades_por_fardo)||!Number(p.preco_fardo))){mostrarToast('Configure quantidade e preço do fardo no produto','erro');return;}
  const idx=PRODUTOS.findIndex(x=>x.id==p.id);if(idx<0)PRODUTOS.push(p);else PRODUTOS[idx]=p;
  adicionarAoCarrinho(p.id,p.tipo_leitura);
 }).catch(err=>mostrarToast(err.message,'erro'));
});
for(const id of ['produto-codigo','produto-codigo-fardo']) opEl(id).addEventListener('keydown',e=>{if(e.key==='Enter')e.preventDefault();});
document.querySelector('[data-secao="vender"]').addEventListener('click',()=>opEl('leitor-codigo').focus());
