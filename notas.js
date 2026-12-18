// ================= Notas e Reembolso =================
// Foto da nota (com modo scanner), quem pagou e o PDF para pedir o reembolso. Guardado em /api/notas, só com a senha.
// O centro de custo completo é do app Visão: aqui fica só a obra de cada nota, e a planilha (CSV) leva os dados para lá.
// Sem sinal na obra: a nota fica guardada neste aparelho e sobe sozinha quando a internet volta.
const N_CENTROS = ['Obra Amaggi', 'Margareth', 'Bonfim Engenharia', 'Pessoal'];
const N_CATS = ['Material', 'Ferramenta', 'EPI', 'Combustível', 'Alimentação', 'Hospedagem', 'Frete', 'Serviço', 'Outros'];
const N_EMPRESAS = ['Neto Lara', 'Bonfim Engenharia'];
const N_FORMAS = ['Pix', 'Cartão de crédito', 'Cartão de débito', 'Dinheiro', 'Boleto'];
let NOTAS = null, NCFG = null, notasErro = '', notasAba = 'lista', notasMes = 'tudo', notasBusca = '', notasObra = '', notaNova = null, NPEND = [];
const obraDe = (n) => n.centro || 'Sem obra';
const daObraSel = (l) => (notasObra ? l.filter((n) => obraDe(n) === notasObra) : l);
const ddmm = (d) => (d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '');
const dmy = (d) => (d ? d.split('-').reverse().join('/') : '');

// ---------- nuvem ----------
async function nApi(metodo, qs = '', corpo, cab = {}) {
  const h = { ...cab }; let body = corpo; if (SENHA) h['x-senha'] = SENHA;
  if (!CAN_EDIT && (qs === '?acao=foto' || (metodo === 'PUT' && corpo && corpo.nota))) h['x-rapida'] = '1';   // lançar não pede senha
  if (corpo !== undefined && !(corpo instanceof Blob)) { h['Content-Type'] = 'application/json'; body = JSON.stringify(corpo); }
  const r = await fetch('/api/notas' + qs, { method: metodo, headers: h, body, cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.erro || 'Erro ' + r.status); e.status = r.status; throw e; }
  return j;
}
async function carregarNotas() {
  try {
    const j = await nApi('GET'); NOTAS = j.notas || [];
    NCFG = { centros: N_CENTROS, categorias: N_CATS, empresas: N_EMPRESAS, ...(j.cfg || {}) };
    if (!NCFG.margareth) { NCFG.margareth = 1; if (!NCFG.centros.includes('Margareth')) NCFG.centros = [...NCFG.centros.slice(0, 1), 'Margareth', ...NCFG.centros.slice(1)]; if (CAN_EDIT && j.cfg) salvarCfg(); }
    ['centros', 'categorias', 'empresas'].forEach((k) => { if (!NCFG[k] || !NCFG[k].length) NCFG[k] = { centros: N_CENTROS, categorias: N_CATS, empresas: N_EMPRESAS }[k]; });
    notasErro = ''; await lerPend(); enviarPend();
  } catch (e) { notasErro = e.message; if (e.status === 401 && typeof notasSaiu === 'function') notasSaiu(); }
  if (location.hash === '#/s/notas' || location.hash === '#/s/meta') rerenderNotas(); else if (!CUR && (location.hash === '' || location.hash === '#/')) showHub();
}
const rerenderNotas = () => { const a = document.activeElement; if (a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName) && $('sec').contains(a) && a.id !== 'nBusca') return; if (location.hash === '#/s/notas') showSec('notas'); else if (location.hash === '#/s/meta') showSec('meta'); };
const salvarCfg = () => nApi('PUT', '', { cfg: NCFG }).catch((e) => toast('Não salvou a lista: ' + e.message));
async function salvarNota(n) {
  const j = await nApi('PUT', '', { nota: n }); guardarRecente(n); if (!NOTAS || !j.nota) return n; const i = NOTAS.findIndex((x) => x.id === n.id);
  if (i >= 0) NOTAS[i] = j.nota; else NOTAS.push(j.nota); return j.nota;
}
// as últimas lançadas por este aparelho (para conferir sem precisar da senha)
const lerRecentes = () => { try { return JSON.parse(localStorage.getItem('notas-recentes')) || []; } catch { return []; } };
function guardarRecente(n) { try { localStorage.setItem('notas-recentes', JSON.stringify([{ id: n.id, data: n.data, fornecedor: n.fornecedor, desc: n.desc, valor: n.valor, pagoPor: n.pagoPor, centro: n.centro }, ...lerRecentes().filter((x) => x.id !== n.id)].slice(0, 8))); } catch {} }
const cfgPadrao = () => (NCFG = NCFG || { centros: [...N_CENTROS], categorias: [...N_CATS], empresas: [...N_EMPRESAS] });
async function enviarFoto(blob) { return (await nApi('POST', '?acao=foto', new Blob([blob], { type: 'application/octet-stream' }), { 'x-tipo': blob.type, 'Content-Type': 'application/octet-stream' })).foto; }
const FOTOS_ABERTAS = new Map();
async function urlFoto(id) {
  if (FOTOS_ABERTAS.has(id)) return FOTOS_ABERTAS.get(id);
  const r = await fetch('/api/notas?foto=' + encodeURIComponent(id), { headers: { 'x-senha': SENHA } }); if (!r.ok) throw new Error('Não consegui abrir a foto');
  const u = URL.createObjectURL(await r.blob()); FOTOS_ABERTAS.set(id, u); return u;
}

