/* =====================================================================
   Lima Gourmet — app.js
   App de gestão para loja de sobremesas. JavaScript puro, sem backend.
   Todos os dados ficam no localStorage do aparelho (chave STORAGE_KEY).

   Organização do arquivo:
     1. Utilidades (formatação, datas, números)
     2. Banco de dados local (load/save) e regras de negócio
        (custo de produto, baixa de estoque, vendas)
     3. Datas comemorativas
     4. Dados de exemplo (seed)
     5. Componentes de interface (ícones, modal, confirmação, toast)
     6. Telas (uma função view* por aba)
     7. Ações (cliques, formulários) — delegação de eventos
     8. Backup, CSV, roteador e inicialização (PWA)
   ===================================================================== */
'use strict';

/* =====================================================================
   1. UTILIDADES
   ===================================================================== */
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clone = (o) => JSON.parse(JSON.stringify(o));
const round = (v, d = 2) => { const f = 10 ** d; return Math.round((+v || 0) * f) / f; };
const sum = (arr, fn) => arr.reduce((s, x) => s + (+fn(x) || 0), 0);
const pad = (n) => String(n).padStart(2, '0');

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = (v) => BRL.format(+v || 0);
const num = (v, d = 3) => (+v || 0).toLocaleString('pt-BR', { maximumFractionDigits: d });
const pct = (v) => (+v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const shortMoney = (v) => v >= 1000
  ? 'R$' + (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'k'
  : 'R$' + Math.round(v);

/** Converte texto digitado (aceita vírgula: "1,5" ou "1.234,50") em número. */
function parseNum(v) {
  if (typeof v === 'number') return v;
  v = String(v ?? '').trim().replace(/\s|R\$/g, '');
  if (!v) return NaN;
  if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.');
  return Number(v);
}
/** Número para preencher campo de formulário (com vírgula). */
const numField = (v) => (v === '' || v == null || isNaN(v)) ? '' : String(round(v, 4)).replace('.', ',');

/** Escapa HTML para evitar quebra de layout/injeção ao exibir textos do usuário. */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// --- Datas (sempre no fuso local; armazenadas como 'AAAA-MM-DD') ---
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WD_LONG = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const thisMonth = () => today().slice(0, 7);
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtDate = (s) => s ? s.slice(0, 10).split('-').reverse().join('/') : '';
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const diffDays = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const monthLabel = (m) => { const [y, mm] = m.split('-'); return `${MONTHS[+mm - 1]}/${y}`; };
const addMonths = (m, n) => { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const daysInMonth = (m) => { const [y, mm] = m.split('-').map(Number); return new Date(y, mm, 0).getDate(); };
function relDays(date) {
  const n = diffDays(today(), date);
  if (n === 0) return 'hoje';
  if (n === 1) return 'amanhã';
  if (n === -1) return 'ontem';
  return n > 0 ? `em ${n} dias` : `há ${-n} dias`;
}

/* =====================================================================
   2. BANCO DE DADOS LOCAL E REGRAS DE NEGÓCIO
   ===================================================================== */
const STORAGE_KEY = 'limagourmet:v1';
const APP_VERSION = '1.1.0';

const PAYMENTS = ['Pix', 'Dinheiro', 'Cartão'];
const UNITS = ['kg', 'g', 'L', 'ml', 'un'];
const CATEGORIES = ['Bolo', 'Torta', 'Brigadeiro', 'Copo da felicidade', 'Bolo no pote', 'Doce fino', 'Cupcake', 'Pudim', 'Outros'];
const STATUS = {
  pendente: { label: 'Pendente', cls: 'st-pend' },
  confirmado: { label: 'Confirmado', cls: 'st-conf' },
  entregue: { label: 'Entregue', cls: 'st-ent' },
};

/*
  Estrutura do banco (db):
  ingredients: { id, name, unit, cost (R$ por unidade), stock, minStock, supplier }
  products:    { id, name, category, photo (dataURL), price, yield (rendimento), active,
                 recipe: [{ ingredientId, qty }]  // qty na unidade do insumo, para a receita inteira }
  sales:       { id, date, time, items:[{productId,name,qty,price,unitCost}], payment, client,
                 total, cost, consumption:[{ingredientId, qty}], eventId }
  expenses:    { id, month 'AAAA-MM', desc, value }
  events:      { id, name, client, date, time, items:[{productId,qty}], value, deposit, status, notes, saleId }
*/
let db;

function emptyDb() {
  return { version: 1, ingredients: [], products: [], sales: [], expenses: [], events: [],
    meta: { createdAt: new Date().toISOString() } };
}

/** Carrega os dados. Retorna true se é o primeiro uso (nada salvo ainda). */
function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) { db = Object.assign(emptyDb(), JSON.parse(raw)); return false; }
  } catch (e) { console.error('Falha ao ler dados', e); }
  db = emptyDb();
  return true;
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (e) {
    console.error(e);
    toast('Não foi possível salvar: armazenamento cheio. Remova algumas fotos.', 'error');
  }
}

const ing = (id) => db.ingredients.find((i) => i.id === id);
const prod = (id) => db.products.find((p) => p.id === id);

/** Custo de UMA unidade do produto = custo da receita ÷ rendimento. */
function recipeCost(recipe, yieldQty) {
  const total = sum(recipe || [], (r) => { const i = ing(r.ingredientId); return i ? i.cost * r.qty : 0; });
  return total / (yieldQty > 0 ? yieldQty : 1);
}
const productCost = (p) => recipeCost(p.recipe, p.yield);
/** Margem sobre o preço de venda (%). */
const marginPct = (price, cost) => price > 0 ? (price - cost) / price * 100 : 0;
const marginClass = (m) => m >= 50 ? 'm-good' : m >= 30 ? 'm-mid' : 'm-bad';

/** Calcula quanto de cada insumo é consumido por uma lista de itens vendidos. */
function computeConsumption(items) {
  const map = {};
  items.forEach((it) => {
    const p = prod(it.productId);
    if (!p) return;
    const y = p.yield > 0 ? p.yield : 1;
    (p.recipe || []).forEach((r) => {
      map[r.ingredientId] = (map[r.ingredientId] || 0) + r.qty * it.qty / y;
    });
  });
  return Object.entries(map).map(([ingredientId, qty]) => ({ ingredientId, qty: round(qty, 4) }));
}

/** Aplica consumo ao estoque. sign = -1 (baixa) ou +1 (estorno). Retorna insumos que ficaram negativos. */
function applyConsumption(consumption, sign) {
  const negatives = [];
  (consumption || []).forEach((c) => {
    const i = ing(c.ingredientId);
    if (!i) return;
    i.stock = round(i.stock + sign * c.qty, 4);
    if (i.stock < 0) negatives.push(i.name);
  });
  return negatives;
}

function buildSaleItems(cartItems) {
  return cartItems.map((c) => {
    const p = prod(c.productId);
    return { productId: p.id, name: p.name, qty: c.qty, price: p.price, unitCost: round(productCost(p), 4) };
  });
}
function recalcSale(s) {
  s.total = round(sum(s.items, (i) => i.price * i.qty));
  s.cost = round(sum(s.items, (i) => i.unitCost * i.qty));
}

/** Cria uma venda e dá baixa automática no estoque conforme a ficha técnica. */
function createSale({ items, payment, client, date, time, eventId }) {
  const s = { id: uid(), date, time: time || nowTime(), items, payment, client: client || '', eventId: eventId || null };
  recalcSale(s);
  s.consumption = computeConsumption(items);
  const neg = applyConsumption(s.consumption, -1);
  db.sales.push(s);
  save();
  return { sale: s, neg };
}

/** Edita venda: estorna o consumo antigo e aplica o novo. */
function updateSale(s, { items, payment, client, date }) {
  applyConsumption(s.consumption, +1);
  s.items = items; s.payment = payment; s.client = client; s.date = date;
  recalcSale(s);
  s.consumption = computeConsumption(items.filter((i) => i.productId));
  const neg = applyConsumption(s.consumption, -1);
  save();
  return neg;
}

/** Exclui venda devolvendo os insumos ao estoque. */
function deleteSale(id) {
  const s = db.sales.find((x) => x.id === id);
  if (!s) return;
  applyConsumption(s.consumption, +1);
  db.events.forEach((e) => { if (e.saleId === id) e.saleId = null; });
  db.sales = db.sales.filter((x) => x.id !== id);
  save();
}

// --- Consultas usadas por várias telas ---
const salesOn = (date) => db.sales.filter((s) => s.date === date);
const salesInMonth = (m) => db.sales.filter((s) => s.date.startsWith(m));
const lowStock = () => db.ingredients.filter((i) => i.stock < i.minStock);
const byDateTime = (a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''));

function monthSummary(m) {
  const sales = salesInMonth(m);
  const revenue = sum(sales, (s) => s.total);
  const cost = sum(sales, (s) => s.cost);
  const expensesList = db.expenses.filter((e) => e.month === m);
  const expenses = sum(expensesList, (e) => e.value);
  return { sales, revenue, cost, expensesList, expenses, profit: revenue - cost - expenses,
    count: sales.length, ticket: sales.length ? revenue / sales.length : 0 };
}

/** Agrupa itens vendidos por produto: [{name, qty, revenue, cost}] ordenado por quantidade. */
function productTotals(sales) {
  const map = {};
  sales.forEach((s) => s.items.forEach((i) => {
    const k = i.productId || i.name;
    const o = map[k] || (map[k] = { name: i.name, qty: 0, revenue: 0, cost: 0 });
    o.qty += i.qty; o.revenue += i.price * i.qty; o.cost += i.unitCost * i.qty;
  }));
  return Object.values(map).sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);
}

const eventValueSuggest = (items) => sum(items, (i) => { const p = prod(i.productId); return p ? p.price * i.qty : 0; });
const knownClients = () => [...new Set([...db.sales.map((s) => s.client), ...db.events.map((e) => e.client)]
  .filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

function catEmoji(c = '') {
  c = c.toLowerCase();
  if (c.includes('copo')) return '🍨';
  if (c.includes('pote')) return '🥄';
  if (c.includes('bolo')) return '🎂';
  if (c.includes('torta')) return '🥧';
  if (c.includes('brigadeiro') || c.includes('doce')) return '🍫';
  if (c.includes('pudim')) return '🍮';
  if (c.includes('cupcake')) return '🧁';
  return '🍰';
}
const thumbHtml = (p) => `<div class="thumb">${p.photo ? `<img src="${p.photo}" alt="">` : catEmoji(p.category)}</div>`;

/* =====================================================================
   3. DATAS COMEMORATIVAS (com lembrete para planejar encomendas)
   ===================================================================== */
/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}
/** n-ésimo domingo do mês (month: 0-11). */
function nthSunday(y, month, n) {
  const firstDow = new Date(y, month, 1).getDay();
  return new Date(y, month, 1 + ((7 - firstDow) % 7) + 7 * (n - 1));
}
function holidaysOfYear(y) {
  return [
    { date: ymd(new Date(y, 2, 8)), name: 'Dia da Mulher', emo: '🌷', tip: 'Kits e mimos para presentear.' },
    { date: ymd(easter(y)), name: 'Páscoa', emo: '🐣', tip: 'Ovos de colher e trufados: abra encomendas ~3 semanas antes.' },
    { date: ymd(nthSunday(y, 4, 2)), name: 'Dia das Mães', emo: '💐', tip: 'Bolos e cestas: divulgue com 2 semanas de antecedência.' },
    { date: ymd(new Date(y, 5, 12)), name: 'Dia dos Namorados', emo: '❤️', tip: 'Caixas de brigadeiros e kits para casal.' },
    { date: ymd(new Date(y, 5, 24)), name: 'Festa Junina (São João)', emo: '🌽', tip: 'Doces juninos: paçoca, cocada, bolo de milho.' },
    { date: ymd(new Date(y, 6, 7)), name: 'Dia Mundial do Chocolate', emo: '🍫', tip: 'Promoção de brigadeiros e copos de chocolate.' },
    { date: ymd(new Date(y, 6, 26)), name: 'Dia dos Avós', emo: '👵', tip: 'Bolos caseiros e tortas.' },
    { date: ymd(nthSunday(y, 7, 2)), name: 'Dia dos Pais', emo: '👔', tip: 'Tortas e kits presenteáveis.' },
    { date: ymd(new Date(y, 9, 12)), name: 'Dia das Crianças', emo: '🎈', tip: 'Cupcakes e copos da felicidade coloridos.' },
    { date: ymd(new Date(y, 11, 25)), name: 'Natal', emo: '🎄', tip: 'Panetones, tortas e cestas: feche encomendas até dia 20.' },
    { date: ymd(new Date(y, 11, 31)), name: 'Réveillon', emo: '🥂', tip: 'Sobremesas para ceia e festas de fim de ano.' },
  ];
}
function holidaysBetween(start, end) {
  const out = [];
  for (let y = +start.slice(0, 4); y <= +end.slice(0, 4); y++) out.push(...holidaysOfYear(y));
  return out.filter((h) => h.date >= start && h.date <= end).sort((a, b) => a.date.localeCompare(b.date));
}
const HOLIDAY_REMINDER_DAYS = 30; // aparece no Dashboard com até 30 dias de antecedência

/* =====================================================================
   4. DADOS DE EXEMPLO (seed) — marcados com seed:true para limpeza segura
   ===================================================================== */
function loadSeed() {
  const S = { seed: true };
  const I = (name, unit, cost, stock, minStock, supplier) => ({ id: uid(), name, unit, cost, stock, minStock, supplier, ...S });
  const ings = {
    lc: I('Leite condensado (lata 395 g)', 'un', 7.5, 24, 10, 'Atacadão'),
    cr: I('Creme de leite (caixa 200 g)', 'un', 3.8, 20, 8, 'Atacadão'),
    cp: I('Chocolate em pó 50%', 'kg', 42, 1.2, 0.5, 'Casa do Confeiteiro'),
    cma: I('Chocolate meio amargo', 'kg', 55, 2.5, 1, 'Casa do Confeiteiro'),
    mt: I('Manteiga', 'kg', 48, 0.4, 0.5, 'Atacadão'),
    fa: I('Farinha de trigo', 'kg', 5.5, 5, 2, 'Atacadão'),
    ac: I('Açúcar', 'kg', 4.8, 6, 2, 'Atacadão'),
    ov: I('Ovos', 'un', 0.8, 30, 24, 'Granja São José'),
    le: I('Leite integral', 'L', 5.2, 4, 3, 'Padaria do bairro'),
    mo: I('Morango', 'kg', 22, 0.8, 1, 'Hortifruti Central'),
    gr: I('Granulado belga', 'kg', 38, 0.6, 0.3, 'Casa do Confeiteiro'),
    ln: I('Leite em pó', 'kg', 60, 0.3, 0.4, 'Atacadão'),
    copo: I('Copo com tampa 300 ml', 'un', 1.2, 40, 30, 'Embalagens Já'),
    form: I('Forminha nº 4', 'un', 0.15, 150, 100, 'Embalagens Já'),
    cx: I('Caixa para bolo', 'un', 4.5, 12, 5, 'Embalagens Já'),
  };
  const R = (k, qty) => ({ ingredientId: ings[k].id, qty });
  const P = (name, category, price, yieldQty, recipe, active = true) =>
    ({ id: uid(), name, category, photo: '', price, yield: yieldQty, active, recipe, ...S });
  const prods = [
    P('Brigadeiro gourmet', 'Brigadeiro', 3.5, 30, [R('lc', 2), R('cr', 1), R('cma', 0.1), R('mt', 0.03), R('gr', 0.15), R('form', 30)]),
    P('Brigadeiro de leite em pó', 'Brigadeiro', 3.5, 30, [R('lc', 2), R('cr', 1), R('ln', 0.1), R('mt', 0.03), R('form', 30)]),
    P('Copo da felicidade morango', 'Copo da felicidade', 22, 1, [R('lc', 0.5), R('cr', 0.5), R('mo', 0.1), R('cma', 0.05), R('ln', 0.02), R('copo', 1)]),
    P('Copo da felicidade chocolate', 'Copo da felicidade', 20, 1, [R('lc', 0.5), R('cr', 0.5), R('cma', 0.08), R('cp', 0.02), R('gr', 0.02), R('copo', 1)]),
    P('Bolo de chocolate (1,5 kg)', 'Bolo', 85, 1, [R('fa', 0.4), R('ac', 0.3), R('ov', 6), R('le', 0.3), R('cp', 0.15), R('mt', 0.1), R('lc', 2), R('cr', 1), R('cx', 1)]),
    P('Bolo no pote brigadeiro', 'Bolo no pote', 14, 1, [R('fa', 0.05), R('ac', 0.04), R('ov', 1), R('cp', 0.03), R('lc', 0.5), R('cr', 0.25), R('copo', 1)]),
    P('Torta de morango', 'Torta', 95, 1, [R('fa', 0.3), R('mt', 0.15), R('ac', 0.2), R('ov', 3), R('lc', 2), R('le', 0.5), R('mo', 0.5), R('cx', 1)]),
    P('Pudim de leite', 'Pudim', 45, 1, [R('lc', 2), R('le', 0.8), R('ov', 4), R('ac', 0.2)], false),
  ];

  // Vendas dos últimos 40 dias com gerador pseudoaleatório fixo (sempre os mesmos números)
  let seedN = 20240611;
  const rnd = () => { seedN = (seedN * 1664525 + 1013904223) % 4294967296; return seedN / 4294967296; };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const clients = ['', '', '', 'Ana Paula', 'Carla', 'Dona Marta', 'Rafael', 'Juliana', 'Beatriz'];
  const active = prods.filter((p) => p.active);
  const sales = [];
  const t = today();
  for (let d = 39; d >= 0; d--) {
    const date = addDays(t, -d);
    const dow = parseYmd(date).getDay();
    const n = (dow === 0 ? 1 : dow >= 5 ? 5 : 3) + Math.floor(rnd() * 3) - (d === 0 ? 2 : 0);
    for (let k = 0; k < n; k++) {
      const items = [];
      const nItems = rnd() < 0.7 ? 1 : 2;
      for (let j = 0; j < nItems; j++) {
        const p = pick(active);
        if (items.some((i) => i.productId === p.id)) continue;
        const qty = p.category === 'Brigadeiro' ? 6 + Math.floor(rnd() * 20) : p.price > 50 ? 1 : 1 + Math.floor(rnd() * 3);
        items.push({ productId: p.id, name: p.name, qty, price: p.price, unitCost: 0 });
      }
      const r = rnd();
      // no dia de hoje, só horários que já passaram
      const maxH = d === 0 ? Math.max(1, new Date().getHours() - 8) : 11;
      sales.push({ id: uid(), date, time: `${pad(8 + Math.floor(rnd() * maxH))}:${pad(Math.floor(rnd() * 60))}`, items,
        payment: r < 0.55 ? 'Pix' : r < 0.85 ? 'Cartão' : 'Dinheiro', client: pick(clients),
        consumption: [], // exemplo: não mexe no estoque ao excluir
        eventId: null, ...S });
    }
  }

  db.ingredients.push(...Object.values(ings));
  db.products.push(...prods);
  // custo unitário calculado após inserir insumos/produtos
  sales.forEach((s) => { s.items.forEach((i) => { i.unitCost = round(productCost(prod(i.productId)), 4); }); recalcSale(s); });
  db.sales.push(...sales);

  const m = thisMonth(), pm = addMonths(m, -1);
  db.expenses.push(
    { id: uid(), month: m, desc: 'Gás de cozinha', value: 125, ...S },
    { id: uid(), month: m, desc: 'Entregas (motoboy)', value: 80, ...S },
    { id: uid(), month: m, desc: 'Embalagens de presente', value: 64.9, ...S },
    { id: uid(), month: pm, desc: 'Gás de cozinha', value: 125, ...S },
    { id: uid(), month: pm, desc: 'Divulgação Instagram', value: 50, ...S },
  );

  const E = (name, client, dd, time, items, value, deposit, status, notes = '') =>
    ({ id: uid(), name, client, date: addDays(t, dd), time, items, value, deposit, status, notes, saleId: null, ...S });
  db.events.push(
    E('Aniversário 15 anos', 'Ana Paula', 2, '15:00', [{ productId: prods[0].id, qty: 100 }, { productId: prods[4].id, qty: 1 }], 420, 200, 'confirmado', 'Topo de bolo dourado'),
    E('Chá de bebê', 'Carla', 5, '14:00', [{ productId: prods[1].id, qty: 80 }, { productId: prods[2].id, qty: 10 }], 480, 0, 'pendente'),
    E('Encomenda de fim de ano — escritório', 'Rafael', 9, '10:00', [{ productId: prods[6].id, qty: 2 }, { productId: prods[5].id, qty: 20 }], 450, 225, 'confirmado'),
    E('Casamento civil', 'Juliana', 18, '18:30', [{ productId: prods[0].id, qty: 200 }], 700, 350, 'pendente', 'Forminhas douradas'),
    E('Aniversário Dona Marta', 'Dona Marta', -4, '16:00', [{ productId: prods[4].id, qty: 1 }], 85, 85, 'entregue'),
  );
  save();
}

/** Remove apenas os registros marcados como exemplo. */
function clearSeed() {
  const keep = (x) => !x.seed;
  const seedIngIds = new Set(db.ingredients.filter((x) => x.seed).map((x) => x.id));
  db.ingredients = db.ingredients.filter(keep);
  db.products = db.products.filter(keep);
  db.products.forEach((p) => { p.recipe = p.recipe.filter((r) => !seedIngIds.has(r.ingredientId)); });
  db.sales = db.sales.filter(keep);
  db.expenses = db.expenses.filter(keep);
  db.events = db.events.filter(keep);
  save();
}
const hasSeed = () => ['ingredients', 'products', 'sales', 'events', 'expenses'].some((k) => db[k].some((x) => x.seed));

/* =====================================================================
   5. COMPONENTES DE INTERFACE
   ===================================================================== */
const svg = (d, size = 24) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  home: svg('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
  cart: svg('<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.5L21 8H6"/>'),
  book: svg('<path d="M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3z"/><path d="M4 17a3 3 0 0 1 3-3h11"/><path d="M8 8h6"/>'),
  box: svg('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>'),
  calendar: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  chart: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', 20),
  trash: svg('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>', 20),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>', 20),
  x: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
  left: svg('<path d="M15 18l-6-6 6-6"/>'),
  right: svg('<path d="M9 18l6-6-6-6"/>'),
  download: svg('<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>', 20),
  upload: svg('<path d="M12 21V9M7 14l5-5 5 5M5 3h14"/>', 20),
  print: svg('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>', 20),
};

// --- Toast ---
let toastTimer;
function toast(msg, type = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, type === 'error' ? 4200 : 2800);
}

// --- Modal (folha inferior) ---
function openModal(html) {
  $('#modalBody').innerHTML = html;
  const m = $('#modal');
  m.classList.add('open');
  m.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  $('#modal .modal-sheet').scrollTop = 0;
}
function closeModal() {
  const m = $('#modal');
  m.classList.remove('open');
  m.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
  $('#modalBody').innerHTML = '';
}
const modalHead = (title) => `<div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" type="button" data-action="closeModal" aria-label="Fechar">${ICON.x}</button></div>`;

// --- Confirmação (retorna Promise<boolean>) ---
function confirmDialog(msg, { ok = 'Confirmar', danger = false } = {}) {
  return new Promise((resolve) => {
    const box = $('#confirm');
    $('#confirmMsg').textContent = msg;
    const yes = $('#confirmYes'), no = $('#confirmNo');
    yes.textContent = ok;
    yes.className = danger ? 'btn btn-danger' : 'btn';
    box.classList.add('open');
    const done = (v) => { box.classList.remove('open'); yes.onclick = no.onclick = null; resolve(v); };
    yes.onclick = () => done(true);
    no.onclick = () => done(false);
  });
}

/** Marca campo inválido, foca e avisa. */
function invalid(el, msg) {
  if (el) { el.classList.add('invalid'); el.focus(); }
  toast(msg, 'error');
  return false;
}
function requireField(id, msg) {
  const el = $('#' + id);
  if (!el || !String(el.value).trim()) return invalid(el, msg);
  return true;
}
function requireNum(id, msg, { min = 0, allowZero = false } = {}) {
  const el = $('#' + id);
  const v = parseNum(el.value);
  if (isNaN(v) || v < min || (!allowZero && v === 0)) { invalid(el, msg); return null; }
  return v;
}