// ---------- fila do aparelho (sem internet) ----------
const nBanco = () => new Promise((ok, no) => { const r = indexedDB.open('notas-pendentes', 1); r.onupgradeneeded = () => r.result.createObjectStore('fila', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function nFila(modo, fn) { const b = await nBanco(); return new Promise((ok, no) => { const t = b.transaction('fila', modo), r = fn(t.objectStore('fila')); t.oncomplete = () => { b.close(); ok(r && r.result); }; t.onerror = () => { b.close(); no(t.error); }; }); }
async function lerPend() { try { NPEND = (await nFila('readonly', (s) => s.getAll())) || []; } catch { NPEND = []; } }
let enviando = false;
async function enviarPend() {
  if (enviando || !NPEND.length || !navigator.onLine) return; enviando = true; let n = 0;
  for (const p of [...NPEND]) {
    try {
      while (p.novas.length) { const f = await enviarFoto(p.novas[0]); p.nota.fotos.push(f); p.novas.shift(); await nFila('readwrite', (s) => s.put(p)); }
      await salvarNota(p.nota); await nFila('readwrite', (s) => s.delete(p.id)); n++;
    } catch (e) { if (e.status && e.status !== 429 && e.status < 500) toast('Nota pendente: ' + e.message); break; }
  }
  enviando = false; await lerPend(); if (n) { toast(n === 1 ? 'Nota enviada para a nuvem' : n + ' notas enviadas para a nuvem'); rerenderNotas(); }
}
addEventListener('online', () => enviarPend()); setInterval(() => { if (NPEND.length) enviarPend(); }, 30000);
async function limparNotasDoAparelho() { NOTAS = null; NCFG = null; notasErro = ''; FOTOS_ABERTAS.forEach((u) => URL.revokeObjectURL(u)); FOTOS_ABERTAS.clear(); }

// ---------- contas ----------
const todasNotas = () => [...NPEND.map((p) => ({ ...p.nota, pendente: true })), ...(NOTAS || []).filter((n) => !NPEND.some((p) => p.id === n.id))];
const situacao = (n) => n.pagoPor === 'empresa' ? 'empresa' : n.recebidoEm ? 'recebido' : 'pedir';
const SIT = { empresa: ['Empresa pagou', 'ok'], pedir: ['A pedir', 'bad'], recebido: ['Já recebi', 'ok'] };
const somaN = (l) => l.reduce((s, n) => s + (+n.valor || 0), 0);
// Recebido por conta (26/11/2026): reembolso parcial que não quita notas certas; abate do total "A pedir" (todas as obras).
// Quando todas as notas forem marcadas "Já recebi", os recebidos por conta se apagam (a conta fechou).
const recebidos = () => (NCFG && Array.isArray(NCFG.recebidos) ? NCFG.recebidos : []);
const somaRec = () => recebidos().reduce((s, r) => s + (+r.valor || 0), 0);
const falta = (aPedir) => Math.max(0, Math.round((somaN(aPedir) - somaRec()) * 100) / 100);
function resumoNotasHub() {
  if (!NOTAS) { if (!notasErro) carregarNotas(); return notasErro ? '⚠️ ' + notasErro : 'Carregando…'; }
  const ab = todasNotas().filter((n) => ['pedir', 'pedido'].includes(situacao(n)));
  return `${todasNotas().length} nota(s) · a receber ${BRL(somaN(ab))}` + (NPEND.length ? ` · 📵 ${NPEND.length} a enviar` : '');
}
const notaDaMissao = (id) => (NOTAS ? todasNotas().find((n) => n.missao === id) : null);
function abrirNotaDaMissao(i) { const n = notaDaMissao(i.id); notaNova = n ? { ...n } : { missao: i.id, desc: i.text }; if (!n) notaNova.nova = true; location.hash = '#/s/notas'; }

// ---------- tela ----------
function renderNotas(b) {
  if (!CAN_EDIT) return renderRapida(b);
  if (!NOTAS) { botoesFoto(b); avisoPend(b); b.append(el('div', { class: 'empty' }, notasErro ? '⚠️ ' + notasErro : 'Carregando as notas…')); if (!notasErro) carregarNotas(); else b.append(el('button', { onclick: () => { notasErro = ''; carregarNotas(); rerenderNotas(); } }, 'Tentar de novo')); return; }
  if (notaNova) { const n = notaNova; notaNova = null; setTimeout(() => formNota(n), 30); }
  const abas = [['lista', '🧾 Notas'], ['reembolso', '💸 Reembolso']];
  botoesFoto(b); b.append(el('div', { class: 'nTopo' }, el('div', { class: 'nAbas' }, ...abas.map(([k, n]) => el('button', { class: k === notasAba ? 'on' : '', onclick: () => { notasAba = k; showSec('notas'); } }, n)))));
  avisoPend(b);
  ({ lista: abaLista, reembolso: abaReembolso })[notasAba](b);
}
// um toque e já abre a câmera
function botoesFoto(b) {
  const cam = el('input', { type: 'file', accept: 'image/*', capture: 'environment' }), gal = el('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true });
  cam.onchange = () => { const a = [...cam.files]; cam.value = ''; if (a.length) formNota({ nova: true }, a); }; gal.onchange = () => { const a = [...gal.files]; gal.value = ''; if (a.length) formNota({ nova: true }, a); };
  const aoVivo = async () => { const c = await cameraAoVivo(() => cam.click()); if (c) formNota({ nova: true }, [c]); };
  b.append(el('div', { class: 'nRapida' }, el('button', { class: 'pri nGrande', onclick: aoVivo }, '📷 Fotografar nota ou boleto'), el('div', { class: 'nAcoes' }, el('button', { onclick: () => cam.click() }, '📱 Câmera do celular'), el('button', { onclick: () => gal.click() }, '🖼️ Galeria ou PDF'), el('button', { onclick: () => formNota({ nova: true }) }, '✍️ Sem foto')), cam, gal));
}
function avisoPend(b) { if (NPEND.length) b.append(el('div', { class: 'aviso' }, el('span', {}, `📵 ${NPEND.length} nota(s) guardada(s) neste aparelho, esperando internet.`), el('button', { onclick: () => enviarPend() }, 'Enviar agora'))); }
// sem senha: lança na hora; para ver tudo, pedir reembolso ou mudar, entra uma vez neste aparelho
function renderRapida(b) {
  cfgPadrao(); if (notaNova) { const n = notaNova; notaNova = null; setTimeout(() => formNota(n), 30); }
  botoesFoto(b); avisoPend(b); if (!renderRapida.leu) { renderRapida.leu = true; lerPend().then(() => { if (NPEND.length) { enviarPend(); rerenderNotas(); } }); }
  const l = lerRecentes(); if (l.length) b.append(el('h4', {}, 'Últimas deste aparelho'), ...l.map((n) => el('div', { class: 'item nLinha' }, el('span', { class: 'nIc' }, '🧾'), el('span', { class: 'txt' }, el('b', {}, n.fornecedor || n.desc || 'Nota'), el('small', {}, [ddmm(n.data), n.centro, n.pagoPor === 'meu' ? 'meu bolso' : 'empresa pagou'].filter(Boolean).join(' · '))), el('b', { class: 'valor' }, BRL(n.valor)))));
  b.append(el('div', { class: 'nAcoes', style: 'margin-top:18px' }, el('button', { onclick: () => login() }, '🔒 Ver todas e pedir reembolso'), el('small', {}, 'Pede a senha uma vez só neste aparelho.')));
}
const kpi = (t, v, c) => el('div', { class: 'kpi ' + (c || '') }, el('small', {}, t), el('b', {}, v));
function navMes(b) {
  const ir = (d) => { notasMes = somaMes(notasMes, d); showSec('notas'); }, tudo = notasMes === 'tudo', agora = new Date().toISOString().slice(0, 7);
  b.append(el('div', { class: 'mesNav' }, tudo ? null : el('button', { onclick: () => ir(-1), 'aria-label': 'Mês anterior' }, '‹'), el('h3', {}, tudo ? 'Todos os meses' : nomeMes(notasMes)), tudo ? null : el('button', { onclick: () => ir(1), 'aria-label': 'Próximo mês' }, '›'),
    el('button', { class: 'mini', onclick: () => { notasMes = tudo ? agora : 'tudo'; showSec('notas'); } }, tudo ? 'Ver por mês' : 'Ver tudo')));
}
const noMes = (l) => notasMes === 'tudo' ? l : l.filter((n) => (n.data || '').startsWith(notasMes));
function linhaNota(n, extra) {
  const [st, c] = SIT[situacao(n)];
  return el('div', { class: 'item nLinha', onclick: (e) => { if (e.target.closest('input,button')) return; formNota(n); } }, extra || null,
    el('span', { class: 'nIc' }, (n.fotos || []).length ? '🧾' : '▫️'),
    el('span', { class: 'txt' }, el('b', {}, n.fornecedor || n.desc || 'Sem fornecedor'), el('small', {}, [ddmm(n.data), n.fornecedor && n.desc, n.centro].filter(Boolean).join(' · '))),
    el('span', { class: 'nSit ' + c }, n.pendente ? '📵 a enviar' : st + (n.recebidoEm ? ' ' + ddmm(n.recebidoEm) : n.pedidoEm && n.pagoPor === 'meu' ? ' ' + ddmm(n.pedidoEm) : '')),
    el('b', { class: 'valor' }, BRL(n.valor)));
}
// Reembolso é para pedir todo mês: nota do meu bolso parada há mais de 30 dias (ou de mês passado) acende o aviso.
function avisoReembolso(b, comBotao) {
  const hoje = hojeIso(), mesAtual = hoje.slice(0, 7), dias = (d) => Math.round((new Date(hoje + 'T12:00') - new Date(d + 'T12:00')) / 864e5);
  const ab = todasNotas().filter((n) => n.pagoPor === 'meu' && !n.pendente && situacao(n) === 'pedir' && n.data), velhas = ab.filter((n) => n.data.slice(0, 7) < mesAtual || dias(n.data) > 30);
  if (!velhas.length) return;
  const mais = ab.reduce((a, n) => (n.data < a ? n.data : a), ab[0].data);
  b.append(el('div', { class: 'nLembra' }, el('span', {}, el('b', {}, `⏰ ${ab.length} nota${ab.length > 1 ? 's' : ''} do seu bolso esperando reembolso: ${BRL(somaN(ab))}.`), ` A mais antiga é de ${dmy(mais)}, há ${dias(mais)} dias. O certo é pedir todo mês, sem deixar acumular.`),
    comBotao ? el('button', { class: 'pri', onclick: () => { notasAba = 'reembolso'; showSec('notas'); } }, '💸 Pedir agora') : null));
}
function abaLista(b) {
  notasMes = 'tudo'; avisoReembolso(b, true);
  const obras = [...new Set([...NCFG.centros, ...todasNotas().map(obraDe)])].filter((o) => todasNotas().some((n) => obraDe(n) === o));
  if (notasObra && !obras.includes(notasObra)) notasObra = '';
  if (obras.length > 1) b.append(el('div', { class: 'nObras' }, ...['', ...obras].map((o) => el('button', { class: o === notasObra ? 'on' : '', onclick: () => { notasObra = o; showSec('notas'); } }, o || 'Todas as obras'))));
  const doMes = daObraSel(noMes(todasNotas())), meu = doMes.filter((n) => n.pagoPor === 'meu'), emp = doMes.filter((n) => n.pagoPor === 'empresa'), rec = daObraSel(todasNotas()).filter((n) => ['pedir', 'pedido'].includes(situacao(n)));
  b.append(el('div', { class: 'kpis' }, kpi('Do meu bolso', BRL(somaN(meu)), meu.length ? 'warn' : ''), kpi('Empresa pagou', BRL(somaN(emp))), kpi('Falta me pagarem', BRL(notasObra ? somaN(rec) : falta(rec)), rec.length ? 'bad' : 'ok')));
  if (!notasObra && somaRec()) b.append(el('small', { class: 'nRecNota' }, `Já descontado o recebido por conta: ${BRL(somaRec())}.`));
  btnApagarAntigas(b);
  const bus = el('input', { id: 'nBusca', placeholder: 'Buscar por fornecedor, item, valor…', value: notasBusca, oninput: (e) => { notasBusca = e.target.value; pinta(); } });
  const caixa = el('div', {}); let visiveis = [];
  const quem = el('select', { class: 'nQuemSel', 'aria-label': 'Quais notas' }, el('option', { value: 'todas' }, 'Tudo, separado'), el('option', { value: 'meu' }, 'Só o que eu paguei'), el('option', { value: 'empresa' }, 'Só o que a empresa pagou'));
  const env = el('button', { class: 'pri nEnviar', onclick: () => enviarRelatorio(visiveis, quem.value, env) }, '📤 Enviar em PDF'), envJ = el('button', { class: 'nEnviar', onclick: () => enviarRelatorio(visiveis, quem.value, envJ, true) }, '🖼️ Enviar em imagens (JPG)');
  b.append(el('div', { class: 'nRelat' }, env, envJ, quem), el('div', { class: 'newRow' }, bus), caixa);
  const pinta = () => {
    const q = notasBusca.trim().toLowerCase(), l = visiveis = (q ? daObraSel(todasNotas()) : doMes).filter((n) => !q || [n.fornecedor, n.desc, n.categoria, n.centro, n.obs, n.cnpj, n.numero, String(n.valor).replace('.', ','), dmy(n.data)].join(' ').toLowerCase().includes(q)).sort((x, y) => (y.data || '').localeCompare(x.data || '') || y.criado - x.criado);
    caixa.replaceChildren(...(l.length ? l.map((n) => linhaNota(n)) : [el('div', { class: 'empty' }, q ? 'Nada encontrado.' : notasObra ? `Nenhuma nota de ${notasObra}.` : 'Nenhuma nota ainda. Toque em "Fotografar" para lançar.')]));
  }; pinta();
}
function abaReembolso(b) {
  const l = todasNotas().filter((n) => n.pagoPor === 'meu' && !n.pendente), ab = l.filter((n) => situacao(n) === 'pedir'), rc = l.filter((n) => situacao(n) === 'recebido');
  avisoReembolso(b, false);
  btnApagarAntigas(b);
  const rcb = recebidos();
  b.append(el('div', { class: 'kpis' }, kpi('A pedir', BRL(somaN(ab)), ab.length ? 'bad' : 'ok'), ...(rcb.length ? [kpi('Recebido por conta', '− ' + BRL(somaRec()), 'ok'), kpi('Falta receber', BRL(falta(ab)), falta(ab) ? 'bad' : 'ok')] : [kpi('Já recebi', BRL(somaN(rc)), 'ok')])));
  // 01/12/2026: um botão só, no topo, para mandar o pedido de reembolso de tudo o que está a pedir (mais nova primeiro, com o recebido descontado)
  if (ab.length) { const bP = el('button', { class: 'pri nEnviar', onclick: async () => { bP.disabled = true; try { await enviarPdf(aPedirMeu(), ''); } finally { bP.disabled = false; } } }, `📤 Mandar o pedido de reembolso em PDF (${BRL(falta(ab))})`),
    bJ = el('button', { class: 'nEnviar', onclick: async () => { bJ.disabled = true; try { await enviarPdf(aPedirMeu(), '', true); } finally { bJ.disabled = false; } } }, '🖼️ Em imagens (JPG)');
    b.append(el('div', { class: 'nRelat' }, bP, bJ)); }
  const pa = rcb.length ? planoAbate(0) : null;
  b.append(el('div', { class: 'nRec' }, el('h4', {}, 'Recebido por conta' + (rcb.length ? ` (${rcb.length})` : '')),
    ...rcb.map((r) => el('div', { class: 'item nLinha' }, el('span', { class: 'nIc' }, '💵'), el('span', { style: 'flex:1' }, `${dmy(r.data)} · ${BRL(r.valor)}${r.obs ? ' · ' + r.obs : ''}`),
      el('button', { onclick: () => { if (!confirm(`Apagar o recebimento de ${BRL(r.valor)} de ${dmy(r.data)}?`)) return; NCFG.recebidos = rcb.filter((x) => x.id !== r.id); salvarCfg(); showSec('notas'); } }, 'Apagar'))),
    pa && pa.quita.length ? el('button', { class: 'pri', onclick: (ev) => abaterRecebidos(ev.currentTarget) }, `✅ Abater os ${BRL(somaRec())} das mais antigas: quita ${pa.quita.length} nota(s) de ${ddmm(pa.quita[0].data)} a ${ddmm(pa.quita[pa.quita.length - 1].data)}`) : null,
    el('button', { class: pa && pa.quita.length ? '' : 'pri', onclick: () => formAbater() }, '💵 Recebi um valor: abater das mais antigas'),
    todasNotas().some((n) => !n.pendente && n.data && n.data < '2026-12-14') ? el('button', { onclick: (ev) => fecharPagas(ev.currentTarget) }, '📦 Notas pagas: baixar para o Visão e apagar daqui') : null,
    PAGAS_PRONTAS ? el('button', { class: 'pri', style: 'background:#b3261e;color:#fff', onclick: (ev) => apagarPagas(ev.currentTarget) }, `🗑️ Apagar as ${PAGAS_PRONTAS.l.length} notas agora (antes de ${dmy(PAGAS_PRONTAS.corte)}; o arquivo já foi baixado)`) : null,
    PAGAS_PRONTAS && PAGAS_PRONTAS.erro ? el('div', { class: 'empty', style: 'color:#ff8a80' }, 'Último erro ao apagar: ' + PAGAS_PRONTAS.erro) : null));
  const grupo = (titulo, lista, acoes) => {
    b.append(el('h4', {}, `${titulo} (${lista.length})`)); if (!lista.length) { b.append(el('div', { class: 'empty' }, 'Nada aqui.')); return; }
    const chave = (n) => `${n.empresa || 'Sem empresa'} · ${obraDe(n)}`;
    [...new Set(lista.map(chave))].sort().forEach((e) => {
      const g = lista.filter((n) => chave(n) === e).sort(maisNova), sel = new Set(g.map((n) => n.id)), tot = el('b', {}, BRL(somaN(g)));
      const marca = (n) => el('input', { type: 'checkbox', checked: true, 'aria-label': 'Incluir', onchange: (ev) => { ev.target.checked ? sel.add(n.id) : sel.delete(n.id); tot.textContent = BRL(somaN(g.filter((x) => sel.has(x.id)))); } });
      const pegar = () => { const x = g.filter((n) => sel.has(n.id)); if (!x.length) toast('Marque pelo menos uma nota'); return x; };
      b.append(el('div', { class: 'nGrupo' }, el('div', { class: 'nGrupoT' }, el('span', {}, e), tot), ...g.map((n) => linhaNota(n, marca(n))), el('div', { class: 'nAcoes' }, ...acoes.map(([txt, fn, pri]) => { const bt = el('button', { class: pri ? 'pri' : '', onclick: async () => { const x = pegar(); if (!x.length) return; bt.disabled = true; try { await fn(x, e); } finally { bt.disabled = false; } } }, txt); return bt; }))));
    });
  };
  grupo('A pedir', ab, [['📤 PDF', (x, e) => enviarPdf(x, e), 1], ['🖼️ JPG', (x, e) => enviarPdf(x, e, true), 1], ['✅ Já recebi', (x) => marcar(x, 'recebidoEm')]]);
  if (rc.length) grupo('Já recebi', rc.sort((x, y) => y.recebidoEm.localeCompare(x.recebidoEm)).slice(0, 30), [['Voltar para a pedir', (x) => marcar(x, 'recebidoEm', '')], ['📤 PDF', (x, e) => enviarPdf(x, e)]]);
}
// Zerar (17/12/2026, Rodrigo: "elas foram pagas, vamos zerar e deixar apenas as notas do dia 17/12/26 em diante"):
// toda nota do meu bolso "A pedir" com data ANTES do corte passa para "Já recebi" (hoje). Nada é apagado.
// O recebido por conta também zera, porque pertencia a essas notas já quitadas.
/* Corte mudou para 14/12/2026 em 18/12 (Rodrigo: "deixar as notas do dia 14/12/26 em diante"; as antigas já foram para o Visão pelo backup do Drive).
   Notas pagas (17/12/2026, Rodrigo: "apagar as notas que já foram pagas, deixar só a partir de 17/12/26, que agora será um novo
   controle; enviar as pagas para a aba Notas do Visão"). Primeiro baixa UM arquivo com as notas e as fotos (o Visão importa pela
   pasta da obra), e só depois de baixado pergunta se apaga. Sem o arquivo baixado, nada é apagado. */
const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
let PAGAS_PRONTAS = null;
/* 18/12/2026 (Rodrigo: "apague, deixe só do dia 14 em diante"): as notas antes de 14/12/2026 já estão no Visão e no arquivo
   notas-pagas-ate-2026-12-14.json. Botão direto, sem janelinha: o 1º toque pede confirmação, o 2º apaga. */
const CORTE_VISAO = '2026-12-14';
function btnApagarAntigas(b) {
  const l = (NOTAS || []).filter((n) => n.data && n.data < CORTE_VISAO); if (!l.length) return;
  const bt = el('button', { class: 'pri', style: 'background:#b3261e;color:#fff;margin:8px 0', onclick: () => {
    if (!bt.dataset.ok) { bt.dataset.ok = '1'; bt.textContent = `⚠️ Toque de novo para apagar as ${l.length} notas (já estão no Visão)`; return; }
    PAGAS_PRONTAS = { l, corte: CORTE_VISAO }; apagarPagas(bt);
  } }, `🗑️ Apagar as ${l.length} notas de antes de ${dmy(CORTE_VISAO)} (já estão no Visão)`);
  b.append(bt);
}
async function apagarPagas(bt) {
  // 18/12/2026: tenta 3 vezes cada nota, segue para a próxima se falhar e mostra o erro na página; o que sobrar continua no botão.
  const { l, corte } = PAGAS_PRONTAS; bt.disabled = true; let ok = 0; const falhas = []; let erro = '';
  for (const n of l) {
    bt.textContent = `Apagando… ${ok + falhas.length + 1}/${l.length}`; let feito = false;
    for (let t = 0; t < 3 && !feito; t++) {
      try { await nApi('DELETE', '?id=' + encodeURIComponent(n.id)); feito = true; }
      catch (e) { if (e.status === 404) feito = true; else { erro = e.message; await new Promise((r) => setTimeout(r, 1500)); } }
    }
    if (feito) { NOTAS = NOTAS.filter((x) => x.id !== n.id); ok++; } else falhas.push(n);
  }
  if (!falhas.length && recebidos().length) { NCFG.recebidos = []; await salvarCfg(); }
  PAGAS_PRONTAS = falhas.length ? { l: falhas, corte, erro } : null;
  toast(falhas.length ? `${ok} apagada(s); ${falhas.length} não saíram (${erro}). Toque de novo no botão vermelho.` : `${ok} nota(s) apagada(s). Ficam só as de ${dmy(corte)} em diante.`); showSec('notas');
}
async function fecharPagas(bt) {
  const r = prompt('Notas com data ANTES de (dd/mm/aaaa) vão para o Visão e saem daqui:', '14/12/2026'); if (r == null) return;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(r.trim()); if (!m) { toast('Data inválida. Use dd/mm/aaaa'); return; }
  const corte = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const l = (NOTAS || []).filter((n) => n.data && n.data < corte), fica = todasNotas().length - l.length;
  if (!l.length) { toast(`Nenhuma nota antes de ${dmy(corte)}`); return; }
  if (!confirm(`${l.length} nota(s) de antes de ${dmy(corte)}, ${BRL(somaN(l))}.\n1) Baixar um arquivo com elas e as fotos (para o Visão).\n2) Depois, perguntar se apaga daqui.\nFicam ${fica} nota(s).`)) return;
  const txt = bt.textContent; bt.disabled = true;
  try {
    const fotos = {}; let i = 0;
    for (const n of l) for (const f of n.fotos || []) {
      bt.textContent = `Baixando fotos… ${++i}`;
      const rf = await fetch('/api/notas?foto=' + encodeURIComponent(f.id), { headers: { 'x-senha': SENHA } }); if (!rf.ok) throw new Error('Não consegui baixar a foto de ' + (n.fornecedor || dmy(n.data)));
      const bl = await rf.blob(); fotos[f.id] = { tipo: bl.type || f.tipo, base64: await b64(bl) };
    }
    const arq = { fonte: 'Produtividade · Notas e Reembolso', gerado: new Date().toISOString(), antesDe: corte, notas: l, fotos };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(arq)], { type: 'application/json' }));
    a.download = `notas-pagas-ate-${corte}.json`; document.body.append(a); a.click(); a.remove();
    bt.textContent = txt; bt.disabled = false;
    // 18/12/2026: o confirm() logo depois do download voltava como Cancelar no Chrome ("Nada apagado").
    // Agora aparece um botão vermelho na própria página para apagar.
    PAGAS_PRONTAS = { l, corte, fotos: Object.keys(fotos).length };
    toast(`Arquivo baixado (${l.length} notas). Agora toque em "🗑️ Apagar as ${l.length} notas agora".`);
  } catch (e) { toast(e.message); } finally { bt.disabled = false; bt.textContent = txt; showSec('notas'); }
}
async function zerarAte(bt) {
  const r = prompt('Zerar as notas com data ANTES de (dd/mm/aaaa):', '17/12/2026'); if (r == null) return;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(r.trim()); if (!m) { toast('Data inválida. Use dd/mm/aaaa'); return; }
  const corte = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const l = todasNotas().filter((n) => n.pagoPor === 'meu' && !n.pendente && situacao(n) === 'pedir' && n.data < corte), fica = todasNotas().filter((n) => n.pagoPor === 'meu' && !n.pendente && situacao(n) === 'pedir' && n.data >= corte);
  if (!l.length) { toast(`Nenhuma nota a pedir antes de ${dmy(corte)}`); return; }
  if (!confirm(`Marcar ${l.length} nota(s) de antes de ${dmy(corte)}, ${BRL(somaN(l))}, como "Já recebi"?${recebidos().length ? `\nO recebido por conta (${BRL(somaRec())}) também zera.` : ''}\nContinuam "A pedir": ${fica.length} nota(s), ${BRL(somaN(fica))}.\nNada é apagado.`)) return;
  if (bt) { bt.disabled = true; bt.textContent = 'Zerando…'; }
  const quando = hojeIso(); let ok = 0;
  for (const n of l) { try { await salvarNota({ ...n, recebidoEm: quando }); ok++; } catch (e) { toast('Não salvou: ' + e.message); break; } }
  if (ok === l.length && recebidos().length) { NCFG.recebidos = []; salvarCfg(); }
  toast(`${ok} nota(s) zerada(s). A pedir agora: só de ${dmy(corte)} em diante.`); showSec('notas');
}
async function marcar(l, campo, val) {
  const v = val === undefined ? hojeIso() : val; let ok = 0;
  for (const n of l) { try { await salvarNota({ ...n, [campo]: v }); ok++; } catch (e) { toast('Não salvou: ' + e.message); break; } }
  // tudo quitado: o recebido por conta já está dentro, some
  if (campo === 'recebidoEm' && v && recebidos().length && !todasNotas().some((n) => n.pagoPor === 'meu' && !n.pendente && situacao(n) === 'pedir')) { NCFG.recebidos = []; salvarCfg(); }
  if (ok) toast(ok === 1 ? '1 nota atualizada' : ok + ' notas atualizadas'); showSec('notas');
}
// Recebi um valor (01/12/2026): abate das notas mais antigas do meu bolso. A nota que o valor cobre inteira vira "Já recebi";
// a sobra fica como recebido por conta e desconta da próxima. As mais novas continuam "A pedir" e vão no PDF para o WhatsApp.
// O recebido por conta que já existia entra junto no abatimento.
const aPedirMeu = () => todasNotas().filter((n) => n.pagoPor === 'meu' && !n.pendente && situacao(n) === 'pedir').sort((x, y) => (x.data || '').localeCompare(y.data || '') || x.criado - y.criado);
const r2 = (v) => Math.round(v * 100) / 100;
const maisNova = (x, y) => (y.data || '').localeCompare(x.data || '') || (y.criado || 0) - (x.criado || 0);   // listas e PDF: da mais recente à mais antiga
// Recebido por conta já lançado (o jeito antigo só descontava do total): abate das notas mais antigas, como o "Recebi um valor"
async function abaterRecebidos(bt) {
  const p = planoAbate(0), total = somaRec(), quando = recebidos().reduce((a, r) => (r.data > a ? r.data : a), '') || hojeIso();
  if (!p.quita.length || !confirm(`Quitar ${p.quita.length} nota(s) mais antiga(s), ${BRL(somaN(p.quita))}, com os ${BRL(total)} recebidos por conta?\nElas passam para "Já recebi" em ${dmy(quando)}.`)) return;
  bt.disabled = true; bt.textContent = 'Abatendo…'; let ok = 0;
  for (const n of p.quita) { try { await salvarNota({ ...n, recebidoEm: quando }); ok++; } catch (e) { toast('Não salvou: ' + e.message); break; } }
  const sobra = r2(total - somaN(p.quita.slice(0, ok)));
  NCFG.recebidos = sobra > 0.004 ? [{ id: novoId(), data: quando, valor: sobra, obs: `Sobra dos ${BRL(total)} recebidos por conta` }] : [];
  await salvarCfg(); toast(`${ok} nota(s) quitada(s)` + (sobra > 0.004 ? ` · sobra ${BRL(sobra)} para a próxima` : '')); showSec('notas');
}
function planoAbate(valor) {
  const ab = aPedirMeu(), quita = []; let sobra = r2(valor + somaRec());
  for (const n of ab) { if (sobra + 0.004 < (+n.valor || 0)) break; quita.push(n); sobra = r2(sobra - (+n.valor || 0)); }   // para na primeira que não cabe: não pula para as novas
  return { quita, ficam: ab.slice(quita.length), sobra };
}
function formAbater() {
  const fundo = el('div', { id: 'nAbate', class: 'nFundo' }), cx = el('div', { class: 'nCaixa', role: 'dialog', 'aria-label': 'Recebi um valor' }); fundo.append(cx); document.body.append(fundo);
  const fechar = () => { fundo.remove(); removeEventListener('keydown', esc); showSec('notas'); }, esc = (e) => { if (e.key === 'Escape') fechar(); }; addEventListener('keydown', esc);
  let valor = 0, quando = hojeIso(), obs = '';
  const vI = el('input', { inputmode: 'decimal', placeholder: 'Ex.: 1.500,00', oninput: (e) => { valor = lerValor(e.target.value) || 0; pinta(); } });
  const dI = el('input', { type: 'date', value: quando, oninput: (e) => { quando = e.target.value || hojeIso(); pinta(); } });
  const oI = el('input', { placeholder: 'Opcional: Pix do Neto, transferência…', oninput: (e) => { obs = e.target.value; } });
  const prev = el('div', { class: 'nAbPrev' }), rodape = el('div', { class: 'nAbBotoes' });
  const linha = (n, q) => el('div', { class: 'nAbL' + (q ? ' q' : '') }, el('span', {}, `${q ? '✅' : '🧾'} ${ddmm(n.data)} · ${n.desc || n.fornecedor || 'Nota'}`), el('b', {}, BRL(n.valor)));
  const lista = (l, q) => [...l.slice(0, 6).map((n) => linha(n, q)), l.length > 6 ? el('small', {}, `+ ${l.length - 6} nota(s)`) : null];
  const bt = (txt, modo, pri) => el('button', { class: pri ? 'pri' : '', onclick: (e) => aplicar(modo, e.currentTarget) }, txt);
  function pinta() {
    const ab = aPedirMeu();
    if (!(valor > 0)) { prev.replaceChildren(el('small', {}, `A pedir hoje: ${ab.length} nota(s), ${BRL(falta(ab))}. Digite quanto recebeu e eu abato das mais antigas.`)); rodape.replaceChildren(); return; }
    const p = planoAbate(valor), prox = p.ficam[0], faltaFim = r2(Math.max(0, somaN(p.ficam) - p.sobra));
    prev.replaceChildren(
      somaRec() ? el('small', {}, `Somei ${BRL(somaRec())} que já estava recebido por conta: abato ${BRL(valor + somaRec())}.`) : null,
      el('h4', {}, p.quita.length ? `Quita ${p.quita.length} nota(s) mais antiga(s): ${BRL(somaN(p.quita))}` : 'Não cobre a nota mais antiga inteira'), ...lista(p.quita, true),
      p.sobra > 0 && prox ? el('small', { class: 'nAbSobra' }, `Sobram ${BRL(p.sobra)}: abatem da próxima (${ddmm(prox.data)}, ${BRL(prox.valor)}), que fica faltando ${BRL(r2(prox.valor - p.sobra))}.`) : null,
      p.ficam.length ? el('h4', {}, `Ficam a pedir: ${p.ficam.length} nota(s) · falta ${BRL(faltaFim)}`) : el('h4', {}, p.sobra > 0 ? `Tudo quitado e ainda sobram ${BRL(p.sobra)} (ficam guardados como recebido por conta).` : 'Tudo quitado.'),
      ...lista(p.ficam, false));
    rodape.replaceChildren(...(p.ficam.length ? [bt('📤 Abater e montar o PDF do que falta', 'pdf', 1), bt('🖼️ Abater e montar em JPG', 'jpg'), bt('Só abater', '')] : [bt('✅ Abater', '', 1)]));
  }
  async function aplicar(modo, b) {
    const p = planoAbate(valor), recAntes = somaRec(); rodape.querySelectorAll('button').forEach((x) => { x.disabled = true; }); b.textContent = 'Abatendo…';
    let ok = 0; for (const n of p.quita) { try { await salvarNota({ ...n, recebidoEm: quando }); ok++; } catch (e) { toast('Não salvou: ' + e.message); break; } }
    // se parou no meio, a sobra cresce: nada do que recebeu se perde
    const sobra = r2(valor + recAntes - somaN(p.quita.slice(0, ok)));
    NCFG.recebidos = sobra > 0.004 ? [{ id: novoId(), data: quando, valor: sobra, obs: `Sobra dos ${BRL(valor)} recebidos em ${dmy(quando)}${obs.trim() ? ' · ' + obs.trim() : ''}` }] : [];
    await salvarCfg(); toast(ok ? `${ok} nota(s) quitada(s)` : 'Valor guardado como recebido por conta');
    const ficam = aPedirMeu();
    if (!modo || !ficam.length) return fechar();
    b.textContent = modo === 'jpg' ? 'Montando as imagens…' : 'Montando o PDF…'; let arqs;
    const sub = `Recebi ${BRL(valor)} em ${dmy(quando)}, abatido das notas mais antigas  ·  ${ficam.length} nota${ficam.length > 1 ? 's' : ''} em aberto`;
    try { arqs = await pdfNotas({ titulo: 'Pedido de reembolso', sub, secoes: [{ nome: 'Paguei do meu bolso (em aberto)', tipo: 'meu', notas: [...ficam].sort(maisNova) }], arquivo: `reembolso-${hojeIso()}.pdf`, jpg: modo === 'jpg', abate: recebidos() }); }
    catch (e) { toast('Não consegui montar: ' + e.message); return fechar(); }
    const resto = r2(Math.max(0, somaN(ficam) - somaRec()));
    const texto = `Reembolso: recebi ${BRL(valor)} em ${dmy(quando)}, abatido das notas mais antigas` + (ok ? ` (${ok} quitada${ok > 1 ? 's' : ''})` : '') + `. Falta ${BRL(resto)} (${ficam.length} nota${ficam.length > 1 ? 's' : ''}, segue o PDF).`;
    // o celular só abre o WhatsApp num toque novo: por isso o envio fica num botão
    prev.replaceChildren(el('h4', {}, '✅ Abatido.'), el('small', {}, texto));
    const env = el('button', { class: 'pri nEnviar', onclick: async () => { const r = await compartilhar(arqs, texto); if (r === 'baixou') toast('Arquivo baixado. Envie pelo WhatsApp.'); if (r !== 'cancelou') fechar(); } }, '📤 Enviar no WhatsApp');
    rodape.replaceChildren(env, el('button', { onclick: fechar }, 'Fechar'));
  }
  cx.append(el('div', { class: 'nCab' }, el('h3', {}, '💵 Recebi um valor'), el('button', { onclick: fechar, 'aria-label': 'Fechar' }, '✕')),
    el('div', { class: 'nCampos' }, el('label', {}, el('span', {}, 'Quanto recebi (R$)'), vI), el('label', {}, el('span', {}, 'Quando'), dI), el('label', { class: 'nLargo' }, el('span', {}, 'Observação'), oI)), prev, rodape);
  pinta(); setTimeout(() => vI.focus(), 30);
}
// PDF do reembolso: a lista na primeira página e as notas em seguida (cada página é desenhada e vira uma imagem do PDF)
const PW = 1240, PH = 1754;
function paginaPdf() { const c = telaDe(PW, PH), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, PW, PH); return [c, x]; }
async function montarPdf(paginas) {
  const te = new TextEncoder(), partes = [], pos = []; let tam = 0; const poe = (v) => { const b = typeof v === 'string' ? te.encode(v) : v; partes.push(b); tam += b.length; };
  const obj = (n, corpo) => { pos[n] = tam; poe(`${n} 0 obj\n`); (Array.isArray(corpo) ? corpo : [corpo]).forEach(poe); poe('\nendobj\n'); }; poe('%PDF-1.4\n');
  const N = paginas.length; obj(1, '<</Type/Catalog/Pages 2 0 R>>'); obj(2, `<</Type/Pages/Count ${N}/Kids[${paginas.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  for (let i = 0; i < N; i++) {
    const jpg = new Uint8Array(await (await paraJpeg(paginas[i], .82)).arrayBuffer()), a = 3 + i * 3, d = 'q 595 0 0 842 0 0 cm /I Do Q';
    obj(a, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${a + 2} 0 R>>>>/Contents ${a + 1} 0 R>>`); obj(a + 1, `<</Length ${d.length}>>\nstream\n${d}\nendstream`);
    obj(a + 2, [`<</Type/XObject/Subtype/Image/Width ${paginas[i].width}/Height ${paginas[i].height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>\nstream\n`, jpg, '\nendstream']);
  }
  const x0 = tam, T = 3 + N * 3; poe(`xref\n0 ${T}\n0000000000 65535 f \n` + Array.from({ length: T - 1 }, (_, i) => String(pos[i + 1]).padStart(10, '0') + ' 00000 n \n').join('') + `trailer<</Size ${T}/Root 1 0 R>>\nstartxref\n${x0}\n%%EOF`);
  return new Blob(partes, { type: 'application/pdf' });
}
// Relatório em PDF: resumo, uma tabela por "quem pagou" e, depois, a foto de cada nota com o mesmo número da tabela.
async function pdfNotas({ titulo, sub, secoes, arquivo, jpg, abate }) {
  const pags = [], anexos = [], F = (p, s) => `${p} ${s}px system-ui,Arial,sans-serif`, corta = (x, s, w) => { s = String(s || ''); if (x.measureText(s).width <= w) return s; while (s && x.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; };
  const COR = { meu: '#c98a12', empresa: '#159e98' }, todas = secoes.flatMap((s) => s.notas.map((n) => ({ n, s }))); todas.forEach((o, i) => { o.num = i + 1; });
  let c, x, y; const nova = () => { [c, x] = paginaPdf(); pags.push(c); y = 110; }, cabe = (h) => { if (y + h > PH - 90) { nova(); x.fillStyle = '#5c6066'; x.font = F(400, 22); x.fillText(titulo + ' (continuação)', 90, y); y += 50; } };
  nova(); x.fillStyle = '#1f2023'; x.font = F(800, 50); x.fillText(titulo, 90, y + 20); x.font = F(400, 26); x.fillStyle = '#5c6066'; x.fillText(sub, 90, y + 66); y += 120;
  // resumo
  const porObra = [...new Set(secoes.map((s) => s.obra).filter(Boolean))], bx = secoes.length + (porObra.length > 1 ? porObra.length * 40 / 46 + .4 : 0); x.fillStyle = '#f4f2ee'; x.fillRect(90, y, PW - 180, 70 + bx * 46); let yy = y + 50; x.font = F(600, 27);
  secoes.forEach((s) => { x.fillStyle = COR[s.tipo]; x.fillRect(116, yy - 18, 14, 14); x.fillStyle = '#1f2023'; x.fillText(`${s.nome} (${s.notas.length})`, 144, yy); x.textAlign = 'right'; x.fillText(BRL(somaN(s.notas)), PW - 116, yy); x.textAlign = 'left'; yy += 46; });
  if (porObra.length > 1) { x.fillStyle = '#c9c9c9'; x.fillRect(116, yy - 30, PW - 232, 1.5); x.font = F(700, 25); porObra.forEach((o) => { x.fillStyle = '#5c6066'; x.fillText('Total ' + o, 144, yy); x.textAlign = 'right'; x.fillText(BRL(somaN(secoes.filter((s) => s.obra === o).flatMap((s) => s.notas))), PW - 116, yy); x.textAlign = 'left'; yy += 40; }); yy += 18; x.font = F(600, 27); }
  x.fillStyle = '#1f2023'; x.font = F(800, 30); x.fillText('Total', 116, yy + 4); x.textAlign = 'right'; x.fillText(BRL(somaN(secoes.flatMap((s) => s.notas))), PW - 116, yy + 4); x.textAlign = 'left'; y += 110 + Math.round(bx * 46);
  if (abate && abate.length) {   // recebido por conta: total − recebido = falta receber
    const tot = somaN(secoes.flatMap((s) => s.notas)), rec = abate.reduce((s, r) => s + (+r.valor || 0), 0), h = 70 + abate.length * 44 + 56;
    x.fillStyle = '#eef7f1'; x.fillRect(90, y, PW - 180, h); let yr = y + 50; x.font = F(600, 26);
    abate.forEach((r) => { x.fillStyle = '#1f2023'; x.fillText(`Recebido por conta em ${dmy(r.data)}${r.obs ? '  ·  ' + corta(x, r.obs, 420) : ''}`, 116, yr); x.textAlign = 'right'; x.fillText('− ' + BRL(r.valor), PW - 116, yr); x.textAlign = 'left'; yr += 44; });
    x.font = F(800, 30); x.fillStyle = '#b3261e'; x.fillText('Falta receber', 116, yr + 10); x.textAlign = 'right'; x.fillText(BRL(Math.max(0, tot - rec)), PW - 116, yr + 10); x.textAlign = 'left'; y += h + 40;
  }
  // uma tabela por seção
  for (const s of secoes) {
    if (!s.notas.length) continue; cabe(170);
    x.fillStyle = COR[s.tipo]; x.fillRect(90, y, PW - 180, 56); x.fillStyle = '#fff'; x.font = F(800, 28); x.fillText(s.nome.toUpperCase(), 110, y + 38); x.textAlign = 'right'; x.fillText(BRL(somaN(s.notas)), PW - 110, y + 38); x.textAlign = 'left'; y += 96;
    x.fillStyle = '#5c6066'; x.font = F(700, 21); x.fillText('Nº', 90, y); x.fillText('Data', 150, y); x.fillText('O que é  ·  onde comprei', 310, y); x.textAlign = 'right'; x.fillText('Valor', PW - 90, y); x.textAlign = 'left'; y += 18; x.fillStyle = '#222'; x.fillRect(90, y, PW - 180, 2); y += 44;
    for (const o of todas.filter((z) => z.s === s)) {
      cabe(92); const n = o.n; x.fillStyle = '#1f2023'; x.font = F(700, 25); x.fillText(String(o.num), 90, y); x.font = F(400, 24); x.fillText(dmy(n.data), 146, y);
      x.font = F(700, 27); x.fillText(corta(x, n.desc || n.fornecedor || 'Nota', 620), 310, y); x.textAlign = 'right'; x.fillText(BRL(n.valor), PW - 90, y); x.textAlign = 'left';
      x.fillStyle = '#5c6066'; x.font = F(400, 23); x.fillText(corta(x, [n.desc ? n.fornecedor : '', n.centro, (n.fotos || []).length ? '' : 'sem foto'].filter(Boolean).join('  ·  '), 620), 310, y + 32); x.fillStyle = '#e2e2e2'; x.fillRect(90, y + 54, PW - 180, 1.5); y += 92;
    }
    y += 20;
  }
  x.fillStyle = '#9a9da1'; x.font = F(400, 20); x.fillText(`Gerado em ${dmy(hojeIso())}. As fotos das notas vêm nas próximas páginas, com o mesmo número da tabela.`, 90, PH - 60);
  // fotos
  for (const o of todas) for (const f of o.n.fotos || []) {
    try {
      const n = o.n, bl = await (await fetch(await urlFoto(f.id))).blob();
      if (f.tipo === 'application/pdf') { anexos.push(new File([bl], `nota-${o.num}-${(n.fornecedor || 'nota').replace(/[^\w]+/g, '-').slice(0, 24)}.pdf`, { type: 'application/pdf' })); continue; }
      const im = await imagem(bl); [c, x] = paginaPdf(); pags.push(c);
      x.fillStyle = COR[o.s.tipo]; x.fillRect(60, 46, 230, 44); x.fillStyle = '#fff'; x.font = F(800, 22); x.fillText(o.s.tipo === 'meu' ? 'PAGUEI' : 'EMPRESA PAGOU', 76, 76);
      x.fillStyle = '#1f2023'; x.font = F(800, 30); x.fillText(`Nº ${o.num}  ·  ${BRL(n.valor)}`, 310, 78); x.font = F(400, 25); x.fillText(corta(x, [dmy(n.data), n.desc, n.fornecedor, n.centro].filter(Boolean).join('  ·  '), PW - 120), 60, 132);
      const k = Math.min((PW - 120) / im.width, (PH - 220) / im.height); x.drawImage(im, (PW - im.width * k) / 2, 170, im.width * k, im.height * k);
    } catch { toast('Uma foto não abriu e ficou de fora do PDF'); }
  }
  if (jpg) { const base = arquivo.replace(/\.pdf$/, ''), fs = []; for (let i = 0; i < pags.length; i++) fs.push(new File([await paraJpeg(pags[i], .86)], `${base}-${String(i + 1).padStart(2, '0')}.jpg`, { type: 'image/jpeg' })); return [...fs, ...anexos]; }
  return [new File([await montarPdf(pags)], arquivo, { type: 'application/pdf' }), ...anexos];
}
const pdfReembolso = (l, e) => pdfNotas({ titulo: 'Pedido de reembolso', sub: [e !== 'Sem empresa' && e, dmy(hojeIso()), `${l.length} nota${l.length > 1 ? 's' : ''}`].filter(Boolean).join('  ·  '), secoes: [{ nome: 'Paguei do meu bolso', tipo: 'meu', notas: l }], arquivo: `reembolso-${hojeIso()}.pdf` });
// O celular só abre o WhatsApp (navigator.share) logo depois de um toque. Montar o PDF e baixar as fotos demora: quando termina,
// o toque "venceu" e o envio era recusado, virando download (01/12/2026). Agora, nesse caso, aparece um botão para tocar e enviar.
async function compartilhar(arqs, texto) {
  if (!(navigator.canShare && navigator.canShare({ files: arqs }))) { arqs.forEach((a) => baixar(a, a.name)); avisoBaixado(arqs, texto); return 'baixou'; }
  if (navigator.userActivation && !navigator.userActivation.isActive) return tocarParaEnviar(arqs, texto);
  try { await navigator.share({ files: arqs, text: texto }); return 'foi'; }
  catch (x) { if (x.name === 'AbortError') return 'cancelou'; return tocarParaEnviar(arqs, texto); }
}
// No computador o navegador não entrega arquivo ao WhatsApp: o PDF vai para Downloads e esta janela diz onde está,
// copia a mensagem e abre o WhatsApp Web para anexar (01/12/2026; antes só baixava, sem avisar nada).
function avisoBaixado(arqs, texto) {
  const fundo = el('div', { class: 'nFundo nEnvFundo' }), cx = el('div', { class: 'nCaixa nEnvCx', role: 'dialog', 'aria-label': 'Arquivo baixado' }); fundo.append(cx); document.body.append(fundo);
  const fecha = () => fundo.remove();
  const copia = async () => { try { await navigator.clipboard.writeText(texto); toast('Mensagem copiada: cole no WhatsApp'); } catch { prompt('Copie a mensagem:', texto); } };
  cx.append(el('h3', {}, `⬇️ ${arqs.length > 1 ? 'Arquivos baixados' : 'PDF baixado'}`),
    el('small', { class: 'nEnvTxt' }, `Está na pasta Downloads: ${arqs.map((a) => a.name).join(' · ')}`),
    el('small', { class: 'nEnvTxt' }, 'Neste computador o navegador não manda o arquivo direto para o WhatsApp. Abra o WhatsApp, toque no clipe 📎 > Documento e escolha o arquivo. No celular, o botão abre o WhatsApp direto.'),
    el('small', { class: 'nEnvTxt' }, texto),
    el('div', { class: 'nAbBotoes' }, el('button', { class: 'pri', onclick: () => { copia(); window.open('https://web.whatsapp.com/', '_blank', 'noopener'); } }, '💬 Copiar a mensagem e abrir o WhatsApp Web'),
      el('button', { onclick: copia }, '📋 Só copiar a mensagem'), el('button', { onclick: () => arqs.forEach((a) => baixar(a, a.name)) }, '⬇️ Baixar de novo'), el('button', { onclick: fecha }, 'Fechar')));
}
function tocarParaEnviar(arqs, texto) {
  return new Promise((fim) => {
    const fundo = el('div', { class: 'nFundo nEnvFundo' }), cx = el('div', { class: 'nCaixa nEnvCx', role: 'dialog', 'aria-label': 'Enviar' }); fundo.append(cx); document.body.append(fundo);
    const sai = (r) => { fundo.remove(); fim(r); };
    const env = el('button', { class: 'pri nEnviar', onclick: async () => { try { await navigator.share({ files: arqs, text: texto }); sai('foi'); } catch (x) { if (x.name === 'AbortError') return; toast('O celular não deixou enviar: baixei o arquivo'); arqs.forEach((a) => baixar(a, a.name)); sai('baixou'); } } }, '📤 Enviar no WhatsApp');
    cx.append(el('h3', {}, '✅ Pronto para enviar'), el('small', { class: 'nEnvTxt' }, texto), el('small', { class: 'nEnvTxt' }, arqs.map((a) => a.name).join(' · ')),
      el('div', { class: 'nAbBotoes' }, env, el('button', { onclick: () => { arqs.forEach((a) => baixar(a, a.name)); sai('baixou'); } }, '⬇️ Baixar'), el('button', { onclick: () => sai('cancelou') }, 'Fechar')));
  });
}
async function enviarRelatorio(l, quem, bt, jpg) {
  const ord = (z) => [...z].sort((a, b) => (a.data || '').localeCompare(b.data || '') || a.criado - b.criado), obras = [...new Set(l.map(obraDe))].sort((a, b) => NCFG.centros.indexOf(a) - NCFG.centros.indexOf(b)), varias = obras.length > 1;
  const secoes = obras.flatMap((o) => [quem !== 'empresa' && { obra: o, nome: (varias ? o + ' · ' : '') + 'Paguei do meu bolso', tipo: 'meu', notas: ord(l.filter((n) => obraDe(n) === o && n.pagoPor === 'meu')) }, quem !== 'meu' && { obra: o, nome: (varias ? o + ' · ' : '') + 'A empresa pagou', tipo: 'empresa', notas: ord(l.filter((n) => obraDe(n) === o && n.pagoPor === 'empresa')) }]).filter((s) => s && s.notas.length);
  if (!secoes.length) return toast('Nenhuma nota para enviar');
  const per = [notasObra, notasBusca.trim() ? 'Busca: ' + notasBusca.trim() : notasMes === 'tudo' ? 'Todas as notas' : nomeMes(notasMes)].filter(Boolean).join(' · '), n = secoes.reduce((s, x) => s + x.notas.length, 0);
  bt.disabled = true; const t0 = bt.textContent; bt.textContent = jpg ? 'Montando as imagens…' : 'Montando o PDF…';
  try {
    const arqs = await pdfNotas({ titulo: 'Relatório de notas', sub: `${per}  ·  ${n} nota${n > 1 ? 's' : ''}`, jpg, secoes, arquivo: `notas-${notasObra ? notasObra.toLowerCase().replace(/[^\w]+/g, '-') + '-' : ''}${notasMes === 'tudo' ? 'todas' : notasMes}.pdf` });
    const texto = `Notas ${per}: ` + secoes.map((s) => `${s.nome.toLowerCase()} ${BRL(somaN(s.notas))}`).join(', ') + '.';
    const r = await compartilhar(arqs, texto); if (r === 'baixou') toast(jpg ? 'Imagens baixadas. Envie pelo WhatsApp.' : 'PDF baixado. Envie pelo WhatsApp como documento.');
  } catch (e) { toast('Não consegui montar o PDF: ' + e.message); } finally { bt.disabled = false; bt.textContent = t0; }
}
async function enviarPdf(l, e, jpg) {
  toast(jpg ? 'Preparando as imagens…' : 'Preparando o PDF…'); let arqs; l = [...l].sort(maisNova);
  const abate = l.some((n) => situacao(n) === 'pedir') ? recebidos() : [], resto = Math.max(0, somaN(l) - somaN(abate));
  try { arqs = await pdfNotas({ titulo: 'Pedido de reembolso', sub: [e, dmy(hojeIso()), `${l.length} nota${l.length > 1 ? 's' : ''}`].filter(Boolean).join('  ·  '), secoes: [{ nome: 'Paguei do meu bolso', tipo: 'meu', notas: l }], arquivo: `reembolso-${hojeIso()}.pdf`, jpg, abate }); } catch (x) { return toast('Não consegui montar: ' + x.message); }
  await compartilhar(arqs, `Reembolso: ${BRL(somaN(l))} (${l.length} nota${l.length > 1 ? 's' : ''})` + (abate.length ? ` · já recebido por conta ${BRL(somaN(abate))} · falta ${BRL(resto)}` : ''));
}
function novoNaLista(k) { const v = (prompt('Nome:') || '').trim(); if (!v || NCFG[k].includes(v)) return null; NCFG[k] = [...NCFG[k], v]; if (CAN_EDIT) salvarCfg(); if (!$('nForm')) showSec('notas'); return v; }
const baixar = (blob, nome) => { const a = el('a', { href: URL.createObjectURL(blob), download: nome }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
function csv(l) { const q = (s) => '"' + String(s ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"'; const c = ['Data', 'Fornecedor', 'CNPJ', 'Número', 'O que é', 'Categoria', 'Obra', 'Valor', 'Quem pagou', 'Forma', 'Empresa', 'Situação', 'Pedido em', 'Recebido em', 'Observação']; baixar(new Blob(['﻿' + [c, ...[...l].sort((x, y) => x.data.localeCompare(y.data)).map((n) => [dmy(n.data), n.fornecedor, n.cnpj, n.numero, n.desc, n.categoria, n.centro, String(n.valor).replace('.', ','), n.pagoPor === 'meu' ? 'Meu dinheiro' : 'Empresa', n.forma, n.empresa, SIT[situacao(n)][0], dmy(n.pedidoEm), dmy(n.recebidoEm), n.obs])].map((r) => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), `notas-${notasMes}.csv`); }
async function backup() {
  toast('Juntando as fotos…'); const out = [], d64 = (b) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); let falhas = 0;
  for (const n of NOTAS) { const fs = []; for (const f of n.fotos || []) { try { fs.push({ tipo: f.tipo, dados: await d64(await (await fetch(await urlFoto(f.id))).blob()) }); } catch { falhas++; } } out.push({ ...n, arquivos: fs }); }
  baixar(new Blob([JSON.stringify({ feito: new Date().toISOString(), cfg: NCFG, notas: out }, null, 1)], { type: 'application/json' }), `notas-copia-${hojeIso()}.json`); toast(falhas ? `Cópia baixada, ${falhas} foto(s) não abriram` : 'Cópia baixada');
}

// ---------- formulário ----------
const ultimaEscolha = () => { try { return JSON.parse(localStorage.getItem('notas-ultima')) || {}; } catch { return {}; } };
function formNota(n0, arquivos) {
  cfgPadrao(); const nova = !(NOTAS || []).some((x) => x.id === n0.id) && !NPEND.some((x) => x.id === n0.id), ult = [...(NOTAS || [])].sort((x, y) => y.criado - x.criado)[0] || ultimaEscolha();
  const pend = NPEND.find((p) => p.id === n0.id);
  const n = { id: novoId(), data: hojeIso(), fornecedor: '', cnpj: '', numero: '', chave: '', desc: '', valor: '', categoria: 'Material', centro: ult.centro || NCFG.centros[0], pagoPor: 'meu', forma: ult.forma || 'Pix', empresa: ult.empresa || NCFG.empresas[0], obs: '', missao: '', criado: Date.now(), ...n0, fotos: [...(n0.fotos || [])] };
  delete n.nova; delete n.pendente; const novas = pend ? [...pend.novas] : [];
  const fundo = el('div', { id: 'nForm', class: 'nFundo' }), cx = el('div', { class: 'nCaixa', role: 'dialog', 'aria-label': 'Nota' }); fundo.append(cx); document.body.append(fundo);
  const fechar = () => { fundo.remove(); removeEventListener('keydown', esc2); }, esc2 = (e) => { if (e.key === 'Escape' && !$('nScan')) fechar(); }; addEventListener('keydown', esc2);
  const inp = (k, rot, at = {}) => { const i = el('input', { 'data-k': k, value: n[k] ?? '', ...at, oninput: (e) => { n[k] = e.target.value; tocados.add(k); } }); return el('label', {}, el('span', {}, rot), i); };
  const sel = (k, rot, lista, cfgk) => { const s = el('select', { onchange: (e) => { if (e.target.value === '+') { const v = novoNaLista(cfgk); if (v) { n[k] = v; } desenha(); return; } n[k] = e.target.value; } }, ...[...new Set([...lista, n[k]].filter(Boolean))].map((x) => el('option', { value: x, selected: x === n[k] }, x)), cfgk ? el('option', { value: '+' }, '+ Novo…') : null); return el('label', {}, el('span', {}, rot), s); };
  const cam = el('input', { type: 'file', accept: 'image/*', capture: 'environment' }), gal = el('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true });
  const receber = async (arqs) => { let lida = null, codigos = null; for (const f of arqs) { if (f.type === 'application/pdf') { if (f.size > 4 * 1024 * 1024) { toast('PDF maior que 4 MB'); continue; } novas.push(new Blob([await f.arrayBuffer()], { type: 'application/pdf' })); } else { const cod = lerCodigos(f.canvas || f).catch(() => ({})); const r = await scanner(f.canvas ? null : f, f.canvas ? f : null); if (r) { novas.push(r); if (!lida) { lida = r; codigos = cod; } } } } desenha(); if (lida && nova) ler(lida, true, codigos); };
  cam.onchange = () => { const a = [...cam.files]; cam.value = ''; receber(a); }; gal.onchange = () => { const a = [...gal.files]; gal.value = ''; receber(a); };
  let lendo = '', maisAberto = false; const tocados = new Set();
  // preenche só o que a pessoa não mexeu, sem redesenhar (não atrapalha quem está digitando)
  const aplica = (o) => { let q = 0; for (const [k, v] of Object.entries(o || {})) { if (!v || tocados.has(k) || (!['data', 'chave', 'linha', 'vencimento'].includes(k) && n[k])) continue; n[k] = v; q++; const i = cx.querySelector(`[data-k="${k}"]`); if (i) i.value = k === 'valor' ? v.toFixed(2).replace('.', ',') : v; } const bx = cx.querySelector('.nBoletoBox'); if (bx) bx.replaceChildren(...caixaBoleto()); return q; };
  // boleto lido: banco, vencimento e a linha digitável para colar no app do banco
  const caixaBoleto = () => !n.linha ? [] : [el('div', { class: 'nBoleto' }, el('span', {}, '🧾 Boleto' + (n.banco ? ' ' + n.banco : '') + (n.vencimento ? ' · vence ' + dmy(n.vencimento) : '')), el('code', {}, fmtLinha(n.linha)), el('button', { onclick: async () => { try { await navigator.clipboard.writeText(n.linha); toast('Linha copiada: cole no app do banco'); } catch { prompt('Copie a linha:', n.linha); } } }, '📋 Copiar'))];
  const avisa = (s) => { lendo = s; const e = cx.querySelector('.nLendo'); if (e) e.textContent = s; };
  let ocupado = false;
  const ler = async (b, auto, codigos) => {
    if (ocupado) return; b = b || novas.find((x) => x.type !== 'application/pdf') || (n.fotos.find((f) => f.tipo !== 'application/pdf') && await (await fetch(await urlFoto(n.fotos.find((f) => f.tipo !== 'application/pdf').id))).blob()); if (!b) return toast('Tire a foto primeiro');
    ocupado = true; avisa('🔎 Lendo a nota… pode ir preenchendo'); let q = 0;
    try { const c = await (codigos || lerCodigos(b)); const bol = c.barras && dadosDoBoleto(c.barras); if (bol) { q += aplica(bol); if (!n.desc && !tocados.has('desc')) q += aplica({ desc: 'Boleto' + (bol.banco ? ' ' + bol.banco : '') }); avisa('✓ Li o código de barras do boleto. Confira o valor.'); } const qr = c.qr && dadosDaChave(c.qr); if (qr) q += aplica(qr); if (bol) { ocupado = false; return; } } catch {}
    try { q += aplica(await ocrNota(b, (p) => avisa(`🔎 Lendo a nota… ${Math.round(p * 100)}%`))); } catch (e) { if (!auto) toast('Não consegui ler: ' + e.message); }
    ocupado = false; avisa(q ? '✓ Preenchi o que consegui ler. Confira antes de salvar.' : auto && !navigator.onLine ? '' : 'Não consegui ler. Preencha à mão.');
  };
  async function salvar(bt) {
    const v = typeof n.valor === 'number' ? n.valor : lerValor(n.valor); if (v == null || v <= 0) { toast('Falta o valor'); cx.querySelector('[data-valor]').focus(); return; }
    if (!n.data) return toast('Falta a data'); if (!n.fornecedor.trim() && !n.desc.trim()) return toast('Diga o fornecedor ou o que é');
    try { localStorage.setItem('notas-ultima', JSON.stringify({ centro: n.centro, empresa: n.empresa, forma: n.forma })); } catch {}
    n.valor = v; if (n.pagoPor === 'empresa') { n.pedidoEm = ''; n.recebidoEm = ''; } bt.disabled = true; bt.textContent = 'Salvando…';
    const p = { id: n.id, nota: { ...n, fotos: [...n.fotos] }, novas: [...novas] };
    try { await nFila('readwrite', (s) => s.put(p)); } catch {}
    try { while (p.novas.length) { const f = await enviarFoto(p.novas[0]); p.nota.fotos.push(f); p.novas.shift(); try { await nFila('readwrite', (s) => s.put(p)); } catch {} } await salvarNota(p.nota); try { await nFila('readwrite', (s) => s.delete(p.id)); } catch {} toast('Nota salva'); }
    catch (e) { if (e.status && e.status < 500 && e.status !== 429) { try { await nFila('readwrite', (s) => s.delete(p.id)); } catch {} await lerPend(); n.fotos = p.nota.fotos; novas.splice(0, novas.length, ...p.novas); toast(e.message); bt.disabled = false; bt.textContent = 'Salvar'; return; } toast('Sem internet: a nota ficou guardada neste aparelho e sobe sozinha'); }
    await lerPend(); fechar();
    if (n.missao) { const it = itens('meta').find((x) => x.id === n.missao); if (it && !it.done && confirm(`Marcar "${it.text}" como feita na Missão?`)) { it.done = true; it.feito = Date.now(); salvarSec('meta'); } }
    showSec('notas');
  }
  async function apagarNota() { if (!confirm('Apagar esta nota e as fotos dela? Não dá para desfazer.')) return; try { if (pend) await nFila('readwrite', (s) => s.delete(n.id)); if ((NOTAS || []).some((x) => x.id === n.id)) { await nApi('DELETE', '?id=' + encodeURIComponent(n.id)); NOTAS = NOTAS.filter((x) => x.id !== n.id); } await lerPend(); fechar(); showSec('notas'); toast('Nota apagada'); } catch (e) { toast(e.message); } }
  function miniaturas() {
    const z = el('div', { class: 'nMinis' });
    n.fotos.forEach((f) => { const m = el('div', { class: 'nMini' }, f.tipo === 'application/pdf' ? '📄' : '…', el('button', { title: 'Tirar', 'aria-label': 'Tirar foto', onclick: (e) => { e.stopPropagation(); if (confirm('Tirar esta foto da nota?')) { n.fotos = n.fotos.filter((x) => x !== f); desenha(); } } }, '✕')); m.onclick = async () => { try { verFoto(await urlFoto(f.id), f.tipo); } catch (e) { toast(e.message); } }; if (f.tipo !== 'application/pdf') urlFoto(f.id).then((u) => { m.style.backgroundImage = `url(${u})`; m.firstChild.textContent = ''; }).catch(() => { m.firstChild.textContent = '⚠️'; }); z.append(m); });
    novas.forEach((bl) => { const u = bl.u || (bl.u = URL.createObjectURL(bl)); const m = el('div', { class: 'nMini' }, bl.type === 'application/pdf' ? '📄' : '', el('button', { title: 'Tirar', 'aria-label': 'Tirar foto', onclick: (e) => { e.stopPropagation(); novas.splice(novas.indexOf(bl), 1); desenha(); } }, '✕')); if (bl.type !== 'application/pdf') m.style.backgroundImage = `url(${u})`; m.onclick = () => verFoto(u, bl.type); z.append(m); });
    return z;
  }
  function desenha() {
    const meu = n.pagoPor === 'meu', rolou = cx.scrollTop;
    const vin = el('input', { 'data-valor': '1', 'data-k': 'valor', inputmode: 'decimal', placeholder: '0,00', value: typeof n.valor === 'number' && n.valor ? String(n.valor.toFixed(2)).replace('.', ',') : n.valor || '', oninput: (e) => { n.valor = e.target.value; tocados.add('valor'); } });
    const bt = el('button', { class: 'pri', onclick: () => salvar(bt) }, 'Salvar');
    cx.replaceChildren(...[el('div', { class: 'nCab' }, el('h3', {}, nova ? 'Nova nota' : 'Nota'), el('button', { onclick: fechar, 'aria-label': 'Fechar' }, '✕')),
      el('div', { class: 'nFotos' }, el('button', { class: 'pri', onclick: async () => { const c = await cameraAoVivo(() => cam.click()); if (c) receber([c]); } }, '📷 Tirar foto'), el('button', { onclick: () => gal.click() }, '🖼️ Galeria ou PDF'), novas.length || n.fotos.length ? el('button', { onclick: () => ler() }, '🔎 Ler de novo') : null, cam, gal), miniaturas(), el('div', { class: 'nLendo', role: 'status' }, lendo),
      el('div', { class: 'nBoletoBox' }, ...caixaBoleto()),
      el('div', { class: 'nQuem' }, el('button', { class: meu ? 'on' : '', onclick: () => { n.pagoPor = 'meu'; desenha(); } }, '👛 Paguei do meu bolso'), el('button', { class: meu ? '' : 'on', onclick: () => { n.pagoPor = 'empresa'; desenha(); } }, '🏢 A empresa pagou')),
      el('div', { class: 'nCampos' }, el('label', {}, el('span', {}, 'Valor (R$)'), vin), inp('data', 'Data da nota', { type: 'date' }), inp('fornecedor', 'Onde comprei', { maxlength: 200 }), inp('desc', 'O que é', { maxlength: 400, placeholder: 'Ex.: parafusos para a platibanda' }), sel('centro', 'Obra', NCFG.centros, 'centros'), sel('empresa', meu ? 'Quem vai me pagar' : 'Qual empresa pagou', NCFG.empresas, 'empresas')),
      el('details', { class: 'nMais', open: maisAberto, ontoggle: (e) => { maisAberto = e.target.open; } }, el('summary', {}, 'Mais detalhes'), el('div', { class: 'nCampos' }, sel('forma', 'Como paguei', N_FORMAS), sel('categoria', 'Tipo', NCFG.categorias, 'categorias'), inp('cnpj', 'CNPJ do fornecedor', { maxlength: 20, inputmode: 'numeric' }), inp('numero', 'Número da nota', { maxlength: 30 }),
        meu && !nova ? inp('recebidoEm', 'Recebi em', { type: 'date' }) : null, el('label', { class: 'nLargo' }, el('span', {}, 'Observação'), el('textarea', { rows: 2, maxlength: 800, oninput: (e) => { n.obs = e.target.value; } }, n.obs || '')))),
      n.missao && itens('meta').find((x) => x.id === n.missao) ? el('div', { class: 'hint' }, '🎯 Ligada à Missão: ' + itens('meta').find((x) => x.id === n.missao).text) : null, n.chave ? el('div', { class: 'hint' }, 'Chave: ' + n.chave) : null,
      el('div', { class: 'nRodape' }, nova ? el('span', {}) : el('button', { class: 'nApagar', onclick: apagarNota }, 'Apagar'), el('span', {}, el('button', { onclick: fechar }, 'Cancelar'), ' ', bt))].filter(Boolean));
    cx.scrollTop = rolou;
  }
  desenha(); if (arquivos && arquivos.length) receber(arquivos);
}
function verFoto(u, tipo) { if (tipo === 'application/pdf') { window.open(u, '_blank', 'noopener'); return; } const v = el('div', { class: 'nVer', onclick: () => v.remove() }, el('img', { src: u, alt: 'Nota' }), el('button', { 'aria-label': 'Fechar' }, '✕')); document.body.append(v); }

// ---------- scanner: recorta a nota pelos 4 cantos e limpa o fundo ----------
function imagem(b) { return new Promise((ok, no) => { const i = new Image(), u = URL.createObjectURL(b); i.onload = () => { URL.revokeObjectURL(u); ok(i); }; i.onerror = () => { URL.revokeObjectURL(u); no(new Error('Não consegui abrir a foto')); }; i.src = u; }); }
const telaDe = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function acharCantos(c) {
  // procura o papel (a parte clara) numa versão pequena; se não achar, usa a foto quase inteira
  const w = 160, h = Math.round(c.height * 160 / c.width), p = telaDe(w, h), x = p.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h); let s = 0;
  for (let i = 0; i < g.length; i++) { const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2]; g[i] = .3 * r + .59 * gg + .11 * b - (Math.max(r, gg, b) - Math.min(r, gg, b)) * .6; s += g[i]; }
  const hist = new Array(256).fill(0); g.forEach((v) => hist[Math.max(0, Math.min(255, v | 0))]++); let tot = g.length, sum = 0, sb = 0, wb = 0, best = 0, th = 128; hist.forEach((n, i) => sum += i * n);
  for (let i = 0; i < 256; i++) { wb += hist[i]; if (!wb) continue; const wf = tot - wb; if (!wf) break; sb += i * hist[i]; const m = (sb / wb - (sum - sb) / wf) ** 2 * wb * wf; if (m > best) { best = m; th = i; } }
  const on = new Uint8Array(w * h); for (let i = 0; i < g.length; i++) on[i] = g[i] > th ? 1 : 0;
  const vis = new Int32Array(w * h); let id = 0, maior = null; const fila = new Int32Array(w * h);
  for (let i = 0; i < on.length; i++) if (on[i] && !vis[i]) { id++; let a = 0, f = 0; fila[f++] = i; vis[i] = id; while (a < f) { const k = fila[a++], cx = k % w, cy = (k / w) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = cx + dx, ny = cy + dy, q = ny * w + nx; if (nx >= 0 && ny >= 0 && nx < w && ny < h && on[q] && !vis[q]) { vis[q] = id; fila[f++] = q; } } } if (!maior || f > maior.n) maior = { id, n: f }; }
  const pad = [[.04, .04], [.96, .04], [.96, .96], [.04, .96]]; pad.falhou = true; if (!maior || maior.n < w * h * .12 || maior.n > w * h * .97) return pad;
  let tl, tr, br, bl, a = 1e9, b2 = -1e9, c2 = -1e9, d2 = 1e9; for (let i = 0; i < vis.length; i++) if (vis[i] === maior.id) { const px = i % w, py = (i / w) | 0, m = px + py, n = px - py; if (m < a) { a = m; tl = [px, py]; } if (m > c2) { c2 = m; br = [px, py]; } if (n > b2) { b2 = n; tr = [px, py]; } if (n < d2) { d2 = n; bl = [px, py]; } }
  const k = [tl, tr, br, bl].map(([px, py]) => [px / (w - 1), py / (h - 1)]), area = Math.abs((k[2][0] - k[0][0]) * (k[3][1] - k[1][1]) - (k[3][0] - k[1][0]) * (k[2][1] - k[0][1])) / 2; return area > .12 ? k : pad;
}
function homografia(s, d) { // d (saída) -> s (foto)
  const A = [], b = []; for (let i = 0; i < 4; i++) { const [x, y] = d[i], [u, v] = s[i]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u); A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); }
  for (let i = 0; i < 8; i++) { let p = i; for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]]; const q = A[i][i] || 1e-9; for (let r = 0; r < 8; r++) if (r !== i) { const f = A[r][i] / q; for (let c = i; c < 8; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; } }
  return b.map((v, i) => v / (A[i][i] || 1e-9));
}
function recortar(c, k, filtro) {
  const P = k.map(([x, y]) => [x * (c.width - 1), y * (c.height - 1)]), di = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]); let w = Math.max(di(P[0], P[1]), di(P[3], P[2])), h = Math.max(di(P[0], P[3]), di(P[1], P[2])); const e = Math.min(1, 1700 / Math.max(w, h)); w = Math.max(20, Math.round(w * e)); h = Math.max(20, Math.round(h * e));
  const H = homografia(P, [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]]), src = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height), S = src.data, W = c.width, HH = c.height, o = telaDe(w, h), ox = o.getContext('2d', { willReadFrequently: true }), im = ox.createImageData(w, h), D = im.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const z = H[6] * x + H[7] * y + 1; let u = (H[0] * x + H[1] * y + H[2]) / z, v = (H[3] * x + H[4] * y + H[5]) / z; u = Math.max(0, Math.min(W - 1.001, u)); v = Math.max(0, Math.min(HH - 1.001, v)); const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, i = (y0 * W + x0) * 4, j = (y * w + x) * 4; for (let q = 0; q < 3; q++) D[j + q] = (S[i + q] * (1 - fx) + S[i + 4 + q] * fx) * (1 - fy) + (S[i + W * 4 + q] * (1 - fx) + S[i + W * 4 + 4 + q] * fx) * fy; D[j + 3] = 255; }
  if (filtro !== 'cor') { // tira a sombra: compara cada ponto com a claridade em volta
    const g = new Float32Array(w * h); for (let i = 0; i < g.length; i++) g[i] = .3 * D[i * 4] + .59 * D[i * 4 + 1] + .11 * D[i * 4 + 2]; const I = new Float64Array((w + 1) * (h + 1)); for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } } const r = Math.max(8, Math.round(Math.min(w, h) / 22));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1), m = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0)); let v = g[y * w + x] / Math.max(20, m); v = Math.max(0, Math.min(1, (v - .55) / .42)); const j = (y * w + x) * 4; D[j] = D[j + 1] = D[j + 2] = v * 255; }
  }
  ox.putImageData(im, 0, 0); return o;
}
const paraJpeg = (c, q = .78) => new Promise((ok) => c.toBlob((b) => ok(b), 'image/jpeg', q));
async function scanner(arq, pre) {
  let base0 = pre && pre.canvas;
  if (!base0) { let img; try { img = await imagem(arq); } catch (e) { toast(e.message); return null; } const e = Math.min(1, 2200 / Math.max(img.width, img.height)); base0 = telaDe(Math.round(img.width * e), Math.round(img.height * e)); base0.getContext('2d').drawImage(img, 0, 0, base0.width, base0.height); }
  return new Promise((ok) => {
    let base = base0, k = pre && pre.k ? pre.k.map((p) => [...p]) : acharCantos(base), filtro = 'limpo', previa = false;
    const fundo = el('div', { id: 'nScan', class: 'nFundo' }), cx = el('div', { class: 'nCaixa nScanCx' }), quadro = el('div', { class: 'nQuadro' }); fundo.append(cx); document.body.append(fundo);
    const fim = (v) => { fundo.remove(); ok(v); };
    const girar = () => { const c = telaDe(base.height, base.width), x = c.getContext('2d'); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(base, 0, 0); base = c; k = acharCantos(base); previa = false; pinta(); };
    const usar = async (bt) => { bt.disabled = true; bt.textContent = 'Preparando…'; await new Promise((r) => setTimeout(r, 30)); const c = recortar(base, k, filtro); let b = await paraJpeg(c); if (b.size > 1500000) b = await paraJpeg(c, .55); fim(b); };
    function pinta() {
      quadro.replaceChildren(); const v = previa ? recortar(base, k, filtro) : base; const t = telaDe(v.width, v.height); t.getContext('2d').drawImage(v, 0, 0); t.className = 'nTela'; quadro.append(t);
      if (!previa) {
        const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 1000 1000'); s.setAttribute('preserveAspectRatio', 'none'); const pl = document.createElementNS(s.namespaceURI, 'polygon'); s.append(pl); quadro.append(s);
        const at = () => pl.setAttribute('points', k.map(([x, y]) => `${x * 1000},${y * 1000}`).join(' ')); at();
        k.forEach((p, i) => { const b = el('div', { class: 'nCanto', role: 'button', 'aria-label': 'Canto ' + (i + 1) }); const pos = () => { b.style.left = k[i][0] * 100 + '%'; b.style.top = k[i][1] * 100 + '%'; }; pos(); b.onpointerdown = (ev) => { ev.preventDefault(); b.setPointerCapture(ev.pointerId); b.onpointermove = (m) => { const r = quadro.getBoundingClientRect(); k[i] = [Math.max(0, Math.min(1, (m.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (m.clientY - r.top) / r.height))]; pos(); at(); }; b.onpointerup = b.onpointercancel = () => { b.onpointermove = null; }; }; quadro.append(b); });
      }
      const bt = el('button', { class: 'pri', onclick: () => usar(bt) }, 'Usar');
      cx.replaceChildren(el('div', { class: 'nCab' }, el('h3', {}, previa ? 'Como vai ficar' : 'Arraste os cantos até a nota'), el('button', { onclick: () => fim(null), 'aria-label': 'Cancelar' }, '✕')), quadro,
        el('div', { class: 'nAcoes' }, el('button', { onclick: girar }, '⟳ Girar'), el('button', { onclick: () => { filtro = filtro === 'cor' ? 'limpo' : 'cor'; pinta(); } }, filtro === 'cor' ? '🎨 Colorida' : '⬛ Scanner'), el('button', { onclick: () => { previa = !previa; pinta(); } }, previa ? 'Ajustar cantos' : '👁 Ver'), el('button', { onclick: () => { k = [[0, 0], [1, 0], [1, 1], [0, 1]]; previa = false; pinta(); } }, 'Foto inteira'), bt));
    }
    pinta();
  });
}

// ---------- leitura: QR Code da nota e texto da foto ----------
const carregaJs = (u) => new Promise((ok, no) => { if (document.querySelector(`script[src="${u}"]`)) return ok(); const s = el('script', { src: u, crossorigin: 'anonymous' }); s.onload = () => ok(); s.onerror = () => { s.remove(); no(new Error('sem internet para baixar o leitor')); }; document.head.append(s); });
function cnpjOk(c) { c = String(c || '').replace(/\D/g, ''); if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false; const dv = (n) => { let s = 0, p = n - 7; for (let i = 0; i < n; i++) { s += c[i] * p--; if (p < 2) p = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; }; return dv(12) === +c[12] && dv(13) === +c[13]; }
const fmtCnpj = (c) => c.replace(/\D/g, '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
function dadosDaChave(txt) {
  const m = String(txt || '').replace(/\s/g, '').match(/\d{44}/); if (!m) return null; const c = m[0]; let s = 0, p = 2; for (let i = 42; i >= 0; i--) { s += c[i] * p; p = p === 9 ? 2 : p + 1; } const r = s % 11, dv = r < 2 ? 0 : 11 - r; if (dv !== +c[43] || !cnpjOk(c.slice(6, 20))) return null;
  return { chave: c, cnpj: fmtCnpj(c.slice(6, 20)), numero: String(+c.slice(25, 34)) };
}
// Lê o QR Code da NFC-e e o código de barras do boleto (ITF, 44 números). Primeiro o leitor do próprio celular;
// se ele não ler (iPhone), o ZBar (github.com/undecaf/zbar-wasm, LGPL), que baixa uma vez só.
let ZBAR = null;
async function lerCodigos(fonte) {
  const img = fonte instanceof HTMLCanvasElement ? fonte : await imagem(fonte), out = {};
  const pega = (tipo, v) => { v = String(v || ''); if (tipo === 'qr') { if (!out.qr && /\d{44}/.test(v.replace(/\s/g, ''))) out.qr = v; } else { const d = v.replace(/\D/g, ''); if (!out.barras && d.length === 44 && dadosDoBoleto(d)) out.barras = d; } };
  if ('BarcodeDetector' in window) { try { const sup = await BarcodeDetector.getSupportedFormats(), f = ['qr_code', 'itf'].filter((x) => sup.includes(x)); if (f.length) for (const c of await new BarcodeDetector({ formats: f }).detect(img)) pega(c.format === 'qr_code' ? 'qr' : 'itf', c.rawValue); } catch {} }
  if (out.qr || out.barras) return out;
  try {
    if (!ZBAR) ZBAR = await import('https://cdn.jsdelivr.net/npm/@undecaf/zbar-wasm@0.11.0/dist/inlined/index.mjs');
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    for (const lado of [2000, 1300]) {
      const e = Math.min(1, lado / Math.max(W, H)), c = telaDe(Math.round(W * e), Math.round(H * e)), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, c.width, c.height);
      for (const s of await ZBAR.scanImageData(x.getImageData(0, 0, c.width, c.height))) pega(/QR/.test(s.typeName) ? 'qr' : 'itf', s.decode());
      if (out.qr || out.barras) break;
    }
  } catch {}
  return out;
}
async function qrDaNota(blob) { const c = await lerCodigos(blob); return c.qr ? dadosDaChave(c.qr) : null; }

// Boleto: do código de barras (44) ou da linha digitável (47 bancário, 48 contas de consumo) tira valor e vencimento.
const BANCOS = { '001': 'Banco do Brasil', '033': 'Santander', '041': 'Banrisul', '070': 'BRB', '077': 'Inter', '104': 'Caixa', '237': 'Bradesco', '260': 'Nubank', '290': 'PagBank', '323': 'Mercado Pago', '336': 'C6', '341': 'Itaú', '380': 'PicPay', '422': 'Safra', '748': 'Sicredi', '756': 'Sicoob' };
const mod10 = (s) => { let t = 0, p = 2; for (let i = s.length - 1; i >= 0; i--) { let v = +s[i] * p; t += v > 9 ? v - 9 : v; p = p === 2 ? 1 : 2; } return (10 - (t % 10)) % 10; };
const mod11 = (s, conta) => { let t = 0, p = 2; for (let i = s.length - 1; i >= 0; i--) { t += +s[i] * p; p = p === 9 ? 2 : p + 1; } const r = 11 - (t % 11); return conta ? (r === 10 || r === 11 ? 0 : r) : (r === 0 || r >= 10 ? 1 : r); };
function paraBarras(d) {
  d = String(d || '').replace(/\D/g, '');
  if (d.length === 44) return d;
  if (d.length === 47) { const b = d.slice(0, 4) + d[32] + d.slice(33, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31); return [d.slice(0, 9), d.slice(10, 20), d.slice(21, 31)].every((c, i) => mod10(c) === +d[[9, 20, 31][i]]) ? b : null; }
  if (d.length === 48) { const p = [0, 1, 2, 3].map((i) => d.slice(i * 12, i * 12 + 11)), dvs = [0, 1, 2, 3].map((i) => +d[i * 12 + 11]), b = p.join(''), m = +b[2] >= 8 ? (s) => mod11(s, 1) : mod10; return p.every((c, i) => m(c) === dvs[i]) ? b : null; }
  return null;
}
function dadosDoBoleto(entrada) {
  const b = paraBarras(entrada); if (!b) return null; const iso = (x) => x.toLocaleDateString('sv-SE');
  if (b[0] === '8') { // contas de consumo e tributos
    const m = +b[2] >= 8 ? (s) => mod11(s, 1) : mod10; if (m(b.slice(0, 3) + b.slice(4)) !== +b[3]) return null;
    const v = +b.slice(4, 15) / 100; return { barras: b, linha: linhaConsumo(b), valor: ['6', '8'].includes(b[2]) && v > 0 ? v : 0, banco: '' };
  }
  if (mod11(b.slice(0, 4) + b.slice(5)) !== +b[4]) return null;
  const f = +b.slice(5, 9), v = +b.slice(9, 19) / 100; let venc = '';
  if (f >= 1000) { const hoje = new Date(), c1 = new Date(1997, 9, 7 + f), c2 = new Date(2025, 1, 22 + f - 1000); venc = iso(Math.abs(c1 - hoje) < Math.abs(c2 - hoje) ? c1 : c2); }   // o fator voltou a 1000 em 22/02/2025
  return { barras: b, linha: linhaBancaria(b), valor: v > 0 ? v : 0, vencimento: venc, banco: BANCOS[b.slice(0, 3)] || '' };
}
function linhaBancaria(b) { const c1 = b.slice(0, 4) + b.slice(19, 24), c2 = b.slice(24, 34), c3 = b.slice(34, 44); return c1 + mod10(c1) + c2 + mod10(c2) + c3 + mod10(c3) + b[4] + b.slice(5, 19); }
function linhaConsumo(b) { const m = +b[2] >= 8 ? (s) => mod11(s, 1) : mod10; return [0, 1, 2, 3].map((i) => { const p = b.slice(i * 11, i * 11 + 11); return p + m(p); }).join(''); }
const fmtLinha = (l) => l.length === 47 ? `${l.slice(0, 5)}.${l.slice(5, 10)} ${l.slice(10, 15)}.${l.slice(15, 21)} ${l.slice(21, 26)}.${l.slice(26, 32)} ${l[32]} ${l.slice(33)}` : l.replace(/(\d{12})(?=\d)/g, '$1 ');
function campoDoTexto(txt) {
  const out = {}, ls = txt.split('\n').map((l) => l.trim()).filter(Boolean), vals = (s) => [...s.matchAll(/(\d{1,3}(?:[.\s]\d{3})*|\d+)\s*[,.]\s*(\d{2})(?!\d)/g)].map((m) => +(m[1].replace(/\D/g, '') + '.' + m[2])).filter((v) => v > 0 && v < 1e6);
  const c = dadosDaChave(txt.replace(/[^\d\n]/g, (x) => (x === '\n' ? '\n' : '')).split('\n').join(' ')); if (c) Object.assign(out, c);
  for (const l of txt.split('\n')) { const d = l.replace(/[^\d]/g, ''); for (const n of [47, 48]) for (let i = 0; i + n <= d.length; i++) { const bo = dadosDoBoleto(d.slice(i, i + n)); if (bo) { Object.assign(out, bo); return out; } } }
  if (!out.cnpj) for (const m of txt.matchAll(/\d{2}[.\s]?\d{3}[.\s]?\d{3}\s?[\/\\|]?\s?\d{4}\s?-?\s?\d{2}/g)) if (cnpjOk(m[0])) { out.cnpj = fmtCnpj(m[0]); break; }
  const d = txt.match(/\b(\d{2})[\/.-](\d{2})[\/.-](20\d{2})\b/); if (d && +d[2] <= 12 && +d[1] <= 31) { const iso = `${d[3]}-${d[2]}-${d[1]}`; if (iso <= hojeIso()) out.data = iso; }
  for (const re of [/valor\s+(a\s+)?pag/i, /total\s+(a\s+pagar|geral|da\s+nota|r\$)/i, /valor\s+total/i, /\btotal\b/i]) { const ix = ls.findIndex((x) => re.test(x) && !/sub\s*total|itens|tribut|desconto|troco|produtos/i.test(x)); if (ix >= 0) { const v = vals(ls[ix]).concat(vals(ls[ix + 1] || '')); if (v.length) { out.valor = v[0]; break; } } }
  const f = ls.slice(0, 8).find((x) => /[A-Za-zÀ-ú]{3}/.test(x) && !/cnpj|cupom|fiscal|danfe|nota|consumidor|documento|extrato|endere|rua |av\.|avenida|cep|\bie\b|inscri/i.test(x) && x.replace(/[^A-Za-zÀ-ú]/g, '').length > 5); if (f) out.fornecedor = f.replace(/[^\wÀ-ú&.,\-/ ]/g, '').trim().slice(0, 80);
  return out;
}
async function ocrNota(blob, prog) {
  const q = {};
  await carregaJs('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
  const w = await window.Tesseract.createWorker('por', 1, { logger: (m) => { if (m.status === 'recognizing text') prog(m.progress); } });
  try { const { data } = await w.recognize(blob); return { ...campoDoTexto(data.text), ...q }; } finally { await w.terminate(); }
}

// ---------- câmera ao vivo ----------
async function cameraAoVivo(nativa) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('Use a câmera do celular'); nativa && nativa(); return null; }
  let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } }); }
  catch { toast('Sem acesso à câmera aqui: usando a câmera do celular'); return null; }
  const trilha = st.getVideoTracks()[0];
  return new Promise((ok) => {
    const vid = el('video', { playsinline: true, muted: true, autoplay: true, class: 'nVideo' }); vid.muted = true; vid.srcObject = st;
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 1000 1000'); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('class', 'nContorno'); const pl = document.createElementNS(s.namespaceURI, 'polygon'); s.append(pl);
    const dica = el('div', { class: 'nDica' }, 'Procurando a nota…'), anel = el('i', {}), area = el('div', { class: 'nVivo' }, vid, s);
    const disp = el('button', { class: 'nDisparo', 'aria-label': 'Fotografar' }, anel);
    let luz = false; const lanterna = el('button', { class: 'hidden', onclick: async () => { luz = !luz; try { await trilha.applyConstraints({ advanced: [{ torch: luz }] }); lanterna.textContent = luz ? '🔦 Apagar' : '🔦 Lanterna'; } catch {} } }, '🔦 Lanterna');
    try { if (trilha.getCapabilities && trilha.getCapabilities().torch) lanterna.classList.remove('hidden'); } catch {}
    const fundo = el('div', { class: 'nCam' }, area, el('div', { class: 'nCamBarra' }, el('button', { onclick: () => fim(null) }, '✕'), disp, el('button', { onclick: () => { fim(null); nativa && nativa(); } }, '📱 Câmera do celular')), dica, lanterna);
    document.body.append(fundo);
    let parar = false, k = null, firme = 0, ant = null, lendo = false; const peq = telaDe(160, 120);
    const fim = (v) => { parar = true; st.getTracks().forEach((x) => x.stop()); fundo.remove(); ok(v); };
    async function capturar() {
      if (parar) return; parar = true; dica.textContent = 'Pronto!'; const W = vid.videoWidth, H = vid.videoHeight; let c = telaDe(W, H); c.getContext('2d').drawImage(vid, 0, 0); let kk = k && !k.falhou ? k : null;
      try { if ('ImageCapture' in window) { const b = await new ImageCapture(trilha).takePhoto(); const im = await imagem(b); const e = Math.min(1, 2600 / Math.max(im.width, im.height)), f = telaDe(Math.round(im.width * e), Math.round(im.height * e)); f.getContext('2d').drawImage(im, 0, 0, f.width, f.height); const k2 = acharCantos(f); if (!k2.falhou || Math.abs(f.width / f.height - W / H) < .02) { c = f; kk = k2.falhou ? kk : k2; } } } catch {}
      if (c.width > 2600 || c.height > 2600) { const e = 2600 / Math.max(c.width, c.height), f = telaDe(Math.round(c.width * e), Math.round(c.height * e)); f.getContext('2d').drawImage(c, 0, 0, f.width, f.height); c = f; }
      fim({ canvas: c, k: kk || acharCantos(c) });
    }
    disp.onclick = capturar;
    const passo = () => {
      if (parar) return;
      if (vid.videoWidth && !lendo) {
        lendo = true; { const r = area.getBoundingClientRect(), q = vid.videoWidth / vid.videoHeight; let w = r.width, h = w / q; if (h > r.height) { h = r.height; w = h * q; } Object.assign(s.style, { left: (r.width - w) / 2 + 'px', top: (r.height - h) / 2 + 'px', width: w + 'px', height: h + 'px' }); } peq.height = Math.round(160 * vid.videoHeight / vid.videoWidth); peq.getContext('2d').drawImage(vid, 0, 0, 160, peq.height); k = acharCantos(peq);
        if (k.falhou) { pl.setAttribute('points', ''); firme = 0; dica.textContent = 'Procurando a nota… use um fundo escuro'; }
        else { const mexeu = ant ? Math.max(...k.map((p, i) => Math.hypot(p[0] - ant[i][0], p[1] - ant[i][1]))) : 1; firme = mexeu < .02 ? firme + 1 : 0; pl.setAttribute('points', k.map(([x, y]) => `${x * 1000},${y * 1000}`).join(' ')); dica.textContent = firme ? 'Segure firme…' : 'Achei a nota. Segure o celular parado'; }
        ant = k.falhou ? null : k; anel.style.setProperty('--p', Math.min(1, firme / 9)); s.classList.toggle('ok', firme > 0);
        if (firme >= 9) capturar(); lendo = false;
      }
      setTimeout(passo, 110);
    };
    vid.onloadedmetadata = () => { vid.play().catch(() => {}); passo(); };
  });
}