/** Reduz a foto para no máximo 480px (JPEG) para caber no localStorage. */
function resizeImage(file, max = 480) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.75));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/** Gráfico de barras SVG simples (sem bibliotecas — funciona offline). */
function barChart(series, highlight) {
  const W = 340, H = 180, pt = 22, pb = 36, pl = 4;
  const max = Math.max(...series.map((s) => s.v), 1);
  const bw = (W - pl * 2) / series.length;
  const bars = series.map((s, i) => {
    const h = Math.max(s.v ? 3 : 0, (H - pb - pt) * s.v / max);
    const x = pl + i * bw + bw * 0.14, w = bw * 0.72, cx = x + w / 2, y = H - pb - h;
    const d = parseYmd(s.d);
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="6" class="bar${s.d === highlight ? ' today' : ''}"><title>${fmtDate(s.d)}: ${money(s.v)}</title></rect>
      <text x="${cx.toFixed(1)}" y="${(y - 6).toFixed(1)}" class="bv">${s.v ? shortMoney(s.v) : ''}</text>
      <text x="${cx.toFixed(1)}" y="${H - 19}" class="bl">${WD[d.getDay()]}</text>
      <text x="${cx.toFixed(1)}" y="${H - 6}" class="bl2">${pad(d.getDate())}/${pad(d.getMonth() + 1)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Vendas dos últimos 7 dias">
    <line x1="0" x2="${W}" y1="${H - pb}" y2="${H - pb}" class="base"/>${bars}</svg>`;
}

/** Barras horizontais (ranking). */
function hbars(rows, valueFn, labelFn) {
  const max = Math.max(...rows.map(valueFn), 1);
  return rows.map((r) => `<div class="hbar"><div class="top"><span>${esc(r.name)}</span><span class="nowrap">${labelFn(r)}</span></div>
    <div class="track"><div class="fill" style="width:${(valueFn(r) / max * 100).toFixed(1)}%"></div></div></div>`).join('');
}

const emptyState = (emo, text) => `<div class="empty"><span class="emo">${emo}</span>${text}</div>`;

/* =====================================================================
   6. TELAS
   ===================================================================== */

/* ---------- 6.1 Dashboard ---------- */
function viewDashboard() {
  const t = today(), m = thisMonth();
  const dayTotal = sum(salesOn(t), (s) => s.total);
  const dayCount = salesOn(t).length;
  const ms = monthSummary(m);
  const series = [...Array(7)].map((_, i) => { const d = addDays(t, i - 6); return { d, v: sum(salesOn(d), (s) => s.total) }; });
  const top = productTotals(ms.sales).slice(0, 5);
  const low = lowStock();
  const pending = db.events.filter((e) => e.status !== 'entregue');
  const overdue = pending.filter((e) => e.date < t).sort(byDateTime);
  const next = pending.filter((e) => e.date >= t && e.date <= addDays(t, 7)).sort(byDateTime);
  const hols = holidaysBetween(t, addDays(t, HOLIDAY_REMINDER_DAYS));
  const d = new Date();

  const alerts = [
    ...low.map((i) => `<a class="alert red" href="#insumos"><span class="emo">⚠️</span><span><b>${esc(i.name)}</b> abaixo do mínimo<br><small>Estoque ${num(i.stock)} ${i.unit} · mínimo ${num(i.minStock)} ${i.unit}</small></span></a>`),
    ...overdue.map((e) => `<a class="alert red" href="#eventos"><span class="emo">⏰</span><span><b>${esc(e.name)}</b> — ${fmtDate(e.date)} (${relDays(e.date)})<br><small>Ainda não marcado como entregue</small></span></a>`),
    ...next.map((e) => `<a class="alert blue" href="#eventos"><span class="emo">📅</span><span><b>${esc(e.name)}</b> ${e.client ? '· ' + esc(e.client) : ''}<br><small>${fmtDate(e.date)} ${e.time ? 'às ' + e.time : ''} (${relDays(e.date)}) · ${STATUS[e.status].label} · ${money(e.value)}</small></span></a>`),
    ...hols.map((h) => `<a class="alert gold" href="#eventos"><span class="emo">${h.emo}</span><span><b>${h.name}</b> — ${fmtDate(h.date)} (${relDays(h.date)})<br><small>${h.tip}</small></span></a>`),
  ];

  return `
    ${hasSeed() ? `<div class="banner"><span>🧁 Você está vendo <b>dados de exemplo</b>.</span><button class="btn btn-sm btn-outline" data-action="clearSeed">Limpar</button></div>` : ''}
    <p class="muted" style="margin:0 0 10px">Olá! Hoje é ${WD_LONG[d.getDay()]}, ${fmtDate(t)}.</p>
    <div class="kpis">
      <div class="kpi"><div class="label">Vendas de hoje</div><div class="value">${money(dayTotal)}</div><div class="sub">${dayCount} venda(s)</div></div>
      <div class="kpi"><div class="label">Vendas do mês</div><div class="value">${money(ms.revenue)}</div><div class="sub">${ms.count} venda(s)</div></div>
      <div class="kpi ${ms.profit >= 0 ? 'good' : 'bad'}"><div class="label">Lucro estimado</div><div class="value">${money(ms.profit)}</div><div class="sub">já descontadas despesas</div></div>
      <div class="kpi"><div class="label">Ticket médio</div><div class="value">${money(ms.ticket)}</div><div class="sub">${MONTHS[d.getMonth()]}</div></div>
    </div>
    <a class="btn btn-block btn-lg" href="#vendas" style="margin-bottom:12px">${ICON.cart} Nova venda</a>
    <div class="card">
      <div class="card-title"><h2>Vendas — últimos 7 dias</h2><small>${money(sum(series, (s) => s.v))}</small></div>
      ${barChart(series, t)}
    </div>
    <div class="card">
      <div class="card-title"><h2>Top 5 do mês</h2><small>por quantidade</small></div>
      ${top.length ? hbars(top, (r) => r.qty, (r) => `${num(r.qty)} un · ${money(r.revenue)}`) : emptyState('📊', 'Nenhuma venda neste mês ainda.')}
    </div>
    <div class="card">
      <div class="card-title"><h2>Alertas e lembretes</h2></div>
      ${alerts.length ? alerts.join('') : emptyState('✅', 'Tudo em dia! Nenhum alerta.')}
    </div>`;
}

/* ---------- 6.2 Catálogo ---------- */
const catState = { q: '', cat: 'Todas' };
function viewCatalog() {
  const cats = [...new Set(db.products.map((p) => p.category))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  if (!cats.includes(catState.cat)) catState.cat = 'Todas';
  return `
    <div class="search">${ICON.search}<input type="search" id="catSearch" placeholder="Buscar produto…" value="${esc(catState.q)}" data-input="catSearch" autocomplete="off"></div>
    <div class="chips">${['Todas', ...cats].map((c) => `<button class="chip ${c === catState.cat ? 'active' : ''}" data-action="catFilter" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <div id="catList">${catalogList()}</div>
    <a class="fab" href="#produto">${ICON.plus}<span>Novo produto</span></a>`;
}
function catalogList() {
  const q = catState.q.trim().toLowerCase();
  const list = db.products
    .filter((p) => catState.cat === 'Todas' || p.category === catState.cat)
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))
    .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'pt-BR'));
  if (!list.length) return emptyState('🍰', db.products.length ? 'Nenhum produto encontrado.' : 'Nenhum produto cadastrado.<br>Toque em <b>Novo produto</b> para começar.');
  return list.map((p) => {
    const cost = productCost(p), m = marginPct(p.price, cost);
    return `<div class="card product-card ${p.active ? '' : 'inactive'}">
      ${thumbHtml(p)}
      <div class="info">
        <div class="name">${esc(p.name)}</div>
        <span class="badge">${esc(p.category)}</span> ${p.active ? '' : '<span class="badge red">Inativo</span>'}
        <div class="prices"><span>Venda <b>${money(p.price)}</b></span><span>Custo <b>${money(cost)}</b></span><span class="${marginClass(m)}">Margem ${pct(m)}</span></div>
      </div>
      <div class="actions">
        <label class="switch" aria-label="Ativar ou desativar ${esc(p.name)}"><input type="checkbox" ${p.active ? 'checked' : ''} data-change="toggleProduct" data-id="${p.id}"><span></span></label>
        <a class="icon-btn" href="#produto/${p.id}" aria-label="Editar">${ICON.edit}</a>
      </div>
    </div>`;
  }).join('');
}

/* ---------- 6.3 Adicionar / Editar produto ---------- */
let draft = null; // produto em edição
function viewProduct(id) {
  const p = id ? prod(id) : null;
  if (id && !p) { location.hash = '#catalogo'; return ''; }
  draft = p ? clone(p) : { id: null, name: '', category: '', photo: '', price: '', yield: 1, active: true, recipe: [] };
  setTitle(p ? 'Editar produto' : 'Novo produto');
  return `
    <form id="productForm" data-submit="saveProduct" novalidate>
      <div class="card">
        <div class="photo-pick">
          <div id="photoPrev">${thumbHtml(draft)}</div>
          <div class="stack grow">
            <label class="btn btn-sm btn-outline">📷 ${draft.photo ? 'Trocar foto' : 'Adicionar foto'}<input type="file" accept="image/*" data-change="pickPhoto" hidden></label>
            <button type="button" class="btn btn-sm btn-ghost ${draft.photo ? '' : 'hidden'}" id="btnRemovePhoto" data-action="removePhoto">Remover foto</button>
          </div>
        </div>
        <p class="hint">Foto opcional. Ela é reduzida automaticamente para economizar espaço.</p>
        <label class="field mt"><span>Nome <em>*</em></span><input id="pName" value="${esc(draft.name)}" placeholder="Ex.: Brigadeiro gourmet" data-input="draftField" data-field="name"></label>
        <label class="field"><span>Categoria <em>*</em></span><input id="pCat" list="catOptions" value="${esc(draft.category)}" placeholder="Ex.: Bolo, Torta, Brigadeiro…" data-input="draftField" data-field="category">
          <datalist id="catOptions">${[...new Set([...CATEGORIES, ...db.products.map((x) => x.category)])].map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        <div class="grid2">
          <label class="field"><span>Preço de venda (R$) <em>*</em></span><input id="pPrice" inputmode="decimal" value="${numField(draft.price)}" placeholder="0,00" data-input="draftNum" data-field="price"></label>
          <label class="field"><span>Rendimento</span><input id="pYield" inputmode="decimal" value="${numField(draft.yield)}" data-input="draftNum" data-field="yield"><div class="hint">unidades por receita</div></label>
        </div>
        <label class="row gap"><span class="switch"><input type="checkbox" id="pActive" ${draft.active ? 'checked' : ''} data-change="draftActive"><span></span></span> Produto ativo (aparece em Vendas)</label>
      </div>

      <div class="card">
        <div class="card-title"><h2>Ficha técnica</h2></div>
        <p class="hint" style="margin-top:-6px">Informe os insumos e quantidades da <b>receita inteira</b>. O custo por unidade = custo da receita ÷ rendimento.</p>
        <div id="recipeBox">${recipeRows()}</div>
        ${db.ingredients.length
          ? `<button type="button" class="btn btn-sm btn-outline" data-action="addRecipeRow">${ICON.plus} Adicionar insumo</button>`
          : `<p class="alert gold"><span class="emo">💡</span><span>Cadastre a matéria-prima na aba <a href="#insumos"><b>Insumos</b></a> para montar a ficha técnica.</span></p>`}
        <div class="cost-box mt" id="costBox">${costBoxHtml()}</div>
      </div>

      <button class="btn btn-block btn-lg" type="submit">Salvar produto</button>
      <div class="row gap mt">
        <a class="btn btn-outline grow" href="#catalogo">Cancelar</a>
        ${p ? `<button type="button" class="btn btn-danger grow" data-action="deleteProduct" data-id="${p.id}">${ICON.trash} Excluir</button>` : ''}
      </div>
    </form>`;
}
function recipeRows() {
  if (!draft.recipe.length) return '<p class="muted">Nenhum insumo na ficha técnica.</p>';
  const opts = [...db.ingredients].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return draft.recipe.map((r, idx) => {
    const i = ing(r.ingredientId);
    return `<div class="recipe-row">
      <select data-change="recipeIng" data-idx="${idx}" aria-label="Insumo">
        <option value="">Selecione…</option>
        ${opts.map((o) => `<option value="${o.id}" ${o.id === r.ingredientId ? 'selected' : ''}>${esc(o.name)} (${o.unit})</option>`).join('')}
      </select>
      <input inputmode="decimal" value="${numField(r.qty)}" placeholder="Qtd${i ? ' ' + i.unit : ''}" data-input="recipeQty" data-idx="${idx}" aria-label="Quantidade">
      <button type="button" class="icon-btn danger" data-action="removeRecipeRow" data-idx="${idx}" aria-label="Remover">${ICON.trash}</button>
      <div class="cost" id="rc${idx}">${recipeLineText(r)}</div>
    </div>`;
  }).join('');
}
function recipeLineText(r) {
  const i = ing(r.ingredientId);
  if (!i) return '';
  return `${num(r.qty || 0)} ${i.unit} × ${money(i.cost)}/${i.unit} = <b>${money(i.cost * (r.qty || 0))}</b>`;
}
function costBoxHtml() {
  const price = +draft.price || 0, y = +draft.yield > 0 ? +draft.yield : 1;
  const batch = recipeCost(draft.recipe, 1), unit = batch / y, m = marginPct(price, unit);
  return `<div class="summary-list">
    <div><span>Custo da receita</span><b>${money(batch)}</b></div>
    <div><span>Custo por unidade (÷ ${num(y)})</span><b>${money(unit)}</b></div>
    <div><span>Preço de venda</span><b>${money(price)}</b></div>
    <div class="total"><span>Margem</span><span class="${marginClass(m)}">${price ? pct(m) : '—'}</span></div>
    ${unit > 0 ? `<div class="hint"><span>Preço sugerido (custo × 3): <b>${money(unit * 3)}</b></span></div>` : ''}
  </div>`;
}

/* ---------- 6.4 Matéria-prima (insumos) ---------- */
const ingState = { q: '', low: false };
function viewIngredients() {
  const lowCount = lowStock().length;
  return `
    <div class="search">${ICON.search}<input type="search" id="ingSearch" placeholder="Buscar insumo ou fornecedor…" value="${esc(ingState.q)}" data-input="ingSearch" autocomplete="off"></div>
    <div class="chips">
      <button class="chip ${ingState.low ? '' : 'active'}" data-action="ingLow" data-v="0">Todos (${db.ingredients.length})</button>
      <button class="chip ${ingState.low ? 'active' : ''}" data-action="ingLow" data-v="1">⚠️ Abaixo do mínimo (${lowCount})</button>
    </div>
    <div id="ingList">${ingredientList()}</div>
    <button class="fab" data-action="editIngredient">${ICON.plus}<span>Novo insumo</span></button>`;
}
function ingredientList() {
  const q = ingState.q.trim().toLowerCase();
  const list = db.ingredients
    .filter((i) => !ingState.low || i.stock < i.minStock)
    .filter((i) => !q || i.name.toLowerCase().includes(q) || (i.supplier || '').toLowerCase().includes(q))
    .sort((a, b) => ((b.stock < b.minStock) - (a.stock < a.minStock)) || a.name.localeCompare(b.name, 'pt-BR'));
  if (!list.length) return emptyState('📦', db.ingredients.length ? 'Nenhum insumo encontrado.' : 'Nenhum insumo cadastrado.<br>Toque em <b>Novo insumo</b>.');
  return list.map((i) => {
    const isLow = i.stock < i.minStock;
    return `<div class="card ${isLow ? 'low' : ''}">
      <div class="row between gap">
        <div class="grow"><div class="item"><div class="grow"><div class="title">${esc(i.name)} ${isLow ? '<span class="badge red">Abaixo do mínimo</span>' : ''}</div>
          <div class="meta">${i.supplier ? 'Fornecedor: ' + esc(i.supplier) : 'Sem fornecedor'}</div></div></div></div>
        <button class="icon-btn" data-action="editIngredient" data-id="${i.id}" aria-label="Editar">${ICON.edit}</button>
        <button class="icon-btn danger" data-action="deleteIngredient" data-id="${i.id}" aria-label="Excluir">${ICON.trash}</button>
      </div>
      <div class="stock-line"><span>Estoque <b>${num(i.stock)} ${i.unit}</b></span><span>Mínimo <b>${num(i.minStock)} ${i.unit}</b></span><span>Custo <b>${money(i.cost)}/${i.unit}</b></span></div>
      <div class="btn-row">
        <button class="btn btn-sm" data-action="stockIn" data-id="${i.id}">＋ Entrada de compra</button>
        <button class="btn btn-sm btn-outline" data-action="stockAdjust" data-id="${i.id}">Ajuste de estoque</button>
      </div>
    </div>`;
  }).join('');
}

/* ---------- 6.5 Vendas do dia ---------- */
const saleState = { cart: [], date: today(), payment: 'Pix', client: '' };
function viewSales() {
  const s = saleState;
  return `
    <div class="card row gap">
      <label class="grow" style="font-weight:700">Data das vendas
        <input type="date" value="${s.date}" max="${today()}" data-change="saleDate" style="margin-top:4px"></label>
      ${s.date !== today() ? `<button class="btn btn-sm btn-outline" data-action="saleToday" style="margin-top:22px">Hoje</button>` : ''}
    </div>
    ${s.date !== today() ? `<p class="alert gold"><span class="emo">🗓️</span><span>Lançando vendas em <b>${fmtDate(s.date)}</b>.</span></p>` : ''}
    <h2>Toque no produto para vender</h2>
    <div class="tiles" id="tiles">${saleTiles()}</div>
    <div id="cartBox">${cartHtml()}</div>
    <div id="dayList">${dayListHtml()}</div>
    <div id="cartBar">${cartBarHtml()}</div>`;
}
function saleTiles() {
  const list = db.products.filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  if (!list.length) return `<div style="grid-column:1/-1">${emptyState('🍰', 'Nenhum produto ativo. Cadastre no <a href="#catalogo">Catálogo</a>.')}</div>`;
  return list.map((p) => {
    const inCart = saleState.cart.find((c) => c.productId === p.id);
    return `<button class="tile ${inCart ? 'in-cart' : ''}" data-action="addToCart" data-id="${p.id}">
      ${inCart ? `<span class="qty">${inCart.qty}</span>` : ''}
      ${thumbHtml(p)}<span class="tname">${esc(p.name)}</span><span class="tprice">${money(p.price)}</span></button>`;
  }).join('');
}
const cartTotal = () => sum(saleState.cart, (c) => { const p = prod(c.productId); return p ? p.price * c.qty : 0; });
function cartHtml() {
  const s = saleState;
  if (!s.cart.length) return '';
  return `<div class="card">
    <div class="card-title"><h2>Venda atual</h2><button class="btn btn-sm btn-ghost" data-action="clearCart">Limpar</button></div>
    ${s.cart.map((c) => { const p = prod(c.productId); return `<div class="item">
      <div class="grow"><div class="title">${esc(p.name)}</div><div class="meta">${money(p.price)} × ${c.qty} = <b>${money(p.price * c.qty)}</b></div></div>
      <div class="qty-ctrl"><button data-action="cartQty" data-id="${p.id}" data-d="-1" aria-label="Diminuir">−</button><b>${c.qty}</b><button data-action="cartQty" data-id="${p.id}" data-d="1" aria-label="Aumentar">+</button></div>
    </div>`; }).join('')}
    <h3 class="mt">Forma de pagamento</h3>
    <div class="chips pay">${PAYMENTS.map((pm) => `<button class="chip ${pm === s.payment ? 'active' : ''}" data-action="salePay" data-v="${pm}">${pm}</button>`).join('')}</div>
    <label class="field"><span>Cliente (opcional)</span><input list="clientList" value="${esc(s.client)}" placeholder="Nome do cliente" data-input="saleClient">
      <datalist id="clientList">${knownClients().map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
    <div class="total-line"><span>Total</span><span>${money(cartTotal())}</span></div>
  </div>`;
}
function cartBarHtml() {
  const s = saleState;
  if (!s.cart.length) return '';
  const n = sum(s.cart, (c) => c.qty);
  return `<div class="cartbar"><div class="grow"><strong>${money(cartTotal())}</strong><small>${n} item(ns) · ${s.payment}</small></div>
    <button class="btn" data-action="finishSale">✓ Finalizar</button></div>`;
}
function dayListHtml() {
  const list = salesOn(saleState.date).sort((a, b) => (b.time || '').localeCompare(a.time || ''));
  const total = sum(list, (s) => s.total);
  const byPay = PAYMENTS.map((pm) => ({ pm, v: sum(list.filter((s) => s.payment === pm), (s) => s.total) })).filter((x) => x.v);
  return `<div class="card">
    <div class="card-title"><h2>Vendas de ${saleState.date === today() ? 'hoje' : fmtDate(saleState.date)}</h2><span class="badge">${list.length}</span></div>
    ${list.length ? `
      <div class="total-line" style="padding-top:0"><span>Total do dia</span><span>${money(total)}</span></div>
      <div class="chips wrap">${byPay.map((x) => `<span class="badge blue">${x.pm}: ${money(x.v)}</span>`).join('')}</div>
      ${list.map((s) => `<div class="item">
        <div class="grow"><div class="title">${money(s.total)} <span class="badge">${s.payment}</span></div>
          <div class="meta">${s.time || ''} · ${s.items.map((i) => `${num(i.qty)}× ${esc(i.name)}`).join(', ')}${s.client ? ' · ' + esc(s.client) : ''}</div></div>
        <button class="icon-btn" data-action="editSale" data-id="${s.id}" aria-label="Editar venda">${ICON.edit}</button>
        <button class="icon-btn danger" data-action="deleteSale" data-id="${s.id}" aria-label="Excluir venda">${ICON.trash}</button>
      </div>`).join('')}`
    : emptyState('🛒', 'Nenhuma venda lançada neste dia.')}
  </div>`;
}
function renderSaleParts() {
  $('#tiles').innerHTML = saleTiles();
  $('#cartBox').innerHTML = cartHtml();
  $('#cartBar').innerHTML = cartBarHtml();
}

/* ---------- 6.6 Fechamento do mês ---------- */
let closeMonth = thisMonth();
function viewClosing() {
  const m = closeMonth, ms = monthSummary(m);
  const byProduct = productTotals(ms.sales);
  const byPay = PAYMENTS.map((pm) => { const l = ms.sales.filter((s) => s.payment === pm); return { pm, count: l.length, v: sum(l, (s) => s.total) }; });
  const weeks = weeksOfMonth(m, ms.sales);
  const marginTotal = ms.revenue ? ms.profit / ms.revenue * 100 : 0;

  return `
    <div class="print-only"><h1>Lima Gourmet — Fechamento de ${monthLabel(m)}</h1><p>Gerado em ${fmtDate(today())} às ${nowTime()}</p></div>
    <div class="card row gap no-print">
      <button class="icon-btn" data-action="closeMonthNav" data-d="-1" aria-label="Mês anterior">${ICON.left}</button>
      <input type="month" class="grow" value="${m}" data-change="closeMonth" aria-label="Mês e ano">
      <button class="icon-btn" data-action="closeMonthNav" data-d="1" aria-label="Próximo mês">${ICON.right}</button>
    </div>
    <h2>${monthLabel(m)}</h2>
    <div class="kpis">
      <div class="kpi"><div class="label">Faturamento</div><div class="value">${money(ms.revenue)}</div><div class="sub">${ms.count} venda(s)</div></div>
      <div class="kpi"><div class="label">Custo insumos</div><div class="value">${money(ms.cost)}</div><div class="sub">dos produtos vendidos</div></div>
      <div class="kpi"><div class="label">Despesas extras</div><div class="value">${money(ms.expenses)}</div><div class="sub">${ms.expensesList.length} lançamento(s)</div></div>
      <div class="kpi ${ms.profit >= 0 ? 'good' : 'bad'}"><div class="label">Lucro líquido</div><div class="value">${money(ms.profit)}</div><div class="sub">margem ${pct(marginTotal)}</div></div>
    </div>

    <div class="card">
      <div class="card-title"><h2>Resumo</h2></div>
      <div class="summary-list">
        <div><span>Faturamento</span><b>${money(ms.revenue)}</b></div>
        <div><span>(−) Custo dos insumos vendidos</span><b>${money(ms.cost)}</b></div>
        <div><span>(−) Despesas extras</span><b>${money(ms.expenses)}</b></div>
        <div class="total"><span>(=) Lucro líquido</span><span class="${ms.profit >= 0 ? 'm-good' : 'm-bad'}">${money(ms.profit)}</span></div>
        <div><span>Ticket médio</span><b>${money(ms.ticket)}</b></div>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><h2>Despesas extras</h2></div>
      <form class="no-print" data-submit="addExpense" novalidate>
        <div class="grid2">
          <label class="field"><span>Descrição <em>*</em></span><input id="expDesc" placeholder="Ex.: gás, entrega"></label>
          <label class="field"><span>Valor (R$) <em>*</em></span><input id="expVal" inputmode="decimal" placeholder="0,00"></label>
        </div>
        <button class="btn btn-sm btn-block" type="submit">${ICON.plus} Lançar despesa</button>
      </form>
      <div class="mt">${ms.expensesList.length ? ms.expensesList.map((e) => `<div class="item"><div class="grow"><div class="title">${esc(e.desc)}</div></div><b>${money(e.value)}</b>
        <button class="icon-btn danger no-print" data-action="deleteExpense" data-id="${e.id}" aria-label="Excluir despesa">${ICON.trash}</button></div>`).join('')
        : '<p class="muted">Nenhuma despesa lançada.</p>'}</div>
    </div>

    <div class="card">
      <div class="card-title"><h2>Vendas por produto</h2></div>
      ${byProduct.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Produto</th><th class="num">Qtd</th><th class="num">Faturamento</th><th class="num">Lucro bruto</th></tr></thead>
        <tbody>${byProduct.map((r) => `<tr><td>${esc(r.name)}</td><td class="num">${num(r.qty)}</td><td class="num">${money(r.revenue)}</td><td class="num">${money(r.revenue - r.cost)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Total</td><td class="num">${num(sum(byProduct, (r) => r.qty))}</td><td class="num">${money(ms.revenue)}</td><td class="num">${money(ms.revenue - ms.cost)}</td></tr></tfoot>
      </table></div>` : emptyState('📊', 'Sem vendas neste mês.')}
    </div>

    <div class="card">
      <div class="card-title"><h2>Por forma de pagamento</h2></div>
      <table><thead><tr><th>Forma</th><th class="num">Vendas</th><th class="num">Total</th><th class="num">%</th></tr></thead>
      <tbody>${byPay.map((x) => `<tr><td>${x.pm}</td><td class="num">${x.count}</td><td class="num">${money(x.v)}</td><td class="num">${pct(ms.revenue ? x.v / ms.revenue * 100 : 0)}</td></tr>`).join('')}</tbody></table>
    </div>

    <div class="card">
      <div class="card-title"><h2>Por semana</h2></div>
      ${hbars(weeks, (w) => w.v, (w) => `${w.count} venda(s) · ${money(w.v)}`)}
    </div>

    <div class="row gap no-print">
      <button class="btn grow" data-action="printClosing">${ICON.print} PDF / Imprimir</button>
      <button class="btn btn-outline grow" data-action="csvClosing">${ICON.download} CSV</button>
    </div>`;
}
/** Semanas do mês: 1–7, 8–14, 15–21, 22–28, 29–fim. */
function weeksOfMonth(m, sales) {
  const last = daysInMonth(m), weeks = [];
  for (let w = 0; w * 7 < last; w++) {
    const a = w * 7 + 1, b = Math.min(a + 6, last);
    const l = sales.filter((s) => { const d = +s.date.slice(8, 10); return d >= a && d <= b; });
    weeks.push({ name: `Semana ${w + 1} (${pad(a)} a ${pad(b)})`, count: l.length, v: sum(l, (s) => s.total), sales: l });
  }
  return weeks;
}

/* ---------- 6.7 Eventos e encomendas ---------- */
const evState = { month: thisMonth(), day: null, filter: 'proximos' };
function viewEvents() {
  const m = evState.month;
  const hols = holidaysBetween(m + '-01', m + '-' + pad(daysInMonth(m)));
  return `
    <div class="card">
      <div class="cal-head">
        <button class="icon-btn" data-action="evMonth" data-d="-1" aria-label="Mês anterior">${ICON.left}</button>
        <h2>${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}</h2>
        <button class="icon-btn" data-action="evMonth" data-d="1" aria-label="Próximo mês">${ICON.right}</button>
      </div>
      ${calendarHtml(m, hols)}
      ${hols.length ? `<div class="mt">${hols.map((h) => `<div class="alert gold"><span class="emo">${h.emo}</span><span><b>${h.name}</b> — ${fmtDate(h.date)} (${relDays(h.date)})<br><small>Lembrete: ${h.tip}</small></span></div>`).join('')}</div>` : ''}
    </div>
    <div class="chips">
      ${[['proximos', 'Próximos'], ['todos', 'Todos'], ['pendente', 'Pendentes'], ['confirmado', 'Confirmados'], ['entregue', 'Entregues']]
        .map(([k, l]) => `<button class="chip ${evState.filter === k && !evState.day ? 'active' : ''}" data-action="evFilter" data-v="${k}">${l}</button>`).join('')}
    </div>
    ${evState.day ? `<div class="banner"><span>Eventos em <b>${fmtDate(evState.day)}</b></span><button class="btn btn-sm btn-outline" data-action="evDay" data-date="">Ver todos</button></div>` : ''}
    <div id="evList">${eventList()}</div>
    <button class="fab" data-action="editEvent">${ICON.plus}<span>Novo evento</span></button>`;
}
function calendarHtml(m, hols) {
  const [y, mm] = m.split('-').map(Number);
  const firstDow = new Date(y, mm - 1, 1).getDay(), last = daysInMonth(m), t = today();
  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push('<span class="day out"></span>');
  for (let d = 1; d <= last; d++) {
    const date = `${m}-${pad(d)}`;
    const evs = db.events.filter((e) => e.date === date);
    const hol = hols.find((h) => h.date === date);
    const cls = ['day', date === t && 'today', hol && 'holiday', evState.day === date && 'selected'].filter(Boolean).join(' ');
    cells.push(`<button class="${cls}" data-action="evDay" data-date="${date}" aria-label="${fmtDate(date)}${hol ? ' - ' + hol.name : ''}${evs.length ? ' - ' + evs.length + ' evento(s)' : ''}">
      ${hol ? `<span class="hemo">${hol.emo}</span>` : ''}${d}<span class="dots">${evs.slice(0, 3).map(() => '<i></i>').join('')}</span></button>`);
  }
  return `<div class="cal">${['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((w) => `<span class="wd">${w}</span>`).join('')}${cells.join('')}</div>`;
}
function eventList() {
  const t = today();
  let list = [...db.events];
  if (evState.day) list = list.filter((e) => e.date === evState.day);
  else if (evState.filter === 'proximos') list = list.filter((e) => e.status !== 'entregue' || e.date >= t);
  else if (evState.filter !== 'todos') list = list.filter((e) => e.status === evState.filter);
  list.sort(byDateTime);
  if (evState.filter === 'entregue' && !evState.day) list.reverse();
  if (!list.length) return emptyState('📅', 'Nenhum evento ou encomenda aqui.<br>Toque em <b>Novo evento</b>.');
  return list.map((e) => {
    const late = e.status !== 'entregue' && e.date < t;
    const rest = (e.value || 0) - (e.deposit || 0);
    return `<div class="card ${late ? 'low' : ''}">
      <div class="row between gap">
        <div class="grow"><div class="title" style="font-weight:800">${esc(e.name)}</div>
          <div class="meta muted">${e.client ? '👤 ' + esc(e.client) + ' · ' : ''}📅 ${fmtDate(e.date)}${e.time ? ' às ' + e.time : ''} <b>(${relDays(e.date)})</b></div></div>
        <span class="badge ${STATUS[e.status].cls}">${STATUS[e.status].label}</span>
      </div>
      ${e.items.length ? `<div class="meta mt">${e.items.map((i) => { const p = prod(i.productId); return `${num(i.qty)}× ${esc(p ? p.name : 'Produto removido')}`; }).join(' · ')}</div>` : ''}
      ${e.notes ? `<div class="meta"><i>${esc(e.notes)}</i></div>` : ''}
      <div class="stock-line mt"><span>Valor <b>${money(e.value)}</b></span><span>Sinal <b>${money(e.deposit)}</b></span><span>A receber <b class="${rest > 0 ? 'm-mid' : 'm-good'}">${money(rest)}</b></span></div>
      <div class="row gap">
        <select class="grow" data-change="eventStatus" data-id="${e.id}" aria-label="Status">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === e.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
        <button class="icon-btn" data-action="editEvent" data-id="${e.id}" aria-label="Editar">${ICON.edit}</button>
        <button class="icon-btn danger" data-action="deleteEvent" data-id="${e.id}" aria-label="Excluir">${ICON.trash}</button>
      </div>
      ${e.status === 'entregue' && !e.saleId ? `<button class="btn btn-sm btn-outline btn-block mt" data-action="eventToSale" data-id="${e.id}">💰 Lançar como venda</button>` : ''}
      ${e.saleId ? '<p class="hint">✓ Lançado nas vendas</p>' : ''}
    </div>`;
  }).join('');
}

/* ---------- 6.8 Configurações e backup ---------- */
let installPrompt = null;
function viewConfig() {
  const bytes = new Blob([localStorage.getItem(STORAGE_KEY) || '']).size;
  return `
    <div class="card">
      <h2>Exportar todos os dados</h2>
      <p class="muted">Uma planilha Excel (.xlsx) com <b>tudo</b>: resumo mensal, vendas, produtos, ficha técnica, insumos, eventos e despesas — uma aba para cada. Abre no Excel e no Google Planilhas.</p>
      <div class="stack">
        <button class="btn btn-block btn-lg" data-action="exportAll">${ICON.download} Exportar tudo (Excel)</button>
        <button class="btn btn-block btn-outline" data-action="shareAll">📤 Compartilhar planilha</button>
        <label class="btn btn-block btn-outline">${ICON.upload} Importar planilha<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-change="importXlsx" hidden></label>
      </div>
      <p class="hint">Para passar os dados para outro celular: <b>Compartilhar planilha</b> aqui → no outro aparelho, <b>Importar planilha</b>. A importação substitui os dados do aparelho que recebe.</p>
    </div>
    <div class="card">
      <h2>Backup dos dados</h2>
      <p class="muted">Seus dados ficam só neste aparelho. Faça backup com frequência (ex.: toda semana) e guarde no Google Drive ou WhatsApp.</p>
      <div class="stack">
        <button class="btn btn-block btn-outline" data-action="exportJson">${ICON.download} Exportar backup (JSON)</button>
        <label class="btn btn-block btn-outline">${ICON.upload} Importar backup<input type="file" accept="application/json,.json" data-change="importJson" hidden></label>
      </div>
    </div>
    <div class="card">
      <h2>Planilhas separadas (CSV)</h2>
      <p class="muted">Um arquivo por assunto, se preferir.</p>
      <div class="stack">
        <button class="btn btn-block btn-outline" data-action="csvSales">${ICON.download} Vendas (todas)</button>
        <button class="btn btn-block btn-outline" data-action="csvProducts">${ICON.download} Produtos e margens</button>
        <button class="btn btn-block btn-outline" data-action="csvIngredients">${ICON.download} Matéria-prima e estoque</button>
        <button class="btn btn-block btn-outline" data-action="csvEvents">${ICON.download} Eventos e encomendas</button>
      </div>
    </div>
    <div class="card">
      <h2>Dados de exemplo</h2>
      <p class="muted">Use para testar o app. A limpeza remove <b>somente</b> os registros de exemplo.</p>
      <div class="stack">
        <button class="btn btn-block btn-outline" data-action="loadSeed">🧁 Carregar dados de exemplo</button>
        <button class="btn btn-block btn-outline" data-action="clearSeed" ${hasSeed() ? '' : 'disabled'}>🧹 Limpar dados de exemplo</button>
      </div>
    </div>
    <div class="card">
      <h2>Instalar no celular</h2>
      ${installPrompt ? `<button class="btn btn-block" data-action="install">📲 Instalar Lima Gourmet</button>` : ''}
      <p class="muted"><b>Android (Chrome):</b> menu ⋮ → <i>Instalar app</i> ou <i>Adicionar à tela inicial</i>.<br>
      <b>iPhone (Safari):</b> botão Compartilhar ⬆️ → <i>Adicionar à Tela de Início</i>.</p>
    </div>
    <div class="card">
      <h2>Zona de perigo</h2>
      <button class="btn btn-block btn-danger" data-action="wipeAll">${ICON.trash} Apagar todos os dados</button>
    </div>
    <p class="center muted"><small>Lima Gourmet v${APP_VERSION} · ${(bytes / 1024).toFixed(0)} KB usados · funciona offline</small></p>`;
}

/* =====================================================================
   7. AÇÕES — delegação de eventos (data-action / data-change / data-input / data-submit)
   ===================================================================== */
const actions = {
  closeModal,

  /* --- Catálogo --- */
  catFilter(ds) { catState.cat = ds.cat; refresh(); },
  async clearSeed() {
    if (!await confirmDialog('Remover todos os dados de exemplo?\nSeus próprios cadastros serão mantidos.', { ok: 'Limpar', danger: true })) return;
    clearSeed(); toast('Dados de exemplo removidos.', 'ok'); refresh();
  },
  async loadSeed() {
    if (hasSeed() && !await confirmDialog('Já existem dados de exemplo. Carregar outra vez (vai duplicar)?')) return;
    loadSeed(); toast('Dados de exemplo carregados.', 'ok'); location.hash = '#dashboard';
  },

  /* --- Produto --- */
  addRecipeRow() { draft.recipe.push({ ingredientId: '', qty: '' }); $('#recipeBox').innerHTML = recipeRows(); },
  removeRecipeRow(ds) { draft.recipe.splice(+ds.idx, 1); $('#recipeBox').innerHTML = recipeRows(); $('#costBox').innerHTML = costBoxHtml(); },
  removePhoto() { draft.photo = ''; $('#photoPrev').innerHTML = thumbHtml(draft); $('#btnRemovePhoto').classList.add('hidden'); },
  async deleteProduct(ds) {
    const p = prod(ds.id);
    const nEv = db.events.filter((e) => e.status !== 'entregue' && e.items.some((i) => i.productId === p.id)).length;
    const msg = `Excluir "${p.name}"?` + (nEv ? `\nEle está em ${nEv} evento(s) em aberto.` : '') + '\nO histórico de vendas é mantido. Dica: você pode só desativar.';
    if (!await confirmDialog(msg, { ok: 'Excluir', danger: true })) return;
    db.products = db.products.filter((x) => x.id !== p.id);
    save(); toast('Produto excluído.'); location.hash = '#catalogo';
  },

  /* --- Insumos --- */
  ingLow(ds) { ingState.low = ds.v === '1'; refresh(); },
  editIngredient(ds) {
    const i = ds.id ? ing(ds.id) : null;
    openModal(`${modalHead(i ? 'Editar insumo' : 'Novo insumo')}
      <form data-submit="saveIngredient" data-id="${i ? i.id : ''}" novalidate>
        <label class="field"><span>Nome <em>*</em></span><input id="iName" value="${esc(i?.name)}" placeholder="Ex.: Leite condensado"></label>
        <div class="grid2">
          <label class="field"><span>Unidade <em>*</em></span><select id="iUnit">${UNITS.map((u) => `<option ${i?.unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
          <label class="field"><span>Custo por unidade (R$) <em>*</em></span><input id="iCost" inputmode="decimal" value="${numField(i?.cost)}" placeholder="0,00"></label>
          <label class="field"><span>Estoque atual</span><input id="iStock" inputmode="decimal" value="${numField(i?.stock ?? 0)}"></label>
          <label class="field"><span>Estoque mínimo</span><input id="iMin" inputmode="decimal" value="${numField(i?.minStock ?? 0)}"></label>
        </div>
        <label class="field"><span>Fornecedor</span><input id="iSup" value="${esc(i?.supplier)}" placeholder="Opcional"></label>
        <button class="btn btn-block btn-lg" type="submit">Salvar</button>
      </form>`);
  },
  async deleteIngredient(ds) {
    const i = ing(ds.id);
    const used = db.products.filter((p) => p.recipe.some((r) => r.ingredientId === i.id));
    const msg = `Excluir "${i.name}"?` + (used.length ? `\nEle será removido da ficha técnica de: ${used.map((p) => p.name).join(', ')}.` : '');
    if (!await confirmDialog(msg, { ok: 'Excluir', danger: true })) return;
    used.forEach((p) => { p.recipe = p.recipe.filter((r) => r.ingredientId !== i.id); });
    db.ingredients = db.ingredients.filter((x) => x.id !== i.id);
    save(); toast('Insumo excluído.'); refresh();
  },
  stockIn(ds) {
    const i = ing(ds.id);
    openModal(`${modalHead('Entrada de compra')}
      <p><b>${esc(i.name)}</b><br><span class="muted">Estoque atual: ${num(i.stock)} ${i.unit} · custo ${money(i.cost)}/${i.unit}</span></p>
      <form data-submit="saveStockIn" data-id="${i.id}" novalidate>
        <div class="grid2">
          <label class="field"><span>Quantidade comprada (${i.unit}) <em>*</em></span><input id="sQty" inputmode="decimal" placeholder="0"></label>
          <label class="field"><span>Valor total pago (R$)</span><input id="sPaid" inputmode="decimal" placeholder="Opcional"></label>
        </div>
        <label class="row gap field"><input type="checkbox" id="sUpd" checked> Atualizar custo por unidade com o preço desta compra</label>
        <button class="btn btn-block btn-lg" type="submit">Registrar entrada</button>
      </form>`);
    setTimeout(() => $('#sQty')?.focus(), 250);
  },
  stockAdjust(ds) {
    const i = ing(ds.id);
    openModal(`${modalHead('Ajuste de estoque')}
      <p><b>${esc(i.name)}</b><br><span class="muted">Estoque no sistema: ${num(i.stock)} ${i.unit}</span></p>
      <form data-submit="saveStockAdjust" data-id="${i.id}" novalidate>
        <label class="field"><span>Estoque real contado (${i.unit}) <em>*</em></span><input id="aQty" inputmode="decimal" value="${numField(i.stock)}"></label>
        <p class="hint">Use para corrigir perdas, quebras ou após contar o estoque.</p>
        <button class="btn btn-block btn-lg" type="submit">Salvar ajuste</button>
      </form>`);
  },

  /* --- Vendas --- */
  addToCart(ds) {
    const c = saleState.cart.find((x) => x.productId === ds.id);
    if (c) c.qty++; else saleState.cart.push({ productId: ds.id, qty: 1 });
    renderSaleParts();
  },
  cartQty(ds) {
    const c = saleState.cart.find((x) => x.productId === ds.id);
    if (!c) return;
    c.qty += +ds.d;
    if (c.qty <= 0) saleState.cart = saleState.cart.filter((x) => x !== c);
    renderSaleParts();
  },
  clearCart() { saleState.cart = []; saleState.client = ''; renderSaleParts(); },
  salePay(ds) { saleState.payment = ds.v; renderSaleParts(); },
  saleToday() { saleState.date = today(); refresh(); },
  finishSale() {
    const s = saleState;
    if (!s.cart.length) return toast('Adicione ao menos um produto.', 'error');
    const { sale, neg } = createSale({ items: buildSaleItems(s.cart), payment: s.payment, client: s.client.trim(), date: s.date,
      time: s.date === today() ? nowTime() : '12:00' });
    s.cart = []; s.client = ''; s.payment = 'Pix';
    renderSaleParts();
    $('#dayList').innerHTML = dayListHtml();
    if (neg.length) toast(`Venda de ${money(sale.total)} registrada. Atenção: estoque negativo de ${neg.join(', ')}.`, 'error');
    else toast(`✓ Venda de ${money(sale.total)} registrada!`, 'ok');
  },
  async deleteSale(ds) {
    const s = db.sales.find((x) => x.id === ds.id);
    if (!await confirmDialog(`Excluir a venda de ${money(s.total)} (${s.time})?\nOs insumos voltam para o estoque.`, { ok: 'Excluir', danger: true })) return;
    deleteSale(s.id); toast('Venda excluída.'); $('#dayList').innerHTML = dayListHtml();
  },
  editSale(ds) {
    const s = db.sales.find((x) => x.id === ds.id);
    openModal(`${modalHead('Editar venda')}
      <form data-submit="saveSaleEdit" data-id="${s.id}" novalidate>
        ${s.items.map((i, idx) => `<div class="item"><div class="grow"><div class="title">${esc(i.name)}</div><div class="meta">${money(i.price)} cada</div></div>
          <input style="width:90px" inputmode="decimal" id="eq${idx}" value="${numField(i.qty)}" aria-label="Quantidade"></div>`).join('')}
        <p class="hint">Coloque 0 para remover um item.</p>
        <h3 class="mt">Forma de pagamento</h3>
        <div class="chips pay">${PAYMENTS.map((pm) => `<label class="chip ${pm === s.payment ? 'active' : ''}" style="display:flex;align-items:center;justify-content:center">
          <input type="radio" name="ePay" value="${pm}" ${pm === s.payment ? 'checked' : ''} hidden data-change="radioChip">${pm}</label>`).join('')}</div>
        <div class="grid2">
          <label class="field"><span>Cliente</span><input id="eClient" value="${esc(s.client)}"></label>
          <label class="field"><span>Data</span><input type="date" id="eDate" value="${s.date}" max="${today()}"></label>
        </div>
        <button class="btn btn-block btn-lg" type="submit">Salvar alterações</button>
      </form>`);
  },

  /* --- Fechamento --- */
  closeMonthNav(ds) { closeMonth = addMonths(closeMonth, +ds.d); refresh(); },
  async deleteExpense(ds) {
    const e = db.expenses.find((x) => x.id === ds.id);
    if (!await confirmDialog(`Excluir a despesa "${e.desc}" (${money(e.value)})?`, { ok: 'Excluir', danger: true })) return;
    db.expenses = db.expenses.filter((x) => x.id !== e.id); save(); refresh();
  },
  printClosing() { window.print(); },
  csvClosing() { exportClosingCsv(closeMonth); },

  /* --- Eventos --- */
  evMonth(ds) { evState.month = addMonths(evState.month, +ds.d); evState.day = null; refresh(); },
  evDay(ds) { evState.day = ds.date && evState.day !== ds.date ? ds.date : null; refresh(); },
  evFilter(ds) { evState.filter = ds.v; evState.day = null; refresh(); },
  editEvent(ds) {
    const e = ds.id ? db.events.find((x) => x.id === ds.id) : null;
    evDraft = e ? clone(e) : { id: null, name: '', client: '', date: evState.day || today(), time: '', items: [], value: '', deposit: 0, status: 'pendente', notes: '' };
    openModal(`${modalHead(e ? 'Editar evento' : 'Novo evento / encomenda')}
      <form data-submit="saveEvent" novalidate>
        <label class="field"><span>Nome do evento ou encomenda <em>*</em></span><input id="evName" value="${esc(evDraft.name)}" placeholder="Ex.: Aniversário da Maria"></label>
        <label class="field"><span>Cliente</span><input id="evClient" list="evClients" value="${esc(evDraft.client)}" placeholder="Nome do cliente">
          <datalist id="evClients">${knownClients().map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        <div class="grid2">
          <label class="field"><span>Data <em>*</em></span><input type="date" id="evDate" value="${evDraft.date}"></label>
          <label class="field"><span>Hora</span><input type="time" id="evTime" value="${evDraft.time}"></label>
        </div>
        <h3>Produtos e quantidades</h3>
        <div id="evItems">${evItemsHtml()}</div>
        <button type="button" class="btn btn-sm btn-outline" data-action="evAddItem">${ICON.plus} Adicionar produto</button>
        <p class="hint" id="evSuggest">${evSuggestHtml()}</p>
        <div class="grid2 mt">
          <label class="field"><span>Valor total (R$) <em>*</em></span><input id="evValue" inputmode="decimal" value="${numField(evDraft.value)}" placeholder="0,00"></label>
          <label class="field"><span>Sinal pago (R$)</span><input id="evDeposit" inputmode="decimal" value="${numField(evDraft.deposit)}" placeholder="0,00"></label>
        </div>
        <label class="field"><span>Status</span><select id="evStatus">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === evDraft.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select></label>
        <label class="field"><span>Observações</span><textarea id="evNotes" placeholder="Sabores, decoração, endereço…">${esc(evDraft.notes)}</textarea></label>
        <button class="btn btn-block btn-lg" type="submit">Salvar evento</button>
      </form>`);
  },
  evAddItem() { syncEvItems(); evDraft.items.push({ productId: '', qty: 1 }); $('#evItems').innerHTML = evItemsHtml(); },
  evRemoveItem(ds) { syncEvItems(); evDraft.items.splice(+ds.idx, 1); $('#evItems').innerHTML = evItemsHtml(); $('#evSuggest').innerHTML = evSuggestHtml(); },
  evUseSuggest() { syncEvItems(); $('#evValue').value = numField(round(eventValueSuggest(evDraft.items))); },
  async deleteEvent(ds) {
    const e = db.events.find((x) => x.id === ds.id);
    if (!await confirmDialog(`Excluir o evento "${e.name}" de ${fmtDate(e.date)}?` + (e.saleId ? '\nA venda já lançada será mantida.' : ''), { ok: 'Excluir', danger: true })) return;
    db.events = db.events.filter((x) => x.id !== e.id); save(); toast('Evento excluído.'); refresh();
  },
  eventToSale(ds) {
    const e = db.events.find((x) => x.id === ds.id);
    const date = e.date <= today() ? e.date : today();
    openModal(`${modalHead('Lançar pedido como venda')}
      <p><b>${esc(e.name)}</b> — ${money(e.value)}<br><span class="muted">Entra no faturamento e dá baixa no estoque dos insumos.</span></p>
      <form data-submit="saveEventSale" data-id="${e.id}" novalidate>
        <h3>Forma de pagamento</h3>
        <div class="chips pay">${PAYMENTS.map((pm, k) => `<label class="chip ${k === 0 ? 'active' : ''}" style="display:flex;align-items:center;justify-content:center">
          <input type="radio" name="esPay" value="${pm}" ${k === 0 ? 'checked' : ''} hidden data-change="radioChip">${pm}</label>`).join('')}</div>
        <label class="field"><span>Data da venda</span><input type="date" id="esDate" value="${date}" max="${today()}"></label>
        <button class="btn btn-block btn-lg" type="submit">Lançar venda</button>
      </form>`);
  },

  /* --- Configurações --- */
  exportJson,
  exportAll: exportAllXlsx,
  shareAll: shareAllXlsx,
  csvSales: exportSalesCsv,
  csvProducts: exportProductsCsv,
  csvIngredients: exportIngredientsCsv,
  csvEvents: exportEventsCsv,
  async install() { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; refresh(); },
  async wipeAll() {
    if (!await confirmDialog('Apagar TODOS os dados deste aparelho?\nIsso não pode ser desfeito. Faça um backup antes.', { ok: 'Apagar tudo', danger: true })) return;
    if (!await confirmDialog('Tem certeza absoluta?', { ok: 'Sim, apagar', danger: true })) return;
    db = emptyDb(); save(); saleState.cart = []; toast('Todos os dados foram apagados.'); location.hash = '#dashboard'; navigate();
  },
};

// --- Eventos: itens dinâmicos do formulário ---
let evDraft = null;
function evItemsHtml() {
  if (!evDraft.items.length) return '<p class="muted">Nenhum produto adicionado.</p>';
  const opts = [...db.products].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return evDraft.items.map((it, idx) => `<div class="recipe-row">
    <select data-change="evItemChange" data-idx="${idx}" id="evp${idx}" aria-label="Produto"><option value="">Selecione…</option>
      ${opts.map((p) => `<option value="${p.id}" ${p.id === it.productId ? 'selected' : ''}>${esc(p.name)} (${money(p.price)})</option>`).join('')}</select>
    <input inputmode="decimal" id="evq${idx}" value="${numField(it.qty)}" data-input="evItemChange" aria-label="Quantidade">
    <button type="button" class="icon-btn danger" data-action="evRemoveItem" data-idx="${idx}" aria-label="Remover">${ICON.trash}</button></div>`).join('');
}
function syncEvItems() {
  evDraft.items.forEach((it, idx) => {
    const p = $('#evp' + idx), q = $('#evq' + idx);
    if (p) it.productId = p.value;
    if (q) it.qty = parseNum(q.value) || 0;
  });
}
function evSuggestHtml() {
  const v = eventValueSuggest(evDraft.items);
  return v ? `Valor pelos preços do catálogo: <b>${money(v)}</b> <button type="button" class="btn btn-sm btn-ghost" data-action="evUseSuggest">Usar este valor</button>` : '';
}

// --- Handlers de change / input ---
const changeHandlers = {
  async toggleProduct(el) { const p = prod(el.dataset.id); p.active = el.checked; save(); toast(p.active ? 'Produto ativado.' : 'Produto desativado.'); $('#catList').innerHTML = catalogList(); },
  draftActive(el) { draft.active = el.checked; },
  async pickPhoto(el) {
    const f = el.files[0];
    if (!f) return;
    try {
      draft.photo = await resizeImage(f);
      $('#photoPrev').innerHTML = thumbHtml(draft);
      $('#btnRemovePhoto').classList.remove('hidden');
    } catch { toast('Não foi possível ler a imagem.', 'error'); }
  },
  recipeIng(el) { draft.recipe[+el.dataset.idx].ingredientId = el.value; el.classList.remove('invalid'); $('#recipeBox').innerHTML = recipeRows(); $('#costBox').innerHTML = costBoxHtml(); },
  saleDate(el) { if (el.value) { saleState.date = el.value > today() ? today() : el.value; refresh(); } },
  closeMonth(el) { if (el.value) { closeMonth = el.value; refresh(); } },
  eventStatus(el) {
    const e = db.events.find((x) => x.id === el.dataset.id);
    e.status = el.value; save();
    refresh();
    if (e.status === 'entregue' && !e.saleId) actions.eventToSale({ id: e.id });
  },
  evItemChange() { syncEvItems(); $('#evSuggest').innerHTML = evSuggestHtml(); },
  radioChip(el) { $$(`input[name="${el.name}"]`).forEach((r) => r.parentElement.classList.toggle('active', r.checked)); },
  importJson(el) { const f = el.files[0]; if (f) importJson(f); el.value = ''; },
  importXlsx(el) { const f = el.files[0]; if (f) importXlsx(f); el.value = ''; },
};
const inputHandlers = {
  catSearch(el) { catState.q = el.value; $('#catList').innerHTML = catalogList(); },
  ingSearch(el) { ingState.q = el.value; $('#ingList').innerHTML = ingredientList(); },
  draftField(el) { draft[el.dataset.field] = el.value; },
  draftNum(el) { const v = parseNum(el.value); draft[el.dataset.field] = isNaN(v) ? '' : v; $('#costBox').innerHTML = costBoxHtml(); },
  recipeQty(el) {
    const r = draft.recipe[+el.dataset.idx], v = parseNum(el.value);
    r.qty = isNaN(v) ? '' : v;
    $('#rc' + el.dataset.idx).innerHTML = recipeLineText(r);
    $('#costBox').innerHTML = costBoxHtml();
  },
  saleClient(el) { saleState.client = el.value; },
  evItemChange: () => changeHandlers.evItemChange(),
};

// --- Envio de formulários ---
const submitHandlers = {
  saveProduct() {
    if (!requireField('pName', 'Informe o nome do produto.')) return;
    if (!requireField('pCat', 'Informe a categoria.')) return;
    const price = requireNum('pPrice', 'Informe um preço de venda válido.');
    if (price === null) return;
    const y = parseNum($('#pYield').value);
    if (isNaN(y) || y <= 0) return invalid($('#pYield'), 'Rendimento deve ser maior que zero.');
    for (let k = 0; k < draft.recipe.length; k++) {
      const r = draft.recipe[k], row = $$('#recipeBox .recipe-row')[k];
      if (!r.ingredientId) return invalid(row.querySelector('select'), `Selecione o insumo da linha ${k + 1} da ficha técnica.`);
      if (!(r.qty > 0)) return invalid(row.querySelector('input'), `Informe a quantidade da linha ${k + 1} da ficha técnica.`);
    }
    const data = { ...draft, name: $('#pName').value.trim(), category: $('#pCat').value.trim(), price: round(price), yield: y };
    if (data.id) {
      const p = prod(data.id);
      delete data.seed; Object.assign(p, data);
    } else {
      data.id = uid();
      db.products.push(data);
    }
    save(); toast('Produto salvo!', 'ok'); location.hash = '#catalogo';
  },
  saveIngredient(form) {
    if (!requireField('iName', 'Informe o nome do insumo.')) return;
    const cost = requireNum('iCost', 'Informe o custo por unidade.');
    if (cost === null) return;
    const stock = parseNum($('#iStock').value || '0'), minStock = parseNum($('#iMin').value || '0');
    if (isNaN(stock)) return invalid($('#iStock'), 'Estoque atual inválido.');
    if (isNaN(minStock) || minStock < 0) return invalid($('#iMin'), 'Estoque mínimo inválido.');
    const data = { name: $('#iName').value.trim(), unit: $('#iUnit').value, cost: round(cost, 4), stock: round(stock, 4), minStock: round(minStock, 4), supplier: $('#iSup').value.trim() };
    const id = form.dataset.id;
    if (id) Object.assign(ing(id), data); else db.ingredients.push({ id: uid(), ...data });
    save(); closeModal(); toast('Insumo salvo!', 'ok'); refresh();
  },
  saveStockIn(form) {
    const i = ing(form.dataset.id);
    const qty = requireNum('sQty', 'Informe a quantidade comprada.');
    if (qty === null) return;
    const paid = parseNum($('#sPaid').value);
    i.stock = round(i.stock + qty, 4);
    if (!isNaN(paid) && paid > 0 && $('#sUpd').checked) i.cost = round(paid / qty, 4);
    save(); closeModal(); toast(`Entrada registrada: +${num(qty)} ${i.unit}`, 'ok'); refresh();
  },
  saveStockAdjust(form) {
    const i = ing(form.dataset.id);
    const v = requireNum('aQty', 'Informe o estoque contado.', { allowZero: true });
    if (v === null) return;
    const diff = v - i.stock;
    i.stock = round(v, 4);
    save(); closeModal(); toast(`Estoque ajustado (${diff >= 0 ? '+' : ''}${num(diff)} ${i.unit}).`, 'ok'); refresh();
  },
  async saveSaleEdit(form) {
    const s = db.sales.find((x) => x.id === form.dataset.id);
    const items = [];
    for (let k = 0; k < s.items.length; k++) {
      const v = parseNum($('#eq' + k).value);
      if (isNaN(v) || v < 0) return invalid($('#eq' + k), 'Quantidade inválida.');
      if (v > 0) items.push({ ...s.items[k], qty: v });
    }
    if (!items.length) {
      if (await confirmDialog('Todos os itens estão zerados. Excluir a venda?', { ok: 'Excluir', danger: true })) { deleteSale(s.id); closeModal(); refresh(); }
      return;
    }
    const date = $('#eDate').value || s.date;
    const neg = updateSale(s, { items, payment: $('input[name="ePay"]:checked').value, client: $('#eClient').value.trim(), date });
    closeModal(); refresh();
    toast(neg.length ? `Venda atualizada. Estoque negativo: ${neg.join(', ')}` : 'Venda atualizada!', neg.length ? 'error' : 'ok');
  },
  addExpense() {
    if (!requireField('expDesc', 'Informe a descrição da despesa.')) return;
    const v = requireNum('expVal', 'Informe o valor da despesa.');
    if (v === null) return;
    db.expenses.push({ id: uid(), month: closeMonth, desc: $('#expDesc').value.trim(), value: round(v) });
    save(); toast('Despesa lançada.', 'ok'); refresh();
  },
  saveEvent() {
    syncEvItems();
    if (!requireField('evName', 'Informe o nome do evento ou encomenda.')) return;
    if (!requireField('evDate', 'Informe a data.')) return;
    for (let k = 0; k < evDraft.items.length; k++) {
      if (!evDraft.items[k].productId) return invalid($('#evp' + k), `Selecione o produto da linha ${k + 1}.`);
      if (!(evDraft.items[k].qty > 0)) return invalid($('#evq' + k), `Quantidade inválida na linha ${k + 1}.`);
    }
    const value = requireNum('evValue', 'Informe o valor do evento.', { allowZero: true });
    if (value === null) return;
    const deposit = parseNum($('#evDeposit').value || '0');
    if (isNaN(deposit) || deposit < 0) return invalid($('#evDeposit'), 'Sinal inválido.');
    if (deposit > value) return invalid($('#evDeposit'), 'O sinal não pode ser maior que o valor total.');
    const data = { ...evDraft, name: $('#evName').value.trim(), client: $('#evClient').value.trim(), date: $('#evDate').value,
      time: $('#evTime').value, value: round(value), deposit: round(deposit), status: $('#evStatus').value, notes: $('#evNotes').value.trim() };
    if (data.id) { delete data.seed; Object.assign(db.events.find((x) => x.id === data.id), data); }
    else { data.id = uid(); data.saleId = null; db.events.push(data); }
    save(); closeModal(); toast('Evento salvo!', 'ok');
    evState.month = data.date.slice(0, 7);
    refresh();
    if (data.status === 'entregue' && !data.saleId) actions.eventToSale({ id: data.id });
  },
  saveEventSale(form) {
    const e = db.events.find((x) => x.id === form.dataset.id);
    // Distribui o valor combinado do evento entre os itens (proporcional ao preço de catálogo)
    const valid = e.items.filter((i) => prod(i.productId));
    const base = eventValueSuggest(valid);
    let items;
    if (valid.length && base > 0) {
      const factor = e.value / base;
      items = valid.map((i) => { const p = prod(i.productId); return { productId: p.id, name: p.name, qty: i.qty, price: round(p.price * factor, 4), unitCost: round(productCost(p), 4) }; });
    } else {
      items = [{ productId: null, name: 'Encomenda: ' + e.name, qty: 1, price: e.value, unitCost: 0 }];
    }
    const { sale, neg } = createSale({ items, payment: $('input[name="esPay"]:checked').value, client: e.client, date: $('#esDate').value || today(), eventId: e.id });
    sale.total = round(e.value); save(); // garante o valor exato combinado
    e.saleId = sale.id; e.status = 'entregue'; save();
    closeModal(); refresh();
    toast(neg.length ? `Venda lançada. Estoque negativo: ${neg.join(', ')}` : `✓ Venda de ${money(sale.total)} lançada!`, neg.length ? 'error' : 'ok');
  },
};

// Delegação: um único listener para cada tipo de evento
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el.dataset, el, e); }
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (el && changeHandlers[el.dataset.change]) changeHandlers[el.dataset.change](el);
});
document.addEventListener('input', (e) => {
  e.target.classList?.remove('invalid');
  const el = e.target.closest('[data-input]');
  if (el && inputHandlers[el.dataset.input]) inputHandlers[el.dataset.input](el);
});
document.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-submit]');
  if (!form) return;
  e.preventDefault();
  submitHandlers[form.dataset.submit]?.(form);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#modal').classList.contains('open')) closeModal(); });

/* =====================================================================
   8. BACKUP, CSV, ROTEADOR E INICIALIZAÇÃO
   ===================================================================== */
function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const stamp = () => today().split('-').reverse().join('-');

function exportJson() {
  download(`lima-gourmet-backup-${stamp()}.json`, JSON.stringify({ app: 'Lima Gourmet', exportedAt: new Date().toISOString(), ...db }, null, 2), 'application/json');
  toast('Backup exportado!', 'ok');
}
async function importJson(file) {
  let data;
  try { data = JSON.parse(await file.text()); }
  catch (err) { console.error(err); return toast('Arquivo inválido. Escolha um backup .json do Lima Gourmet.', 'error'); }
  await restoreData(data);
}
/** Substitui os dados do app pelos dados importados (JSON ou planilha), após confirmação. */
async function restoreData(data) {
  try {
    const keys = ['ingredients', 'products', 'sales', 'expenses', 'events'];
    if (!keys.every((k) => Array.isArray(data[k]))) throw new Error('formato');
    const msg = `Importar dados com ${data.products.length} produto(s), ${data.ingredients.length} insumo(s), ${data.sales.length} venda(s) e ${data.events.length} evento(s)?\nOs dados atuais serão SUBSTITUÍDOS.`;
    if (!await confirmDialog(msg, { ok: 'Importar', danger: true })) return;
    delete data.app; delete data.exportedAt;
    db = Object.assign(emptyDb(), data);
    save(); saleState.cart = [];
    toast('Dados importados com sucesso!', 'ok');
    location.hash = '#dashboard'; navigate();
  } catch (err) {
    console.error(err);
    toast('Arquivo inválido: os dados não são do Lima Gourmet.', 'error');
  }
}

// CSV no padrão brasileiro: separador ";" e decimal com vírgula (abre certo no Excel pt-BR)
const csvNum = (v, d = 2) => String(round(v, d)).replace('.', ',');
const csvCell = (v) => { v = String(v ?? ''); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
const toCsv = (rows) => '\uFEFF' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
const downloadCsv = (name, rows, withDate = true) => { download(`${name}${withDate ? '-' + stamp() : ''}.csv`, toCsv(rows), 'text/csv;charset=utf-8'); toast('CSV exportado!', 'ok'); };

function exportSalesCsv() {
  const rows = [['Data', 'Hora', 'Produto', 'Quantidade', 'Preço unitário', 'Subtotal', 'Custo', 'Pagamento', 'Cliente', 'ID venda']];
  [...db.sales].sort(byDateTime).forEach((s) => s.items.forEach((i) => rows.push([fmtDate(s.date), s.time, i.name, csvNum(i.qty, 3), csvNum(i.price),
    csvNum(i.price * i.qty), csvNum(i.unitCost * i.qty), s.payment, s.client, s.id])));
  downloadCsv('lima-gourmet-vendas', rows);
}
function exportProductsCsv() {
  const rows = [['Produto', 'Categoria', 'Ativo', 'Preço', 'Custo unitário', 'Margem %', 'Rendimento', 'Ficha técnica']];
  db.products.forEach((p) => { const c = productCost(p); rows.push([p.name, p.category, p.active ? 'Sim' : 'Não', csvNum(p.price), csvNum(c), csvNum(marginPct(p.price, c), 1), csvNum(p.yield, 3),
    p.recipe.map((r) => { const i = ing(r.ingredientId); return i ? `${i.name}: ${num(r.qty)} ${i.unit}` : ''; }).filter(Boolean).join(' | ')]); });
  downloadCsv('lima-gourmet-produtos', rows);
}
function exportIngredientsCsv() {
  const rows = [['Insumo', 'Unidade', 'Custo por unidade', 'Estoque atual', 'Estoque mínimo', 'Abaixo do mínimo', 'Fornecedor']];
  db.ingredients.forEach((i) => rows.push([i.name, i.unit, csvNum(i.cost, 4), csvNum(i.stock, 3), csvNum(i.minStock, 3), i.stock < i.minStock ? 'Sim' : 'Não', i.supplier]));
  downloadCsv('lima-gourmet-insumos', rows);
}
function exportEventsCsv() {
  const rows = [['Data', 'Hora', 'Evento', 'Cliente', 'Produtos', 'Valor', 'Sinal', 'A receber', 'Status', 'Observações']];
  [...db.events].sort(byDateTime).forEach((e) => rows.push([fmtDate(e.date), e.time, e.name, e.client,
    e.items.map((i) => { const p = prod(i.productId); return `${num(i.qty)}x ${p ? p.name : '?'}`; }).join(' | '),
    csvNum(e.value), csvNum(e.deposit), csvNum(e.value - e.deposit), STATUS[e.status].label, e.notes]));
  downloadCsv('lima-gourmet-eventos', rows);
}
function exportClosingCsv(m) {
  const ms = monthSummary(m);
  const rows = [[`Fechamento ${monthLabel(m)} - Lima Gourmet`], [],
    ['Resumo', 'Valor'], ['Faturamento', csvNum(ms.revenue)], ['Custo dos insumos', csvNum(ms.cost)], ['Despesas extras', csvNum(ms.expenses)],
    ['Lucro líquido', csvNum(ms.profit)], ['Nº de vendas', ms.count], ['Ticket médio', csvNum(ms.ticket)], [],
    ['Despesas extras', 'Valor'], ...ms.expensesList.map((e) => [e.desc, csvNum(e.value)]), [],
    ['Produto', 'Quantidade', 'Faturamento', 'Custo', 'Lucro bruto'],
    ...productTotals(ms.sales).map((r) => [r.name, csvNum(r.qty, 3), csvNum(r.revenue), csvNum(r.cost), csvNum(r.revenue - r.cost)]), [],
    ['Forma de pagamento', 'Vendas', 'Total'],
    ...PAYMENTS.map((pm) => { const l = ms.sales.filter((s) => s.payment === pm); return [pm, l.length, csvNum(sum(l, (s) => s.total))]; }), [],
    ['Semana', 'Vendas', 'Total'], ...weeksOfMonth(m, ms.sales).map((w) => [w.name, w.count, csvNum(w.v)])];
  downloadCsv(`lima-gourmet-fechamento-${m}`, rows, false);
}

/* ---------- Exportar TUDO em uma planilha Excel (.xlsx) ----------
   Gera um .xlsx de verdade, sem bibliotecas: um arquivo ZIP com XMLs
   (formato Office Open XML). Uma aba por tipo de dado. Abre no Excel,
   Google Planilhas, LibreOffice e apps de planilha do celular. */

// CRC-32 (exigido pelo formato ZIP)
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

/** Monta um ZIP simples (sem compressão). files: [{name, data: string}] → Blob */
function makeZip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 0xFF, (v >>> 8) & 0xFF];
  const u32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];
  files.forEach((f) => {
    const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
    // flags 0x0800 = nomes em UTF-8
    const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
    const local = new Uint8Array([...u32(0x04034B50), ...common]);
    parts.push(local, name, data);
    central.push(new Uint8Array([...u32(0x02014B50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
    offset += local.length + name.length + data.length;
  });
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new Uint8Array([...u32(0x06054B50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const xmlEsc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

/* Estilos: 0 normal · 1 cabeçalho (negrito, fundo dourado) · 2 moeda R$ · 3 número · 4 percentual */
const XLSX_STYLE = { money: 2, num: 3, pct: 4 };
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.###"/><numFmt numFmtId="166" formatCode="0.0&quot;%&quot;"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF4A2C1A"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3E6C4"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** sheet: { name, cols: [{h: 'Título', t: 'money'|'num'|'pct'|undefined, w: largura}], rows: [[...]] } */
function sheetXml({ cols, rows }) {
  const cell = (v, r, c, style) => {
    const ref = colName(c) + r;
    if (v === '' || v == null) return '';
    if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${round(v, 4)}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${style === 1 ? ' s="1"' : ''}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  };
  const header = `<row r="1">${cols.map((c, i) => cell(c.h, 1, i, 1)).join('')}</row>`;
  const body = rows.map((row, ri) => `<row r="${ri + 2}">${row.map((v, ci) => cell(v, ri + 2, ci, XLSX_STYLE[cols[ci]?.t] || 0)).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.w || 14}" customWidth="1"/>`).join('')}</cols>
<sheetData>${header}${body}</sheetData>
${rows.length ? `<autoFilter ref="A1:${colName(cols.length - 1)}${rows.length + 1}"/>` : ''}
</worksheet>`;
}

function buildXlsx(sheets) {
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES_XML },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return makeZip(files);
}

/** Exporta TODOS os dados do app em um único arquivo .xlsx (uma aba por assunto). */
function buildAllXlsx() {
  const months = [...new Set([...db.sales.map((s) => s.date.slice(0, 7)), ...db.expenses.map((e) => e.month)])].sort().reverse();
  const sales = [...db.sales].sort(byDateTime);
  const sheets = [
    { name: 'Resumo mensal', cols: [{ h: 'Mês', w: 16 }, { h: 'Nº de vendas', t: 'num' }, { h: 'Faturamento', t: 'money', w: 16 }, { h: 'Custo insumos', t: 'money', w: 16 },
      { h: 'Despesas extras', t: 'money', w: 16 }, { h: 'Lucro líquido', t: 'money', w: 16 }, { h: 'Ticket médio', t: 'money' }, { h: 'Margem', t: 'pct' }],
      rows: months.map((m) => { const s = monthSummary(m); return [monthLabel(m), s.count, s.revenue, s.cost, s.expenses, s.profit, s.ticket, s.revenue ? round(s.profit / s.revenue * 100, 1) : 0]; }) },
    { name: 'Vendas', cols: [{ h: 'Data', w: 12 }, { h: 'Hora', w: 8 }, { h: 'Produto', w: 30 }, { h: 'Quantidade', t: 'num', w: 12 }, { h: 'Preço unitário', t: 'money' },
      { h: 'Subtotal', t: 'money' }, { h: 'Custo', t: 'money' }, { h: 'Lucro bruto', t: 'money' }, { h: 'Pagamento', w: 11 }, { h: 'Cliente', w: 20 }, { h: 'Nº da venda', w: 14 }],
      rows: sales.flatMap((s) => s.items.map((i) => [fmtDate(s.date), s.time, i.name, i.qty, i.price, round(i.price * i.qty), round(i.unitCost * i.qty),
        round((i.price - i.unitCost) * i.qty), s.payment, s.client, s.id])) },
    { name: 'Produtos', cols: [{ h: 'Produto', w: 30 }, { h: 'Categoria', w: 18 }, { h: 'Ativo', w: 7 }, { h: 'Preço de venda', t: 'money', w: 15 }, { h: 'Custo unitário', t: 'money', w: 15 },
      { h: 'Margem', t: 'pct' }, { h: 'Rendimento', t: 'num' }, { h: 'Vendidos (total)', t: 'num', w: 15 }],
      rows: db.products.map((p) => { const c = productCost(p); return [p.name, p.category, p.active ? 'Sim' : 'Não', p.price, round(c, 4), round(marginPct(p.price, c), 1), p.yield,
        sum(db.sales, (s) => sum(s.items.filter((i) => i.productId === p.id), (i) => i.qty))]; }) },
    { name: 'Ficha técnica', cols: [{ h: 'Produto', w: 30 }, { h: 'Insumo', w: 30 }, { h: 'Qtd. na receita', t: 'num', w: 15 }, { h: 'Unidade', w: 9 }, { h: 'Custo na receita', t: 'money', w: 16 }, { h: 'Rendimento', t: 'num' }],
      rows: db.products.flatMap((p) => p.recipe.map((r) => { const i = ing(r.ingredientId); return [p.name, i ? i.name : '(insumo removido)', r.qty, i ? i.unit : '', i ? round(i.cost * r.qty, 4) : '', p.yield]; })) },
    { name: 'Insumos', cols: [{ h: 'Insumo', w: 30 }, { h: 'Unidade', w: 9 }, { h: 'Custo por unidade', t: 'money', w: 16 }, { h: 'Estoque atual', t: 'num' }, { h: 'Estoque mínimo', t: 'num', w: 15 },
      { h: 'Abaixo do mínimo', w: 16 }, { h: 'Valor em estoque', t: 'money', w: 16 }, { h: 'Fornecedor', w: 22 }],
      rows: db.ingredients.map((i) => [i.name, i.unit, i.cost, i.stock, i.minStock, i.stock < i.minStock ? 'Sim' : 'Não', round(Math.max(0, i.stock) * i.cost), i.supplier]) },
    { name: 'Eventos', cols: [{ h: 'Data', w: 12 }, { h: 'Hora', w: 8 }, { h: 'Evento', w: 30 }, { h: 'Cliente', w: 20 }, { h: 'Produtos', w: 40 }, { h: 'Valor', t: 'money' },
      { h: 'Sinal pago', t: 'money' }, { h: 'A receber', t: 'money' }, { h: 'Status', w: 12 }, { h: 'Lançado em vendas', w: 17 }, { h: 'Observações', w: 30 }],
      rows: [...db.events].sort(byDateTime).map((e) => [fmtDate(e.date), e.time, e.name, e.client,
        e.items.map((i) => { const p = prod(i.productId); return `${num(i.qty)}x ${p ? p.name : '?'}`; }).join(' | '),
        e.value, e.deposit, round(e.value - e.deposit), STATUS[e.status].label, e.saleId ? 'Sim' : 'Não', e.notes]) },
    { name: 'Despesas', cols: [{ h: 'Mês', w: 16 }, { h: 'Descrição', w: 30 }, { h: 'Valor', t: 'money' }],
      rows: [...db.expenses].sort((a, b) => b.month.localeCompare(a.month)).map((e) => [monthLabel(e.month), e.desc, e.value]) },
  ];
  // Aba oculta com TODOS os dados em JSON (em pedaços, pois cada célula aceita até 32.767 caracteres).
  // É ela que permite importar a planilha de volta no app sem perder nada (fotos, fichas técnicas, IDs).
  const json = JSON.stringify({ app: 'Lima Gourmet', exportedAt: new Date().toISOString(), ...db });
  const chunks = [];
  for (let i = 0; i < json.length; i += 30000) chunks.push([json.slice(i, i + 30000)]);
  sheets.push({ name: XLSX_DATA_SHEET, hidden: true, cols: [{ h: 'Dados do app Lima Gourmet (não editar)', w: 60 }], rows: chunks });
  return buildXlsx(sheets);
}
const XLSX_DATA_SHEET = '_dados';
const xlsxFileName = () => `lima-gourmet-completo-${stamp()}.xlsx`;

function exportAllXlsx() {
  const blob = buildAllXlsx();
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: xlsxFileName() });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('Planilha com todos os dados exportada!', 'ok');
}

/** Compartilha a planilha pelo menu do celular (WhatsApp, e-mail, Drive…). */
async function shareAllXlsx() {
  const file = new File([buildAllXlsx()], xlsxFileName(), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Lima Gourmet — dados completos' }); }
    catch (e) { if (e.name !== 'AbortError') toast('Não foi possível compartilhar.', 'error'); }
  } else {
    exportAllXlsx();
    toast('Este navegador não compartilha arquivos: a planilha foi baixada para você enviar.', 'error');
  }
}

/* ---------- Importar a planilha (.xlsx) de volta ----------
   Lê o ZIP (com ou sem compressão — o Excel recomprime ao salvar),
   encontra a aba oculta "_dados" e restaura todos os dados. */
async function unzip(buf) {
  const v = new DataView(buf), out = {};
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
  if (eocd < 0) throw new Error('não é um arquivo .xlsx');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014B50) throw new Error('zip inválido');
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), elen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
    out[name] = { method, local, csize };
    p += 46 + nlen + elen + clen;
  }
  const read = async (name) => {
    const e = out[name];
    if (!e) return null;
    const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
    const raw = new Uint8Array(buf, start, e.csize);
    if (e.method === 0) return dec.decode(raw);
    if (e.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('compressão não suportada');
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return dec.decode(await new Response(stream).arrayBuffer());
  };
  return { names: Object.keys(out), read };
}
const xmlDoc = (s) => new DOMParser().parseFromString(s, 'application/xml');
const tags = (el, t) => [...el.getElementsByTagNameNS('*', t)];

async function readXlsxData(file) {
  const zip = await unzip(await file.arrayBuffer());
  const wb = xmlDoc(await zip.read('xl/workbook.xml') || '');
  const sheet = tags(wb, 'sheet').find((s) => s.getAttribute('name') === XLSX_DATA_SHEET);
  if (!sheet) throw new Error('sem aba _dados');
  // descobre o arquivo da aba pelo relacionamento (r:id)
  const rid = sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || sheet.getAttribute('r:id');
  const rels = xmlDoc(await zip.read('xl/_rels/workbook.xml.rels') || '');
  let target = tags(rels, 'Relationship').find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target') || '';
  target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
  // textos compartilhados (o Excel move os textos para sharedStrings.xml ao salvar)
  const ssXml = await zip.read('xl/sharedStrings.xml');
  const shared = ssXml ? tags(xmlDoc(ssXml), 'si').map((si) => tags(si, 't').map((t) => t.textContent).join('')) : [];
  const ws = xmlDoc(await zip.read(target) || '');
  const parts = tags(ws, 'row')
    .map((row) => ({ r: +row.getAttribute('r'), c: tags(row, 'c').find((c) => /^A\d+$/.test(c.getAttribute('r') || 'A')) }))
    .filter((x) => x.c && x.r > 1)
    .sort((a, b) => a.r - b.r)
    .map(({ c }) => {
      const t = c.getAttribute('t');
      if (t === 's') return shared[+tags(c, 'v')[0]?.textContent] ?? '';
      if (t === 'inlineStr') return tags(c, 't').map((x) => x.textContent).join('');
      return tags(c, 'v')[0]?.textContent ?? '';
    });
  return JSON.parse(parts.join(''));
}

async function importXlsx(file) {
  let data;
  try {
    data = await readXlsxData(file);
  } catch (err) {
    console.error(err);
    return toast('Planilha inválida. Use uma planilha gerada pelo botão "Exportar tudo" do Lima Gourmet.', 'error');
  }
  await restoreData(data);
}

/* ---------- Roteador (hash) ---------- */
const NAV = [
  { r: 'dashboard', label: 'Início', icon: 'home' },
  { r: 'vendas', label: 'Vendas', icon: 'cart' },
  { r: 'catalogo', label: 'Catálogo', icon: 'book' },
  { r: 'insumos', label: 'Insumos', icon: 'box' },
  { r: 'eventos', label: 'Eventos', icon: 'calendar' },
  { r: 'fechamento', label: 'Mês', icon: 'chart' },
];
const ROUTES = {
  dashboard: { title: 'Início', view: viewDashboard },
  vendas: { title: 'Vendas do dia', view: viewSales },
  catalogo: { title: 'Catálogo', view: viewCatalog },
  produto: { title: 'Produto', view: viewProduct, nav: 'catalogo' },
  insumos: { title: 'Matéria-prima', view: viewIngredients },
  eventos: { title: 'Eventos e encomendas', view: viewEvents },
  fechamento: { title: 'Fechamento do mês', view: viewClosing },
  config: { title: 'Configurações e backup', view: viewConfig },
};
let currentRoute = '';
function setTitle(t) { $('#pageTitle').textContent = t; document.title = `${t} · Lima Gourmet`; }

function navigate() {
  const [r, param] = location.hash.replace(/^#/, '').split('/');
  const name = ROUTES[r] ? r : 'dashboard';
  const route = ROUTES[name];
  closeModal();
  setTitle(route.title);
  $('#view').innerHTML = route.view(param);
  const active = route.nav || name;
  $$('#bottomnav a').forEach((a) => a.classList.toggle('active', a.dataset.r === active));
  if (currentRoute !== location.hash) window.scrollTo(0, 0);
  currentRoute = location.hash;
}
/** Re-renderiza a tela atual mantendo a posição de rolagem. */
function refresh() {
  const y = window.scrollY;
  const [r, param] = location.hash.replace(/^#/, '').split('/');
  const route = ROUTES[r] || ROUTES.dashboard;
  if (r === 'produto') return; // não perde o rascunho do produto
  $('#view').innerHTML = route.view(param);
  window.scrollTo(0, y);
}

/* ---------- Inicialização ---------- */
function init() {
  $('#bottomnav').innerHTML = NAV.map((n) => `<a href="#${n.r}" data-r="${n.r}"><span class="ico">${ICON[n.icon]}</span>${n.label}</a>`).join('');
  $('#btnConfig').innerHTML = ICON.gear;
  const firstRun = load();
  if (firstRun) loadSeed(); // primeiro uso: carrega exemplos para testar
  window.addEventListener('hashchange', navigate);
  if (!location.hash) history.replaceState(null, '', '#dashboard');
  navigate();

  // PWA: service worker para funcionar offline
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW não registrado', e));
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; if (location.hash === '#config') refresh(); });
  // Atualiza o Dashboard ao voltar para o app num novo dia
  document.addEventListener('visibilitychange', () => { if (!document.hidden && location.hash === '#dashboard') refresh(); });
}
init();
