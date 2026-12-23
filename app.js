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
const APP_VERSION = '1.5.0';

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
    return;
  }
  markLocalChange(); // sincronização com o GitHub (se conectada)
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
   Todos os componentes usam as classes do design system (style.css).
   Nenhum emoji é usado como ícone: os ícones são SVG de traço fino.
   ===================================================================== */
const svg = (d, size = 20) => `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  home: svg('<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>', 22),
  cart: svg('<path d="M3 4h2l2.2 11.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L20.5 8H6.2"/><circle cx="9.5" cy="20" r="1"/><circle cx="17" cy="20" r="1"/>', 22),
  book: svg('<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3"/><path d="M9 7.5h6"/>', 22),
  box: svg('<path d="M20.5 7.5 12 3 3.5 7.5 12 12z"/><path d="M3.5 7.5v9L12 21l8.5-4.5v-9"/><path d="M12 12v9"/>', 22),
  calendar: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>', 22),
  chart: svg('<path d="M4 20h16"/><path d="M7 16v-5M12 16V6M17 16v-8"/>', 22),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 22),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
  edit: svg('<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M14 8l3 3"/>', 18),
  trash: svg('<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5a1.5 1.5 0 0 0 1.5 1.5h6.4a1.5 1.5 0 0 0 1.5-1.5L17.5 7"/>', 18),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>', 18),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  left: svg('<path d="m15 18-6-6 6-6"/>'),
  right: svg('<path d="m9 18 6-6-6-6"/>'),
  chevron: svg('<path d="m9 18 6-6-6-6"/>', 16),
  back: svg('<path d="M19 12H5M11 18l-6-6 6-6"/>', 18),
  download: svg('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14"/>', 18),
  upload: svg('<path d="M12 20V9M7.5 13.5 12 9l4.5 4.5M5 4h14"/>', 18),
  print: svg('<path d="M7 9V4h10v5"/><rect x="3.5" y="9" width="17" height="8" rx="1.5"/><path d="M7 14h10v6H7z"/>', 18),
  share: svg('<path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12"/>', 18),
  camera: svg('<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="12.5" r="3.5"/>', 18),
  alert: svg('<path d="M12 9v4M12 16.5v.01"/><path d="M10.3 4.2 3 17a2 2 0 0 0 1.7 3h14.6A2 2 0 0 0 21 17L13.7 4.2a2 2 0 0 0-3.4 0z"/>', 18),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 18),
  info: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.01"/>', 18),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 18),
  star: svg('<path d="M12 3.5 14.6 9l5.9.6-4.4 4 1.3 5.9L12 16.6l-5.4 2.9 1.3-5.9-4.4-4L9.4 9z"/>', 18),
  sheet: svg('<path d="M14 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3.5V8h4.5M8.5 12.5h7M8.5 16h7M12 12.5V19"/>', 18),
  phone: svg('<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.5h2"/>', 18),
  database: svg('<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/>', 18),
  empty: svg('<path d="M3.5 13.5 6 6h12l2.5 7.5V18a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18z"/><path d="M3.5 13.5h5l1 2h5l1-2h5"/>', 22),
};

// --- Miniatura do produto: foto ou monograma (iniciais) em tom da paleta ---
const STOPWORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'no', 'na', 'em']);
function initials(name = '') {
  const w = name.replace(/\(.*?\)/g, '').split(/\s+/).filter((x) => x && !STOPWORDS.has(x.toLowerCase()));
  return ((w[0]?.[0] || '') + (w[1]?.[0] || '')).toUpperCase() || '·';
}
function toneFor(s = '') { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return 't' + (h % 4 + 1); }
function thumbHtml(p, size = '') {
  return `<span class="thumb ${size} ${p.photo ? 'has-photo' : toneFor(p.category || p.name)}">${p.photo ? `<img src="${p.photo}" alt="">` : `<span>${esc(initials(p.name))}</span>`}</span>`;
}

// --- Toast (aviso rápido) ---
let toastTimer;
function toast(msg, type = '') {
  const t = $('#toast');
  t.innerHTML = `${type === 'error' ? ICON.alert : type === 'ok' ? ICON.check : ICON.info}<span>${esc(msg)}</span>`;
  t.className = `toast is-visible ${type ? 'is-' + type : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, type === 'error' ? 4500 : 2800);
}

// --- Modal: folha inferior no celular, diálogo centralizado no computador ---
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
const modalHead = (title, sub = '') => `<header class="sheet-head"><div><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button class="icon-btn" type="button" data-action="closeModal" aria-label="Fechar">${ICON.x}</button></header>`;

// --- Confirmação (retorna Promise<boolean>) ---
function confirmDialog(msg, { ok = 'Confirmar', danger = false } = {}) {
  return new Promise((resolve) => {
    const box = $('#confirm');
    $('#confirmMsg').textContent = msg;
    const yes = $('#confirmYes'), no = $('#confirmNo');
    yes.textContent = ok;
    yes.className = danger ? 'btn btn-danger-solid' : 'btn btn-primary';
    box.classList.add('open');
    setTimeout(() => yes.focus(), 50);
    const done = (v) => { box.classList.remove('open'); yes.onclick = no.onclick = null; resolve(v); };
    yes.onclick = () => done(true);
    no.onclick = () => done(false);
  });
}

/** Mostra estado "carregando" num botão enquanto executa uma tarefa. */
async function withBusy(el, label, fn) {
  if (el?.disabled) return;
  const old = el?.innerHTML;
  if (el) { el.disabled = true; el.classList.add('is-busy'); el.innerHTML = `<span class="spinner" aria-hidden="true"></span>${label}`; }
  await new Promise((r) => setTimeout(r, 40)); // deixa a interface atualizar antes do trabalho pesado
  try { await fn(); } finally { if (el) { el.disabled = false; el.classList.remove('is-busy'); el.innerHTML = old; } }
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

// --- Blocos de layout reutilizáveis ---
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function pageHead(title, sub = '', actionsHtml = '', back = '') {
  return `<header class="page-head">
    ${back ? `<a class="back-link" href="${back}">${ICON.back}<span>Voltar</span></a>` : ''}
    <div class="page-head-row"><div class="page-head-text"><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>
    ${actionsHtml ? `<div class="page-actions">${actionsHtml}</div>` : ''}</div></header>`;
}
const panelHead = (title, meta = '') => `<header class="panel-head"><h2>${title}</h2>${meta ? `<span class="panel-meta">${meta}</span>` : ''}</header>`;
function emptyState(icon, title, text = '', action = '') {
  return `<div class="empty"><span class="empty-icon">${icon}</span><p class="empty-title">${title}</p>${text ? `<p class="empty-text">${text}</p>` : ''}${action}</div>`;
}
function searchBox(id, placeholder, value, handler) {
  return `<label class="search">${ICON.search}<input type="search" id="${id}" placeholder="${placeholder}" value="${esc(value)}" data-input="${handler}" autocomplete="off" aria-label="${placeholder}"></label>`;
}
/** Abas de filtro (sublinhado). items: [{v, label, count}] */
function tabs(items, active, action, key) {
  return `<div class="tabs" role="tablist">${items.map((i) => `<button class="tab ${i.v === active ? 'is-active' : ''}" role="tab" aria-selected="${i.v === active}" data-action="${action}" data-${key}="${esc(i.v)}">${esc(i.label)}${i.count != null ? `<span class="tab-count">${i.count}</span>` : ''}</button>`).join('')}</div>`;
}
const tag = (text, tone = '') => `<span class="tag ${tone ? 'tone-' + tone : ''}">${text}</span>`;
const stat = (label, value, meta = '', tone = '') => `<div class="stat"><span class="stat-label">${label}</span><span class="stat-value num ${tone}">${value}</span>${meta ? `<span class="stat-meta">${meta}</span>` : ''}</div>`;
/** Variação percentual em relação a um período anterior (seta + cor semântica). */
function delta(cur, prev, label) {
  if (!prev) return cur ? `<span class="delta">sem base ${label}</span>` : '';
  const v = (cur - prev) / prev * 100, up = v >= 0.05, down = v <= -0.05;
  return `<span class="delta ${up ? 'is-up' : down ? 'is-down' : ''}">${up ? '↑' : down ? '↓' : '='} ${pct(Math.abs(v))} <span>${label}</span></span>`;
}
const alertRow = (tone, icon, title, meta, href) => `<a class="row-link" href="${href}"><span class="ico-badge tone-${tone}">${icon}</span><span class="row-text"><span class="row-title">${title}</span><span class="row-meta">${meta}</span></span>${ICON.chevron}</a>`;

/** Gráfico de barras em HTML/CSS (sem bibliotecas, funciona offline).
    O texto não encolhe com a tela, ao contrário de um SVG escalado. */
function barChart(series, highlight) {
  const max = Math.max(...series.map((s) => s.v), 1);
  return `<div class="bars" role="img" aria-label="Vendas dos últimos 7 dias">${series.map((s) => {
    const d = parseYmd(s.d), isHi = s.d === highlight;
    return `<div class="bar-col ${isHi ? 'is-today' : ''}" title="${fmtDate(s.d)}: ${money(s.v)}">
      <span class="bar-val num">${s.v ? shortMoney(s.v) : ''}</span>
      <span class="bar-track"><span class="bar" style="height:${Math.max(s.v ? 2 : 0, s.v / max * 100).toFixed(1)}%"></span></span>
      <span class="bar-day">${isHi ? 'Hoje' : WD[d.getDay()]}</span>
      <span class="bar-date num">${pad(d.getDate())}/${pad(d.getMonth() + 1)}</span>
    </div>`;
  }).join('')}</div>`;
}
/** Linha com barra de proporção (usada em rankings e semanas). */
const meterBar = (v, max) => `<span class="meter"><i style="width:${(max ? v / max * 100 : 0).toFixed(1)}%"></i></span>`;

/* =====================================================================
   6. TELAS
   ===================================================================== */

/* ---------- 6.1 Início (visão geral) ---------- */
function viewDashboard() {
  const t = today(), m = thisMonth();
  const daySales = salesOn(t), dayTotal = sum(daySales, (s) => s.total);
  const ms = monthSummary(m);
  const series = [...Array(7)].map((_, i) => { const d = addDays(t, i - 6); return { d, v: sum(salesOn(d), (s) => s.total) }; });
  const top = productTotals(ms.sales).slice(0, 5);
  const low = lowStock();
  const pending = db.events.filter((e) => e.status !== 'entregue');
  const overdue = pending.filter((e) => e.date < t).sort(byDateTime);
  const next = pending.filter((e) => e.date >= t && e.date <= addDays(t, 7)).sort(byDateTime);
  const hols = holidaysBetween(t, addDays(t, HOLIDAY_REMINDER_DAYS));
  const d = new Date();
  // Mesmo dia da semana anterior e mesmo intervalo (dia 1 até hoje) do mês anterior
  const lastWeekTotal = sum(salesOn(addDays(t, -7)), (s) => s.total);
  const pm = new Date(d.getFullYear(), d.getMonth() - 1, 1), pmKey = ymd(pm).slice(0, 7);
  const pmEnd = `${pmKey}-${pad(Math.min(d.getDate(), new Date(pm.getFullYear(), pm.getMonth() + 1, 0).getDate()))}`;
  const prevPeriod = db.sales.filter((s) => s.date >= `${pmKey}-01` && s.date <= pmEnd);
  const prevRev = sum(prevPeriod, (s) => s.total), prevTicket = prevPeriod.length ? prevRev / prevPeriod.length : 0;
  const greet = d.getHours() < 12 ? 'Bom dia' : d.getHours() < 18 ? 'Boa tarde' : 'Boa noite';

  const groups = [
    ['Estoque', low.map((i) => alertRow('danger', ICON.alert, `${esc(i.name)} abaixo do mínimo`, `Estoque ${num(i.stock)} ${i.unit} · mínimo ${num(i.minStock)} ${i.unit}`, '#insumos'))],
    ['Agenda', [
      ...overdue.map((e) => alertRow('danger', ICON.clock, esc(e.name), `${fmtDate(e.date)} · ${relDays(e.date)} · ainda não entregue`, '#eventos')),
      ...next.map((e) => alertRow('info', ICON.calendar, `${esc(e.name)}${e.client ? ` <span class="muted">· ${esc(e.client)}</span>` : ''}`,
        `${fmtDate(e.date)}${e.time ? ' às ' + e.time : ''} · ${relDays(e.date)} · ${STATUS[e.status].label} · ${money(e.value)}`, '#eventos')),
    ]],
    ['Datas comemorativas', hols.map((h) => alertRow('brand', ICON.star, `${h.name} <span class="muted">· ${fmtDate(h.date)}, ${relDays(h.date)}</span>`, h.tip, '#eventos'))],
  ].filter(([, rows]) => rows.length);
  const alertCount = sum(groups, ([, r]) => r.length);
  const topMax = top[0]?.qty || 1;

  return `
    ${pageHead(greet, `${WD_LONG[d.getDay()][0].toUpperCase() + WD_LONG[d.getDay()].slice(1)}, ${d.getDate()} de ${MONTHS[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`,
      `<a class="btn btn-primary" href="#vendas">${ICON.plus}<span>Nova venda</span></a>`)}
    ${syncBanner()}
    ${hasSeed() ? `<div class="notice">${ICON.info}<p>Você está vendo <b>dados de exemplo</b>. Remova-os quando começar a usar de verdade.</p><button class="btn btn-sm btn-secondary" data-action="clearSeed">Remover exemplos</button></div>` : ''}
    <section class="stats" aria-label="Indicadores">
      ${stat('Vendas hoje', money(dayTotal), `${plural(daySales.length, 'venda', 'vendas')}${delta(dayTotal, lastWeekTotal, `vs. ${WD_LONG[d.getDay()].split('-')[0]} ${d.getDay() === 0 || d.getDay() === 6 ? 'passado' : 'passada'}`)}`)}
      ${stat('Vendas no mês', money(ms.revenue), `${plural(ms.count, 'venda', 'vendas')}${delta(ms.revenue, prevRev, `vs. ${MONTHS[pm.getMonth()].toLowerCase().slice(0, 3)}`)}`)}
      ${stat('Lucro estimado', money(ms.profit), 'já descontadas as despesas', ms.profit < 0 ? 'is-neg' : '')}
      ${stat('Ticket médio', money(ms.ticket), delta(ms.ticket, prevTicket, `vs. ${MONTHS[pm.getMonth()].toLowerCase().slice(0, 3)}`) || MONTHS[d.getMonth()])}
    </section>
    <div class="layout-2">
      <div class="col">
        <section class="panel">
          ${panelHead('Últimos 7 dias', `<span class="num">${money(sum(series, (s) => s.v))}</span>`)}
          <div class="panel-body chart-wrap">${barChart(series, t)}</div>
        </section>
        <section class="panel">
          ${panelHead(`Mais vendidos em ${MONTHS[d.getMonth()].toLowerCase()}`, 'por quantidade')}
          ${top.length ? `<ol class="rank">${top.map((r, i) => `<li><span class="rank-n num">${i + 1}</span>
            <span class="rank-main"><span class="row-title">${esc(r.name)}</span>${meterBar(r.qty, topMax)}</span>
            <span class="rank-val num"><b>${num(r.qty)} un</b><small>${money(r.revenue)}</small></span></li>`).join('')}</ol>`
          : emptyState(ICON.chart, 'Nenhuma venda neste mês', 'As vendas lançadas aparecem aqui.')}
        </section>
      </div>
      <div class="col">
        <section class="panel">
          ${panelHead('Atenção', alertCount ? `<span class="count-pill">${alertCount}</span>` : '')}
          ${groups.length ? groups.map(([label, rows]) => `<div class="group"><h3 class="group-label">${label}</h3>${rows.join('')}</div>`).join('')
          : emptyState(ICON.check, 'Tudo em dia', 'Nenhum estoque baixo nem evento próximo.')}
        </section>
      </div>
    </div>`;
}

/* ---------- 6.2 Catálogo ---------- */
const catState = { q: '', cat: 'Todas' };
function viewCatalog() {
  const cats = [...new Set(db.products.map((p) => p.category))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  if (!cats.includes(catState.cat)) catState.cat = 'Todas';
  const activeN = db.products.filter((p) => p.active).length;
  return `
    ${pageHead('Catálogo', `${plural(db.products.length, 'produto', 'produtos')} · ${activeN} ${activeN === 1 ? 'ativo' : 'ativos'}`,
      `<a class="btn btn-primary hide-mobile" href="#produto">${ICON.plus}<span>Novo produto</span></a>`)}
    <div class="toolbar">${searchBox('catSearch', 'Buscar produto ou categoria', catState.q, 'catSearch')}</div>
    ${tabs(['Todas', ...cats].map((c) => ({ v: c, label: c, count: c === 'Todas' ? db.products.length : db.products.filter((p) => p.category === c).length })), catState.cat, 'catFilter', 'cat')}
    <section class="panel">
      <div class="table-head cat-grid hide-mobile"><span>Produto</span><span class="right">Preço</span><span class="right">Custo</span><span class="right">Margem</span><span class="center">Ativo</span><span></span></div>
      <div id="catList">${catalogList()}</div>
    </section>
    <a class="fab show-mobile" href="#produto">${ICON.plus}<span>Novo produto</span></a>`;
}
function catalogList() {
  const q = catState.q.trim().toLowerCase();
  const list = db.products
    .filter((p) => catState.cat === 'Todas' || p.category === catState.cat)
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))
    .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'pt-BR'));
  if (!list.length) return db.products.length
    ? emptyState(ICON.search, 'Nenhum produto encontrado', 'Tente outro termo ou categoria.')
    : emptyState(ICON.book, 'Nenhum produto cadastrado', 'Cadastre seus doces com preço e ficha técnica.', `<a class="btn btn-primary" href="#produto">${ICON.plus}<span>Novo produto</span></a>`);
  return list.map((p) => {
    const cost = productCost(p), m = marginPct(p.price, cost);
    return `<div class="cat-row cat-grid ${p.active ? '' : 'is-off'}">
      <a class="cell-main" href="#produto/${p.id}">${thumbHtml(p)}<span class="row-text"><span class="row-title">${esc(p.name)}</span>
        <span class="row-meta">${esc(p.category)}${p.active ? '' : ' · Inativo'}</span></span></a>
      <span class="cell-price num"><b>${money(p.price)}</b><small class="show-mobile">custo ${money(cost)} · <span class="${marginClass(m)}">${pct(m)}</span></small></span>
      <span class="num right hide-mobile muted">${money(cost)}</span>
      <span class="num right hide-mobile"><span class="${marginClass(m)}">${pct(m)}</span></span>
      <span class="center"><label class="switch" title="${p.active ? 'Desativar' : 'Ativar'}"><input type="checkbox" ${p.active ? 'checked' : ''} data-change="toggleProduct" data-id="${p.id}" aria-label="Produto ativo: ${esc(p.name)}"><span></span></label></span>
      <a class="icon-btn hide-mobile" href="#produto/${p.id}" aria-label="Editar ${esc(p.name)}">${ICON.edit}</a>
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
    ${pageHead(p ? 'Editar produto' : 'Novo produto', p ? esc(p.name) : 'Dados de venda e ficha técnica', '', '#catalogo')}
    <form id="productForm" class="form-layout" data-submit="saveProduct" novalidate>
      <div class="col">
        <section class="panel">
          ${panelHead('Informações')}
          <div class="panel-body">
            <div class="photo-pick">
              <div id="photoPrev">${thumbHtml(draft, 'lg')}</div>
              <div class="photo-actions">
                <label class="btn btn-sm btn-secondary">${ICON.camera}<span>${draft.photo ? 'Trocar foto' : 'Adicionar foto'}</span><input type="file" accept="image/*" data-change="pickPhoto" hidden></label>
                <button type="button" class="btn btn-sm btn-ghost ${draft.photo ? '' : 'hidden'}" id="btnRemovePhoto" data-action="removePhoto">Remover</button>
                <p class="hint">Opcional. A imagem é reduzida para economizar espaço.</p>
              </div>
            </div>
            <label class="field"><span>Nome <em>*</em></span><input id="pName" value="${esc(draft.name)}" placeholder="Ex.: Brigadeiro gourmet" data-input="draftField" data-field="name" autocomplete="off"></label>
            <label class="field"><span>Categoria <em>*</em></span><input id="pCat" list="catOptions" value="${esc(draft.category)}" placeholder="Bolo, torta, brigadeiro…" data-input="draftField" data-field="category" autocomplete="off">
              <datalist id="catOptions">${[...new Set([...CATEGORIES, ...db.products.map((x) => x.category)])].map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
            <div class="grid2">
              <label class="field"><span>Preço de venda <em>*</em></span><span class="input-affix"><i>R$</i><input id="pPrice" inputmode="decimal" value="${numField(draft.price)}" placeholder="0,00" data-input="draftNum" data-field="price"></span></label>
              <label class="field"><span>Rendimento</span><span class="input-affix suffix"><input id="pYield" inputmode="decimal" value="${numField(draft.yield)}" data-input="draftNum" data-field="yield"><i>un</i></span></label>
            </div>
            <label class="toggle-row"><span class="switch"><input type="checkbox" id="pActive" ${draft.active ? 'checked' : ''} data-change="draftActive"><span></span></span>
              <span><b>Produto ativo</b><small>Aparece na tela de vendas</small></span></label>
          </div>
        </section>
        <section class="panel">
          ${panelHead('Ficha técnica', 'quantidades da receita inteira')}
          <div class="panel-body">
            <p class="hint" style="margin:0 0 var(--sp-4)">O custo por unidade é o custo da receita dividido pelo rendimento.</p>
            ${draft.recipe.length || db.ingredients.length ? `<div class="recipe-head hide-mobile"><span>Insumo</span><span>Quantidade</span><span class="right">Custo</span><span></span></div>` : ''}
            <div id="recipeBox">${recipeRows()}</div>
            ${db.ingredients.length
              ? `<button type="button" class="btn btn-sm btn-secondary" data-action="addRecipeRow">${ICON.plus}<span>Adicionar insumo</span></button>`
              : `<div class="notice">${ICON.info}<p>Cadastre a matéria-prima em <a href="#insumos">Insumos</a> para montar a ficha técnica.</p></div>`}
          </div>
        </section>
      </div>
      <aside class="col col-side">
        <section class="panel is-sticky">
          ${panelHead('Custo e margem')}
          <div class="panel-body" id="costBox">${costBoxHtml()}</div>
          <div class="panel-foot">
            <button class="btn btn-primary btn-block" type="submit">Salvar produto</button>
            <a class="btn btn-secondary btn-block" href="#catalogo">Cancelar</a>
            ${p ? `<button type="button" class="btn btn-ghost btn-block text-danger" data-action="deleteProduct" data-id="${p.id}">${ICON.trash}<span>Excluir produto</span></button>` : ''}
          </div>
        </section>
      </aside>
    </form>`;
}
function recipeRows() {
  if (!draft.recipe.length) return `<p class="muted recipe-empty">Nenhum insumo na ficha técnica.</p>`;
  const opts = [...db.ingredients].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return draft.recipe.map((r, idx) => {
    const i = ing(r.ingredientId);
    return `<div class="recipe-row">
      <select data-change="recipeIng" data-idx="${idx}" aria-label="Insumo da linha ${idx + 1}">
        <option value="">Selecione o insumo</option>
        ${opts.map((o) => `<option value="${o.id}" ${o.id === r.ingredientId ? 'selected' : ''}>${esc(o.name)} (${o.unit})</option>`).join('')}
      </select>
      <span class="input-affix suffix"><input inputmode="decimal" value="${numField(r.qty)}" placeholder="0" data-input="recipeQty" data-idx="${idx}" aria-label="Quantidade da linha ${idx + 1}"><i>${i ? i.unit : ''}</i></span>
      <span class="num right recipe-cost" id="rc${idx}">${recipeLineText(r)}</span>
      <button type="button" class="icon-btn" data-action="removeRecipeRow" data-idx="${idx}" aria-label="Remover linha ${idx + 1}">${ICON.trash}</button>
    </div>`;
  }).join('');
}
function recipeLineText(r) {
  const i = ing(r.ingredientId);
  return i ? money(i.cost * (r.qty || 0)) : '—';
}
function costBoxHtml() {
  const price = +draft.price || 0, y = +draft.yield > 0 ? +draft.yield : 1;
  const batch = recipeCost(draft.recipe, 1), unit = batch / y, m = marginPct(price, unit);
  return `<dl class="statement">
    <div><dt>Custo da receita</dt><dd class="num">${money(batch)}</dd></div>
    <div><dt>Rendimento</dt><dd class="num">${num(y)} un</dd></div>
    <div><dt>Custo por unidade</dt><dd class="num">${money(unit)}</dd></div>
    <div><dt>Preço de venda</dt><dd class="num">${money(price)}</dd></div>
    <div class="result"><dt>Margem</dt><dd class="num ${price ? marginClass(m) : ''}">${price ? pct(m) : '—'}</dd></div>
  </dl>
  ${unit > 0 ? `<p class="hint">Referência: custo × 3 = <b class="num">${money(unit * 3)}</b></p>` : ''}`;
}

/* ---------- 6.4 Matéria-prima (insumos) ---------- */
const ingState = { q: '', low: false };
function viewIngredients() {
  const lowCount = lowStock().length;
  return `
    ${pageHead('Matéria-prima', `${plural(db.ingredients.length, 'insumo', 'insumos')}${lowCount ? ` · <span class="text-danger">${lowCount} abaixo do mínimo</span>` : ''}`,
      `<button class="btn btn-primary hide-mobile" data-action="editIngredient">${ICON.plus}<span>Novo insumo</span></button>`)}
    <div class="toolbar">${searchBox('ingSearch', 'Buscar insumo ou fornecedor', ingState.q, 'ingSearch')}</div>
    ${tabs([{ v: '0', label: 'Todos', count: db.ingredients.length }, { v: '1', label: 'Abaixo do mínimo', count: lowCount }], ingState.low ? '1' : '0', 'ingLow', 'v')}
    <section class="panel">
      <div class="table-head ing-grid hide-mobile"><span>Insumo</span><span>Estoque</span><span class="right">Mínimo</span><span class="right">Custo</span><span></span></div>
      <div id="ingList">${ingredientList()}</div>
    </section>
    <button class="fab show-mobile" data-action="editIngredient">${ICON.plus}<span>Novo insumo</span></button>`;
}
function ingredientList() {
  const q = ingState.q.trim().toLowerCase();
  const list = db.ingredients
    .filter((i) => !ingState.low || i.stock < i.minStock)
    .filter((i) => !q || i.name.toLowerCase().includes(q) || (i.supplier || '').toLowerCase().includes(q))
    .sort((a, b) => ((b.stock < b.minStock) - (a.stock < a.minStock)) || a.name.localeCompare(b.name, 'pt-BR'));
  if (!list.length) return db.ingredients.length
    ? emptyState(ICON.search, ingState.low ? 'Nenhum insumo abaixo do mínimo' : 'Nenhum insumo encontrado', ingState.low ? 'O estoque está em dia.' : 'Tente outro termo.')
    : emptyState(ICON.box, 'Nenhum insumo cadastrado', 'Cadastre a matéria-prima para calcular custos e controlar o estoque.', `<button class="btn btn-primary" data-action="editIngredient">${ICON.plus}<span>Novo insumo</span></button>`);
  return list.map((i) => {
    const isLow = i.stock < i.minStock;
    const ratio = i.minStock > 0 ? Math.min(100, Math.max(0, i.stock / (i.minStock * 2) * 100)) : 100;
    return `<div class="ing-row ing-grid ${isLow ? 'low' : ''}">
      <div class="cell-main"><span class="row-text"><span class="row-title">${esc(i.name)}${isLow ? ' ' + tag('Repor', 'danger') : ''}</span>
        <span class="row-meta">${i.supplier ? esc(i.supplier) : 'Sem fornecedor'}</span></span></div>
      <div class="cell-stock"><span class="num"><b>${num(i.stock)}</b> ${i.unit}</span>
        <span class="meter ${isLow ? 'is-low' : ''}" title="Estoque em relação ao mínimo"><i style="width:${ratio.toFixed(0)}%"></i></span>
        <span class="row-meta show-mobile">mín. ${num(i.minStock)} ${i.unit} · ${money(i.cost)}/${i.unit}</span></div>
      <div class="num right hide-mobile muted">${num(i.minStock)} ${i.unit}</div>
      <div class="num right hide-mobile">${money(i.cost)}<span class="muted">/${i.unit}</span></div>
      <div class="cell-actions">
        <button class="btn btn-sm btn-secondary" data-action="stockIn" data-id="${i.id}">${ICON.plus}<span>Entrada de compra</span></button>
        <button class="btn btn-sm btn-secondary" data-action="stockAdjust" data-id="${i.id}">Ajuste de estoque</button>
        <button class="icon-btn" data-action="editIngredient" data-id="${i.id}" aria-label="Editar ${esc(i.name)}">${ICON.edit}</button>
        <button class="icon-btn hide-mobile" data-action="deleteIngredient" data-id="${i.id}" aria-label="Excluir ${esc(i.name)}">${ICON.trash}</button>
      </div>
    </div>`;
  }).join('');
}

/* ---------- 6.5 Vendas do dia ---------- */
const saleState = { cart: [], date: today(), payment: 'Pix', client: '', cat: 'Todos' };
const paySegmented = (active, action) => `<div class="segmented" role="radiogroup" aria-label="Forma de pagamento">${PAYMENTS.map((pm) =>
  `<button type="button" class="seg ${pm === active ? 'is-active' : ''}" role="radio" aria-checked="${pm === active}" data-action="${action}" data-v="${pm}">${pm}</button>`).join('')}</div>`;
function viewSales() {
  const s = saleState, isToday = s.date === today();
  return `
    ${pageHead('Vendas', isToday ? 'Toque nos produtos para montar a venda' : `Lançando vendas de <b>${fmtDate(s.date)}</b>`,
      `<div class="date-ctl">${isToday ? '' : `<button class="btn btn-sm btn-ghost" data-action="saleToday">Voltar para hoje</button>`}
        <input type="date" class="input-sm" value="${s.date}" max="${today()}" data-change="saleDate" aria-label="Data das vendas"></div>`)}
    <div class="sales-layout">
      <div class="tiles-area">${saleCatTabs()}<div class="tiles" id="tiles">${saleTiles()}</div></div>
      <div id="cartBox" class="${s.cart.length ? '' : 'is-empty'}">${cartHtml()}</div>
      <div id="dayList">${dayListHtml()}</div>
    </div>
    <div id="cartBar">${cartBarHtml()}</div>`;
}
/** Abas de categoria: só aparecem quando há mais de uma categoria ativa. */
function saleCatTabs() {
  const act = db.products.filter((p) => p.active);
  const cats = [...new Set(act.map((p) => p.category))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  if (cats.length < 2) return '';
  if (saleState.cat !== 'Todos' && !cats.includes(saleState.cat)) saleState.cat = 'Todos';
  return tabs(['Todos', ...cats].map((c) => ({ v: c, label: c, count: c === 'Todos' ? act.length : act.filter((p) => p.category === c).length })), saleState.cat, 'saleCat', 'cat');
}
function saleTiles() {
  const list = db.products.filter((p) => p.active && (saleState.cat === 'Todos' || p.category === saleState.cat)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  if (!list.length) return `<div class="tiles-empty">${emptyState(ICON.book, 'Nenhum produto ativo', 'Ative ou cadastre produtos no catálogo.', `<a class="btn btn-secondary" href="#catalogo">Ir para o catálogo</a>`)}</div>`;
  return list.map((p) => {
    const inCart = saleState.cart.find((c) => c.productId === p.id);
    return `<button class="tile ${inCart ? 'in-cart' : ''}" data-action="addToCart" data-id="${p.id}" aria-label="Adicionar ${esc(p.name)}">
      ${inCart ? `<span class="qty num">${inCart.qty}</span>` : ''}
      ${thumbHtml(p)}<span class="tname">${esc(p.name)}</span><span class="tprice num">${money(p.price)}</span></button>`;
  }).join('');
}
const cartTotal = () => sum(saleState.cart, (c) => { const p = prod(c.productId); return p ? p.price * c.qty : 0; });
function cartHtml() {
  const s = saleState;
  if (!s.cart.length) return `<section class="panel cart-panel">${panelHead('Venda atual')}${emptyState(ICON.cart, 'Nenhum item', 'Toque em um produto para começar.')}</section>`;
  return `<section class="panel cart-panel">
    <header class="panel-head"><h2>Venda atual</h2><button class="btn btn-sm btn-ghost" data-action="clearCart">Limpar</button></header>
    <div class="cart-items">${s.cart.map((c) => { const p = prod(c.productId); return `<div class="cart-item">
      <div class="row-text"><span class="row-title">${esc(p.name)}</span><span class="row-meta num">${money(p.price)} × ${c.qty} = <b>${money(p.price * c.qty)}</b></span></div>
      <div class="stepper"><button type="button" data-action="cartQty" data-id="${p.id}" data-d="-1" aria-label="Diminuir">${ICON.minus}</button><b class="num">${c.qty}</b><button type="button" data-action="cartQty" data-id="${p.id}" data-d="1" aria-label="Aumentar">${ICON.plus}</button></div>
    </div>`; }).join('')}</div>
    <div class="panel-body cart-form">
      <span class="label">Forma de pagamento</span>
      ${paySegmented(s.payment, 'salePay')}
      <label class="field"><span>Cliente <small>(opcional)</small></span><input list="clientList" value="${esc(s.client)}" placeholder="Nome do cliente" data-input="saleClient" autocomplete="off">
        <datalist id="clientList">${knownClients().map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <div class="total-line"><span>Total</span><span class="num">${money(cartTotal())}</span></div>
      <button class="btn btn-primary btn-lg btn-block hide-mobile" data-action="finishSale">${ICON.check}<span>Finalizar venda</span></button>
    </div>
  </section>`;
}
function cartBarHtml() {
  const s = saleState;
  if (!s.cart.length) return '';
  const n = sum(s.cart, (c) => c.qty);
  return `<div class="cartbar show-mobile"><div class="cartbar-info"><strong class="num">${money(cartTotal())}</strong><small>${plural(n, 'item', 'itens')} · ${s.payment}</small></div>
    <button class="btn btn-primary" data-action="finishSale">${ICON.check}<span>Finalizar</span></button></div>`;
}
function dayListHtml() {
  const list = salesOn(saleState.date).sort((a, b) => (b.time || '').localeCompare(a.time || ''));
  const total = sum(list, (s) => s.total);
  const isToday = saleState.date === today();
  return `<section class="panel">
    ${panelHead(isToday ? 'Vendas de hoje' : `Vendas de ${fmtDate(saleState.date)}`, list.length ? `<span class="num">${plural(list.length, 'venda', 'vendas')} · <b>${money(total)}</b></span>` : '')}
    ${list.length ? `
      <div class="pay-summary">${PAYMENTS.map((pm) => `<div><span class="label">${pm}</span><span class="num">${money(sum(list.filter((s) => s.payment === pm), (s) => s.total))}</span></div>`).join('')}</div>
      ${list.map((s) => `<div class="sale-row">
        <span class="sale-time num">${s.time || '—'}</span>
        <div class="row-text"><span class="row-title">${s.items.map((i) => `${num(i.qty)}× ${esc(i.name)}`).join(', ')}</span>
          <span class="row-meta">${s.payment}${s.client ? ' · ' + esc(s.client) : ''}</span></div>
        <span class="num sale-amount">${money(s.total)}</span>
        <span class="row-actions"><button class="icon-btn" data-action="editSale" data-id="${s.id}" aria-label="Editar venda">${ICON.edit}</button><button class="icon-btn" data-action="deleteSale" data-id="${s.id}" aria-label="Excluir venda">${ICON.trash}</button></span>
      </div>`).join('')}`
    : emptyState(ICON.cart, 'Nenhuma venda neste dia', 'As vendas finalizadas aparecem aqui.')}
  </section>`;
}
function renderSaleParts() {
  $('#tiles').innerHTML = saleTiles();
  $('#cartBox').innerHTML = cartHtml();
  $('#cartBox').classList.toggle('is-empty', !saleState.cart.length);
  $('#cartBar').innerHTML = cartBarHtml();
}

/* ---------- 6.6 Fechamento do mês ---------- */
let closeMonth = thisMonth();
function viewClosing() {
  const m = closeMonth, ms = monthSummary(m);
  const byProduct = productTotals(ms.sales);
  const byPay = PAYMENTS.map((pm) => { const l = ms.sales.filter((s) => s.payment === pm); return { pm, count: l.length, v: sum(l, (s) => s.total) }; });
  const weeks = weeksOfMonth(m, ms.sales);
  const weekMax = Math.max(...weeks.map((w) => w.v), 1);
  const marginTotal = ms.revenue ? ms.profit / ms.revenue * 100 : 0;
  const [y, mm] = m.split('-');

  return `
    <div class="print-only print-head"><h1>Lima Gourmet</h1><p>Fechamento de ${MONTHS[+mm - 1]} de ${y} · gerado em ${fmtDate(today())} às ${nowTime()}</p></div>
    ${pageHead('Fechamento', `${MONTHS[+mm - 1]} de ${y}`,
      `<div class="month-ctl no-print">
        <button class="icon-btn" data-action="closeMonthNav" data-d="-1" aria-label="Mês anterior">${ICON.left}</button>
        <input type="month" class="input-sm" value="${m}" data-change="closeMonth" aria-label="Mês e ano">
        <button class="icon-btn" data-action="closeMonthNav" data-d="1" aria-label="Próximo mês">${ICON.right}</button></div>`)}
    <div class="layout-2 layout-even">
      <div class="col">
        <section class="panel">
          ${panelHead('Resultado do mês', plural(ms.count, 'venda', 'vendas'))}
          <div class="panel-body">
            <dl class="statement">
              <div><dt>Faturamento</dt><dd class="num">${money(ms.revenue)}</dd></div>
              <div class="is-minus"><dt>Custo dos insumos vendidos</dt><dd class="num">− ${money(ms.cost)}</dd></div>
              <div class="is-minus"><dt>Despesas extras</dt><dd class="num">− ${money(ms.expenses)}</dd></div>
              <div class="result"><dt>Lucro líquido</dt><dd class="num ${ms.profit < 0 ? 'is-neg' : 'is-pos'}">${money(ms.profit)}</dd></div>
            </dl>
          </div>
          <div class="stats stats-inline">${stat('Margem', pct(marginTotal))}${stat('Ticket médio', money(ms.ticket))}${stat('Vendas', String(ms.count))}</div>
        </section>
        <section class="panel">
          ${panelHead('Despesas extras', `<span class="num">${money(ms.expenses)}</span>`)}
          <form class="expense-form no-print" data-submit="addExpense" novalidate>
            <label class="field"><span>Descrição</span><input id="expDesc" placeholder="Ex.: gás, entregas" autocomplete="off"></label>
            <label class="field"><span>Valor</span><span class="input-affix"><i>R$</i><input id="expVal" inputmode="decimal" placeholder="0,00"></span></label>
            <button class="btn btn-secondary" type="submit">${ICON.plus}<span>Lançar</span></button>
          </form>
          ${ms.expensesList.length ? ms.expensesList.map((e) => `<div class="list-row"><span class="row-title grow">${esc(e.desc)}</span><span class="num">${money(e.value)}</span>
            <button class="icon-btn no-print" data-action="deleteExpense" data-id="${e.id}" aria-label="Excluir despesa ${esc(e.desc)}">${ICON.trash}</button></div>`).join('')
          : `<p class="muted panel-note">Nenhuma despesa lançada neste mês.</p>`}
        </section>
      </div>
      <div class="col">
        <section class="panel">
          ${panelHead('Vendas por produto')}
          ${byProduct.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Produto</th><th class="num hide-mobile">Qtd</th><th class="num">Faturamento</th><th class="num">Lucro bruto</th></tr></thead>
            <tbody>${byProduct.map((r) => `<tr><td>${esc(r.name)}<span class="cell-sub show-mobile num">${num(r.qty)} un</span></td><td class="num hide-mobile">${num(r.qty)}</td><td class="num">${money(r.revenue)}</td><td class="num">${money(r.revenue - r.cost)}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td>Total</td><td class="num hide-mobile">${num(sum(byProduct, (r) => r.qty))}</td><td class="num">${money(ms.revenue)}</td><td class="num">${money(ms.revenue - ms.cost)}</td></tr></tfoot>
          </table></div>` : emptyState(ICON.chart, 'Sem vendas neste mês')}
        </section>
        <section class="panel">
          ${panelHead('Por forma de pagamento')}
          <div class="table-wrap"><table>
            <thead><tr><th>Forma</th><th class="num">Vendas</th><th class="num">Total</th><th class="num">Participação</th></tr></thead>
            <tbody>${byPay.map((x) => `<tr><td>${x.pm}</td><td class="num">${x.count}</td><td class="num">${money(x.v)}</td><td class="num">${pct(ms.revenue ? x.v / ms.revenue * 100 : 0)}</td></tr>`).join('')}</tbody>
          </table></div>
        </section>
        <section class="panel">
          ${panelHead('Por semana')}
          <div class="table-wrap"><table class="table-weeks">
            <thead><tr><th>Semana</th><th class="num">Vendas</th><th class="num">Total</th><th class="hide-print"></th></tr></thead>
            <tbody>${weeks.map((w) => `<tr><td class="nowrap">Semana ${w.n} <span class="muted">· ${pad(w.a)}–${pad(w.b)}</span></td><td class="num">${w.count}</td><td class="num">${money(w.v)}</td><td class="cell-meter hide-print">${meterBar(w.v, weekMax)}</td></tr>`).join('')}</tbody>
          </table></div>
        </section>
      </div>
    </div>
    <div class="actions-bar no-print">
      <button class="btn btn-secondary" data-action="csvClosing">${ICON.download}<span>Exportar CSV</span></button>
      <button class="btn btn-primary" data-action="printClosing">${ICON.print}<span>Gerar PDF</span></button>
    </div>`;
}
/** Semanas do mês: 1–7, 8–14, 15–21, 22–28, 29–fim. */
function weeksOfMonth(m, sales) {
  const last = daysInMonth(m), weeks = [];
  for (let w = 0; w * 7 < last; w++) {
    const a = w * 7 + 1, b = Math.min(a + 6, last);
    const l = sales.filter((s) => { const d = +s.date.slice(8, 10); return d >= a && d <= b; });
    weeks.push({ name: `Semana ${w + 1} (${pad(a)} a ${pad(b)})`, n: w + 1, a, b, count: l.length, v: sum(l, (s) => s.total), sales: l });
  }
  return weeks;
}

/* ---------- 6.7 Agenda: eventos e encomendas ---------- */
const evState = { month: thisMonth(), day: null, filter: 'proximos' };
const MONTH_ABBR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function viewEvents() {
  const m = evState.month;
  const hols = holidaysBetween(m + '-01', m + '-' + pad(daysInMonth(m)));
  const openN = db.events.filter((e) => e.status !== 'entregue').length;
  return `
    ${pageHead('Agenda', `Eventos e encomendas · ${openN} em aberto`, `<button class="btn btn-primary hide-mobile" data-action="editEvent">${ICON.plus}<span>Novo evento</span></button>`)}
    <div class="layout-agenda">
      <aside class="col col-side">
        <section class="panel">
          <div class="cal-head">
            <button class="icon-btn" data-action="evMonth" data-d="-1" aria-label="Mês anterior">${ICON.left}</button>
            <h2>${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}</h2>
            <button class="icon-btn" data-action="evMonth" data-d="1" aria-label="Próximo mês">${ICON.right}</button>
          </div>
          ${calendarHtml(m, hols)}
          <div class="cal-legend"><span><i class="lg-event"></i>Evento</span><span><i class="lg-holiday"></i>Data comemorativa</span><span><i class="lg-today"></i>Hoje</span></div>
        </section>
        ${hols.length ? `<section class="panel">${panelHead('Datas comemorativas')}
          ${hols.map((h) => `<div class="list-row hol-row"><span class="ico-badge tone-brand">${ICON.star}</span><div class="row-text">
            <span class="row-title">${h.name} <span class="muted">· ${fmtDate(h.date)}, ${relDays(h.date)}</span></span><span class="row-meta">${h.tip}</span></div></div>`).join('')}</section>` : ''}
      </aside>
      <div class="col">
        ${tabs([['proximos', 'Próximos'], ['todos', 'Todos'], ['pendente', 'Pendentes'], ['confirmado', 'Confirmados'], ['entregue', 'Entregues']]
          .map(([v, label]) => ({ v, label })), evState.day ? '' : evState.filter, 'evFilter', 'v')}
        ${evState.day ? `<div class="notice">${ICON.calendar}<p>Mostrando <b>${fmtDate(evState.day)}</b></p><button class="btn btn-sm btn-secondary" data-action="evDay" data-date="">Ver todos</button></div>` : ''}
        <section class="panel" id="evList">${eventList()}</section>
      </div>
    </div>
    <button class="fab show-mobile" data-action="editEvent">${ICON.plus}<span>Novo evento</span></button>`;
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
    cells.push(`<button class="${cls}" data-action="evDay" data-date="${date}" ${hol ? `title="${hol.name}"` : ''} aria-label="${fmtDate(date)}${hol ? ' - ' + hol.name : ''}${evs.length ? ' - ' + plural(evs.length, 'evento', 'eventos') : ''}">
      <span class="dn num">${d}</span><span class="dots">${evs.slice(0, 3).map(() => '<i></i>').join('')}</span></button>`);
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
  if (!list.length) return emptyState(ICON.calendar, 'Nenhum evento aqui', 'Cadastre aniversários, encomendas e festas.', `<button class="btn btn-secondary" data-action="editEvent">${ICON.plus}<span>Novo evento</span></button>`);
  return list.map((e) => {
    const late = e.status !== 'entregue' && e.date < t;
    const rest = (e.value || 0) - (e.deposit || 0);
    const d = parseYmd(e.date);
    const tone = { pendente: 'warning', confirmado: 'info', entregue: 'success' }[e.status];
    return `<article class="ev-row ${late ? 'is-late' : ''}">
      <div class="ev-date"><span class="ev-day num">${d.getDate()}</span><span class="ev-month">${MONTH_ABBR[d.getMonth()]}</span></div>
      <div class="ev-body">
        <div class="ev-top"><h3>${esc(e.name)}</h3>${tag(STATUS[e.status].label, tone)}</div>
        <p class="row-meta">${e.time ? e.time + ' · ' : ''}<span class="${late ? 'text-danger' : ''}">${relDays(e.date)}${late ? ' · atrasado' : ''}</span>${e.client ? ' · ' + esc(e.client) : ''}</p>
        ${e.items.length ? `<p class="ev-items">${e.items.map((i) => { const p = prod(i.productId); return `${num(i.qty)}× ${esc(p ? p.name : 'Produto removido')}`; }).join(' · ')}</p>` : ''}
        ${e.notes ? `<p class="ev-notes">${esc(e.notes)}</p>` : ''}
        <dl class="ev-money"><div><dt>Valor</dt><dd class="num">${money(e.value)}</dd></div><div><dt>Sinal</dt><dd class="num">${money(e.deposit)}</dd></div>
          <div><dt>A receber</dt><dd class="num ${rest > 0 ? 'text-warning' : 'text-success'}">${money(rest)}</dd></div></dl>
        <div class="ev-actions">
          <select class="input-sm" data-change="eventStatus" data-id="${e.id}" aria-label="Status de ${esc(e.name)}">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === e.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
          ${e.status === 'entregue' && !e.saleId ? `<button class="btn btn-sm btn-secondary" data-action="eventToSale" data-id="${e.id}">Lançar como venda</button>` : ''}
          ${e.saleId ? `<span class="row-meta ev-done">${ICON.check} Lançado nas vendas</span>` : ''}
          <span class="grow"></span>
          <button class="icon-btn" data-action="editEvent" data-id="${e.id}" aria-label="Editar ${esc(e.name)}">${ICON.edit}</button>
          <button class="icon-btn" data-action="deleteEvent" data-id="${e.id}" aria-label="Excluir ${esc(e.name)}">${ICON.trash}</button>
        </div>
      </div>
    </article>`;
  }).join('');
}

/* ---------- 6.8 Configurações e backup ---------- */
let installPrompt = null;
const setting = (icon, title, desc, action) => `<div class="setting"><span class="ico-badge">${icon}</span><div class="row-text"><span class="row-title">${title}</span><span class="row-meta">${desc}</span></div><div class="setting-action">${action}</div></div>`;
function viewConfig() {
  const bytes = new Blob([localStorage.getItem(STORAGE_KEY) || '']).size;
  return `
    ${pageHead('Configurações', 'Sincronização, exportação, backup e instalação')}
    ${syncPanel()}
    <section class="panel">
      ${panelHead('Exportar e compartilhar')}
      ${setting(ICON.sheet, 'Planilha completa', 'Excel (.xlsx) com resumo mensal, vendas, produtos, ficha técnica, insumos, eventos e despesas — uma aba para cada.',
        `<button class="btn btn-primary" data-action="exportAll">${ICON.download}<span>Exportar tudo (Excel)</span></button>`)}
      ${setting(ICON.share, 'Compartilhar planilha', 'Envia a planilha completa por WhatsApp, e-mail ou Drive.',
        `<button class="btn btn-secondary" data-action="shareAll">${ICON.share}<span>Compartilhar planilha</span></button>`)}
      ${setting(ICON.upload, 'Importar planilha', 'Carrega uma planilha exportada pelo Lima Gourmet. Substitui os dados deste aparelho.',
        `<label class="btn btn-secondary">${ICON.upload}<span>Importar planilha</span><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-change="importXlsx" hidden></label>`)}
    </section>
    <section class="panel">
      ${panelHead('Backup')}
      <p class="panel-note muted">Os dados ficam só neste aparelho. Faça backup toda semana e guarde no Drive ou no WhatsApp.</p>
      ${setting(ICON.database, 'Exportar backup', 'Arquivo .json com todos os dados.', `<button class="btn btn-secondary" data-action="exportJson">${ICON.download}<span>Exportar backup (JSON)</span></button>`)}
      ${setting(ICON.upload, 'Importar backup', 'Restaura um arquivo .json. Substitui os dados atuais.', `<label class="btn btn-secondary">${ICON.upload}<span>Importar backup</span><input type="file" accept="application/json,.json" data-change="importJson" hidden></label>`)}
    </section>
    ${copiesPanel()}
    <section class="panel">
      ${panelHead('Planilhas separadas (CSV)')}
      ${[['csvSales', 'Vendas', 'Todas as vendas, item a item.'], ['csvProducts', 'Produtos e margens', 'Preços, custos e ficha técnica.'],
        ['csvIngredients', 'Matéria-prima', 'Estoque, mínimo e fornecedores.'], ['csvEvents', 'Eventos e encomendas', 'Agenda com valores e status.']]
        .map(([a, t, d]) => setting(ICON.sheet, t, d, `<button class="btn btn-sm btn-secondary" data-action="${a}">${ICON.download}<span>CSV</span></button>`)).join('')}
    </section>
    <section class="panel">
      ${panelHead('Dados de exemplo')}
      ${setting(ICON.book, 'Carregar exemplos', 'Produtos, insumos, vendas e eventos fictícios para testar.', `<button class="btn btn-secondary" data-action="loadSeed">Carregar</button>`)}
      ${setting(ICON.trash, 'Remover exemplos', 'Apaga somente os registros de exemplo. Seus cadastros ficam.', `<button class="btn btn-secondary" data-action="clearSeed" ${hasSeed() ? '' : 'disabled'}>Remover</button>`)}
    </section>
    <section class="panel">
      ${panelHead('Instalar no celular')}
      ${installPrompt ? setting(ICON.phone, 'Instalar aplicativo', 'Adiciona o Lima Gourmet à tela inicial.', `<button class="btn btn-primary" data-action="install">Instalar</button>`) : ''}
      ${setting(ICON.phone, 'Android (Chrome)', 'Menu ⋮ → Instalar app ou Adicionar à tela inicial.', '')}
      ${setting(ICON.phone, 'iPhone (Safari)', 'Botão Compartilhar → Adicionar à Tela de Início.', '')}
    </section>
    <section class="panel panel-danger">
      ${panelHead('Zona de risco')}
      ${setting(ICON.alert, 'Apagar todos os dados', 'Remove tudo deste aparelho. Não pode ser desfeito.', `<button class="btn btn-danger" data-action="wipeAll">Apagar tudo</button>`)}
    </section>
    <p class="footnote">Lima Gourmet ${APP_VERSION} · ${(bytes / 1024).toFixed(0)} KB armazenados · funciona offline</p>`;
}

/* =====================================================================
   9. SINCRONIZAÇÃO COM O GITHUB (arquivo dados.json numa branch própria)
   ---------------------------------------------------------------------
   - O arquivo tem o mesmo formato do backup (.json) + "atualizadoEm".
   - Fica numa branch separada (padrão "dados"), nunca na branch que
     publica o site.
   - O token fica só neste aparelho (chave SYNC_TOKEN_KEY) e nunca entra
     no backup, nas cópias de segurança nem no arquivo do GitHub.
   - Antes de substituir qualquer versão, a perdedora vira uma cópia
     local recuperável (até 8, em Configurações › Cópias de segurança).
   ===================================================================== */
const SYNC_CFG_KEY = 'limagourmet:sync';         // { repo, branch, private, defaultBranch }
const SYNC_TOKEN_KEY = 'limagourmet:sync-token'; // token (só neste aparelho)
const SYNC_STATE_KEY = 'limagourmet:sync-state'; // { sha, dirty, localUpdatedAt, lastSyncAt, error, needsChoice }
const COPIES_KEY = 'limagourmet:copias';         // [{ at, reason, data }]
const SYNC_FILE = 'dados.json';
const SYNC_DEBOUNCE_MS = 4000;
const SYNC_RETRY_MS = 30000;
const MAX_COPIES = 8;
const DATA_KEYS = ['ingredients', 'products', 'sales', 'expenses', 'events'];

const readJson = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
const writeJson = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const syncCfg = () => readJson(SYNC_CFG_KEY, null);
const syncToken = () => localStorage.getItem(SYNC_TOKEN_KEY) || '';
const syncOn = () => !!(syncCfg() && syncToken());
let syncState = Object.assign({ sha: null, dirty: false, localUpdatedAt: null, lastSyncAt: null, error: null, needsChoice: false }, readJson(SYNC_STATE_KEY, {}));
const saveSyncState = () => writeJson(SYNC_STATE_KEY, syncState);
let syncBusy = false, syncAgain = false, syncTimer = null, retryTimer = null;

/** Valida e normaliza dados vindos de fora (backup, planilha ou GitHub). Lança erro se inválido. */
function normalizeData(data) {
  if (!data || typeof data !== 'object' || !DATA_KEYS.every((k) => Array.isArray(data[k]))) throw new Error('formato');
  const clean = { ...data };
  delete clean.app; delete clean.exportedAt; delete clean.atualizadoEm;
  return Object.assign(emptyDb(), clean);
}
/** Só registros de exemplo (ou nada): conta como aparelho vazio. */
const isEffectivelyEmpty = (d) => DATA_KEYS.every((k) => d[k].every((x) => x.seed));
const sameData = (a, b) => DATA_KEYS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
const countsText = (d) => `${d.products.length} produto(s), ${d.ingredients.length} insumo(s), ${d.sales.length} venda(s), ${d.events.length} evento(s)`;

/** Grava os dados no aparelho SEM marcar alteração pendente (usado ao aplicar a versão do GitHub). */
function persistLocal() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); }
  catch (e) { console.error(e); toast('Não foi possível salvar: armazenamento cheio.', 'error'); }
}
/** Chamado por save(): marca alteração local e agenda o envio. */
function markLocalChange() {
  syncState.dirty = true;
  syncState.localUpdatedAt = new Date().toISOString();
  saveSyncState();
  if (!syncOn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), SYNC_DEBOUNCE_MS);
  updateSyncUi();
}

/* ---------- Cópias de segurança locais ---------- */
function listCopies() { return readJson(COPIES_KEY, []); }
function keepCopy(data, reason) {
  const copies = [{ at: new Date().toISOString(), reason, data: normalizeData(data) }, ...listCopies()].slice(0, MAX_COPIES);
  // Se o armazenamento encher (fotos grandes), descarta as mais antigas
  while (copies.length) {
    try { writeJson(COPIES_KEY, copies); return true; } catch { copies.pop(); }
  }
  console.warn('Sem espaço para guardar a cópia de segurança');
  return false;
}

/* ---------- Base64 de UTF-8 (sem quebrar acentos) ---------- */
function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/* ---------- API REST do GitHub ---------- */
class SyncError extends Error { constructor(msg, code) { super(msg); this.code = code; } }
async function gh(path, { method = 'GET', body, accept, token = syncToken(), keepalive = false } = {}) {
  let res;
  try {
    res = await fetch(`https://api.github.com${path}`, {
      method, cache: 'no-store', keepalive,
      headers: { Authorization: `Bearer ${token}`, Accept: accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new SyncError('Sem conexão. Tento de novo depois.', 'offline');
  }
  if (res.ok) return res;
  const s = res.status;
  if (s === 401) throw new SyncError('Token inválido ou expirado.', 401);
  if (s === 403) throw new SyncError(res.headers.get('x-ratelimit-remaining') === '0'
    ? 'Limite de uso da API do GitHub atingido. Tento de novo mais tarde.' : 'O token não tem permissão de escrita neste repositório.', 403);
  if (s === 404) throw new SyncError('Repositório não encontrado ou sem acesso.', 404);
  if (s === 409 || s === 422) throw new SyncError('A versão no GitHub mudou durante o envio.', 'conflict');
  throw new SyncError(`Erro do GitHub (${s}).`, s);
}
const contentsPath = (cfg) => `/repos/${cfg.repo}/contents/${SYNC_FILE}`;

/** Lê dados.json. Retorna null se o arquivo ainda não existe. */
async function getRemote(cfg = syncCfg(), token) {
  let res;
  try { res = await gh(`${contentsPath(cfg)}?ref=${encodeURIComponent(cfg.branch)}`, { token }); }
  catch (e) { if (e.code === 404) return null; throw e; }
  const meta = await res.json();
  let text;
  if (meta.encoding === 'base64' && meta.content) text = b64decode(meta.content);
  else { // arquivos acima de 1 MB vêm sem conteúdo: lê o arquivo bruto
    const raw = await gh(`${contentsPath(cfg)}?ref=${encodeURIComponent(cfg.branch)}`, { token, accept: 'application/vnd.github.raw' });
    text = new TextDecoder().decode(new Uint8Array(await raw.arrayBuffer()));
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new SyncError('O arquivo dados.json no GitHub está corrompido. Nada foi alterado.', 'invalid'); }
  let data;
  try { data = normalizeData(parsed); } catch { throw new SyncError('O arquivo dados.json no GitHub não é do Lima Gourmet. Nada foi alterado.', 'invalid'); }
  return { sha: meta.sha, data, updatedAt: parsed.atualizadoEm || null };
}
/** Monta o arquivo: mesmo formato do backup + atualizadoEm. Nunca inclui o token. */
function remotePayload(updatedAt) {
  return JSON.stringify({ app: 'Lima Gourmet', exportedAt: new Date().toISOString(), atualizadoEm: updatedAt, ...db }, null, 2);
}
async function putRemote(sha, { token, keepalive = false, cfg = syncCfg() } = {}) {
  const updatedAt = syncState.localUpdatedAt || new Date().toISOString();
  const body = { message: `Lima Gourmet: dados de ${fmtDate(today())}`, content: b64encode(remotePayload(updatedAt)), branch: cfg.branch };
  if (sha) body.sha = sha;
  const res = await gh(contentsPath(cfg), { method: 'PUT', body, token, keepalive });
  return (await res.json()).content.sha;
}

/** Aplica a versão do GitHub no aparelho, guardando antes a versão local. */
function applyRemote(remote, reason) {
  if (!isEffectivelyEmpty(db)) keepCopy(db, reason);
  db = remote.data;
  persistLocal();
  saleState.cart = [];
  Object.assign(syncState, { sha: remote.sha, dirty: false, localUpdatedAt: remote.updatedAt });
  if (location.hash.split('/')[0] !== '#produto') refresh();
}

/** Envia o que está no aparelho. Alteração feita durante o envio continua pendente. */
async function pushLocal(sha) {
  const stampAtStart = syncState.localUpdatedAt;
  const newSha = await putRemote(sha);
  syncState.sha = newSha;
  syncState.dirty = syncState.localUpdatedAt !== stampAtStart;
  if (syncState.dirty) { clearTimeout(syncTimer); syncTimer = setTimeout(() => syncNow(), SYNC_DEBOUNCE_MS); }
}

/**
 * Sincroniza: busca a versão do GitHub e decide.
 *  - GitHub mudou e nada pendente aqui → aplica a do GitHub.
 *  - Os dois mudaram → vence o "atualizadoEm" mais recente (a outra vira cópia).
 *  - Só aqui mudou → envia.
 */
async function syncNow({ retry = true } = {}) {
  if (!syncOn() || syncState.needsChoice) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true; clearTimeout(syncTimer); clearTimeout(retryTimer);
  setSyncStatus('syncing');
  try {
    const remote = await getRemote();
    if (remote && remote.sha !== syncState.sha) {
      if (isEffectivelyEmpty(db) && !isEffectivelyEmpty(remote.data)) applyRemote(remote, 'Aparelho antes de recuperar do GitHub');
      else if (!syncState.dirty) applyRemote(remote, 'Aparelho antes de receber a versão do GitHub');
      else {
        const remoteNewer = (remote.updatedAt || '') > (syncState.localUpdatedAt || '');
        if (remoteNewer) { applyRemote(remote, 'Aparelho (conflito: a versão do GitHub era mais recente)'); toast('Havia mudanças nos dois lados. Ficou a versão mais recente (GitHub); a deste aparelho foi guardada em Cópias de segurança.'); }
        else { keepCopy(remote.data, 'GitHub (conflito: a versão deste aparelho era mais recente)'); await pushLocal(remote.sha); }
      }
    } else if (syncState.dirty) {
      await pushLocal(remote ? remote.sha : null);
    }
    syncState.error = null; syncState.lastSyncAt = new Date().toISOString();
  } catch (e) {
    if (e.code === 'conflict' && retry) { syncBusy = false; return syncNow({ retry: false }); }
    console.warn('Sincronização:', e);
    syncState.error = { msg: e.message || 'Falha ao sincronizar.', code: e.code ?? null, at: new Date().toISOString() };
    if (e.code === 'offline' || e.code === 'conflict' || e.code === 403) retryTimer = setTimeout(() => syncNow(), SYNC_RETRY_MS);
  } finally {
    saveSyncState();
    syncBusy = false;
    setSyncStatus();
    if (syncAgain) { syncAgain = false; syncNow(); }
  }
}

/** Ao sair do app: tenta enviar o que está pendente na hora. */
function flushOnExit() {
  if (!syncOn() || !syncState.dirty || syncBusy || syncState.needsChoice || !syncState.sha) return;
  const size = remotePayload(syncState.localUpdatedAt).length;
  // keepalive só aceita corpos pequenos (~64 KB); acima disso tenta um envio comum
  putRemote(syncState.sha, { keepalive: size < 48000 })
    .then((sha) => { syncState.sha = sha; syncState.dirty = false; syncState.lastSyncAt = new Date().toISOString(); saveSyncState(); })
    .catch(() => {}); // continua pendente; vai na próxima abertura
}

/* ---------- Conectar / desconectar ---------- */
function repoFromUrl() {
  const m = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return m && seg ? `${m[1]}/${seg}` : '';
}
async function connectSync(repo, branch, token) {
  // 1. Repositório e permissões
  const info = await (await gh(`/repos/${repo}`, { token })).json();
  if (branch === info.default_branch) throw new SyncError(`A branch "${branch}" é a principal do repositório (publica o site). Use outra, por exemplo "dados".`, 'default');
  // 2. Cria a branch a partir da principal, se ainda não existir
  try { await gh(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, { token }); }
  catch (e) {
    if (e.code !== 404) throw e;
    const base = await (await gh(`/repos/${repo}/git/ref/heads/${encodeURIComponent(info.default_branch)}`, { token })).json();
    await gh(`/repos/${repo}/git/refs`, { method: 'POST', token, body: { ref: `refs/heads/${branch}`, sha: base.object.sha } });
  }
  const cfg = { repo, branch, private: !!info.private, defaultBranch: info.default_branch };
  // 3. Primeira leitura (valida antes de gravar qualquer configuração)
  const remote = await getRemote(cfg, token);
  writeJson(SYNC_CFG_KEY, cfg);
  localStorage.setItem(SYNC_TOKEN_KEY, token);
  Object.assign(syncState, { sha: null, error: null, needsChoice: false });
  if (!syncState.localUpdatedAt) syncState.localUpdatedAt = new Date().toISOString();

  if (!remote) { syncState.dirty = true; saveSyncState(); await syncNow(); return 'Conectado. Dados deste aparelho enviados ao GitHub.'; }
  if (isEffectivelyEmpty(db) && !isEffectivelyEmpty(remote.data)) { applyRemote(remote, 'Aparelho antes de recuperar do GitHub'); markSynced(); return `Conectado. Recuperados ${countsText(remote.data)}.`; }
  if (sameData(db, remote.data)) { Object.assign(syncState, { sha: remote.sha, dirty: false }); markSynced(); return 'Conectado. Os dados já estavam iguais.'; }
  syncState.needsChoice = true; saveSyncState();
  return chooseVersion(remote);
}
function markSynced() { syncState.error = null; syncState.lastSyncAt = new Date().toISOString(); saveSyncState(); setSyncStatus(); }

/** Os dois lados têm dados diferentes: pergunta (dentro da página) qual manter. */
function chooseVersion(remote) {
  return new Promise((resolve) => {
    syncChoice = async (which) => {
      syncChoice = null; closeModal();
      if (!which) { resolve('Sincronização pausada até você escolher qual versão manter.'); refresh(); return; }
      syncState.needsChoice = false;
      if (which === 'github') { applyRemote(remote, 'Aparelho antes de usar a versão do GitHub'); markSynced(); resolve('Pronto: usando os dados do GitHub. Os deste aparelho foram guardados em Cópias de segurança.'); }
      else {
        keepCopy(remote.data, 'GitHub antes de enviar os dados deste aparelho');
        syncState.dirty = true; syncState.sha = remote.sha; syncState.localUpdatedAt = new Date().toISOString(); saveSyncState();
        await syncNow(); resolve('Pronto: dados deste aparelho enviados. A versão do GitHub foi guardada em Cópias de segurança.');
      }
      refresh();
    };
    openModal(`${modalHead('Qual versão manter?', 'Este aparelho e o GitHub têm dados diferentes.')}
      <div class="choice-list">
        <div class="choice"><span class="row-title">GitHub</span><span class="row-meta">${countsText(remote.data)}${remote.updatedAt ? ` · alterado em ${fmtDateTime(remote.updatedAt)}` : ''}</span>
          <button class="btn btn-primary btn-block" data-action="syncChoose" data-v="github">Usar os do GitHub</button></div>
        <div class="choice"><span class="row-title">Este aparelho</span><span class="row-meta">${countsText(db)}</span>
          <button class="btn btn-secondary btn-block" data-action="syncChoose" data-v="local">Enviar os deste aparelho</button></div>
      </div>
      <p class="hint">A versão que não for escolhida fica guardada em Configurações › Cópias de segurança.</p>`);
  });
}
let syncChoice = null;
function disconnectSync() {
  localStorage.removeItem(SYNC_TOKEN_KEY);
  localStorage.removeItem(SYNC_CFG_KEY);
  clearTimeout(syncTimer); clearTimeout(retryTimer);
  Object.assign(syncState, { sha: null, error: null, needsChoice: false, lastSyncAt: null });
  saveSyncState();
}

/* ---------- Interface ---------- */
const fmtTime = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDateTime = (iso) => { const d = new Date(iso); return `${fmtDate(ymd(d))} às ${fmtTime(iso)}`; };
let syncPhase = '';
function setSyncStatus(phase = '') { syncPhase = phase; updateSyncUi(); }
function syncStatusText() {
  if (syncPhase === 'syncing') return { tone: 'info', text: 'Sincronizando…' };
  if (syncState.needsChoice) return { tone: 'warning', text: 'Escolha qual versão manter para continuar.' };
  if (syncState.error) return { tone: 'danger', text: syncState.error.msg };
  if (syncState.dirty) return { tone: 'warning', text: 'Aguardando envio.' };
  if (syncState.lastSyncAt) return { tone: 'success', text: `Em dia, última sincronização às ${fmtTime(syncState.lastSyncAt)}.` };
  return { tone: '', text: 'Conectado.' };
}
function updateSyncUi() {
  const el = document.getElementById('syncStatus');
  if (el) { const s = syncStatusText(); el.className = `sync-status is-${s.tone}`; el.textContent = s.text; }
}
/** Faixa discreta na tela inicial quando a sincronização falha. */
function syncBanner() {
  if (!syncOn() || !(syncState.error || syncState.needsChoice)) return '';
  const msg = syncState.needsChoice ? 'Sincronização pausada: escolha qual versão manter.' : `Sincronização com o GitHub falhou: ${esc(syncState.error.msg)}`;
  return `<a class="notice notice-danger" href="#config">${ICON.alert}<p>${msg}</p><span class="notice-link">Ver ajustes</span></a>`;
}
function syncPanel() {
  const cfg = syncCfg(), on = syncOn();
  if (!on) {
    const repo = cfg?.repo || repoFromUrl();
    return `<section class="panel" id="sync">
      ${panelHead('Sincronização')}
      <p class="panel-note muted">Guarda uma cópia dos dados num arquivo do seu repositório no GitHub. Assim nada se perde ao limpar o navegador ou trocar de aparelho.</p>
      <form class="panel-body" data-submit="syncConnect" novalidate autocomplete="off">
        <div class="grid-2">
          <label class="field"><span>Repositório</span><input id="syRepo" value="${esc(repo)}" placeholder="usuario/repositorio" autocapitalize="off" spellcheck="false"></label>
          <label class="field"><span>Branch</span><input id="syBranch" value="${esc(cfg?.branch || 'dados')}" autocapitalize="off" spellcheck="false"></label>
        </div>
        <label class="field"><span>Token de acesso</span><input id="syToken" type="password" placeholder="github_pat_…" autocomplete="off"></label>
        <p class="hint">Crie em github.com › Settings › Developer settings › <b>Fine-grained tokens</b>: dê acesso <b>só a este repositório</b> e a permissão <b>Contents: Read and write</b>. O token fica só neste aparelho.</p>
        <button class="btn btn-primary mt" type="submit">Conectar</button>
      </form>
    </section>`;
  }
  const s = syncStatusText();
  return `<section class="panel" id="sync">
    ${panelHead('Sincronização', `<span class="muted">${esc(cfg.repo)} · ${esc(cfg.branch)}</span>`)}
    ${cfg.private ? '' : `<div class="notice notice-danger panel-inset">${ICON.alert}<p><b>Repositório público:</b> qualquer pessoa pode ver estes dados (vendas, clientes, valores) no github.com. Torne o repositório privado ou use outro.</p></div>`}
    <div class="setting"><span class="ico-badge">${ICON.database}</span><div class="row-text"><span class="row-title">Situação</span><span id="syncStatus" class="sync-status is-${s.tone}">${s.text}</span></div>
      <div class="setting-action">${syncState.needsChoice
        ? `<button class="btn btn-primary" data-action="syncResolve">Escolher versão</button>`
        : `<button class="btn btn-secondary" data-action="syncNowBtn">Sincronizar agora</button>`}</div></div>
    ${setting(ICON.x, 'Desconectar', 'Para de sincronizar e apaga o token deste aparelho. Os dados continuam aqui e no GitHub.', `<button class="btn btn-ghost" data-action="syncDisconnect">Desconectar</button>`)}
  </section>`;
}
function copiesPanel() {
  const copies = listCopies();
  if (!copies.length) return '';
  return `<section class="panel">
    ${panelHead('Cópias de segurança', `<span class="muted">últimas ${MAX_COPIES}</span>`)}
    <p class="panel-note muted">Versões que foram substituídas pela sincronização. Restaurar troca os dados atuais por esta cópia (a atual também é guardada).</p>
    ${copies.map((c, i) => setting(ICON.clock, fmtDateTime(c.at), `${esc(c.reason)} · ${countsText(c.data)}`,
      `<button class="btn btn-sm btn-secondary" data-action="restoreCopy" data-i="${i}">Restaurar</button>`)).join('')}
  </section>`;
}

/** Liga os gatilhos: abrir o app, voltar a ele, internet de volta e saída. */
function initSync() {
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushOnExit(); else syncNow(); });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('pagehide', flushOnExit);
  if (syncOn()) syncNow();
}

/* =====================================================================
   7. AÇÕES — delegação de eventos (data-action / data-change / data-input / data-submit)
   ===================================================================== */
const actions = {
  closeModal() { if (syncChoice) syncChoice(null); else closeModal(); },

  /* --- Sincronização --- */
  syncChoose(ds) { syncChoice?.(ds.v); },
  syncNowBtn(ds, el) { withBusy(el, 'Sincronizando…', () => syncNow()).then(() => refresh()); },
  async syncResolve(ds, el) {
    await withBusy(el, 'Buscando…', async () => {
      try {
        const remote = await getRemote();
        if (!remote) { syncState.needsChoice = false; syncState.dirty = true; saveSyncState(); await syncNow(); refresh(); return; }
        toast(await chooseVersion(remote), 'ok');
      } catch (e) { toast(e.message, 'error'); }
    });
  },
  async syncDisconnect() {
    if (!await confirmDialog('Desconectar a sincronização?\nO token será apagado deste aparelho. Os dados continuam aqui e no GitHub.', { ok: 'Desconectar' })) return;
    disconnectSync(); toast('Sincronização desconectada.'); refresh();
  },
  async restoreCopy(ds) {
    const c = listCopies()[+ds.i];
    if (!c) return;
    if (!await confirmDialog(`Restaurar a cópia de ${fmtDateTime(c.at)}?\n${countsText(c.data)}.\nOs dados atuais também serão guardados como cópia.`, { ok: 'Restaurar' })) return;
    keepCopy(db, 'Aparelho antes de restaurar uma cópia');
    db = normalizeData(c.data); saleState.cart = [];
    save(); toast('Cópia restaurada.', 'ok'); refresh();
  },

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
  removePhoto() { draft.photo = ''; $('#photoPrev').innerHTML = thumbHtml(draft, 'lg'); $('#btnRemovePhoto').classList.add('hidden'); },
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
        <button class="btn btn-primary btn-block btn-lg" type="submit">Salvar</button>
        ${i ? `<button type="button" class="btn btn-ghost btn-block text-danger mt" data-action="deleteIngredient" data-id="${i.id}">${ICON.trash}<span>Excluir insumo</span></button>` : ''}
      </form>`);
  },
  async deleteIngredient(ds) {
    const i = ing(ds.id);
    const used = db.products.filter((p) => p.recipe.some((r) => r.ingredientId === i.id));
    const msg = `Excluir "${i.name}"?` + (used.length ? `\nEle será removido da ficha técnica de: ${used.map((p) => p.name).join(', ')}.` : '');
    if (!await confirmDialog(msg, { ok: 'Excluir', danger: true })) return;
    used.forEach((p) => { p.recipe = p.recipe.filter((r) => r.ingredientId !== i.id); });
    db.ingredients = db.ingredients.filter((x) => x.id !== i.id);
    save(); closeModal(); toast('Insumo excluído.'); refresh();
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
        <button class="btn btn-primary btn-block btn-lg" type="submit">Registrar entrada</button>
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
        <button class="btn btn-primary btn-block btn-lg" type="submit">Salvar ajuste</button>
      </form>`);
  },

  /* --- Vendas --- */
  saleCat(ds) { saleState.cat = ds.cat; refresh(); },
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
    else toast(`Venda de ${money(sale.total)} registrada`, 'ok');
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
        <span class="label">Forma de pagamento</span>
        <div class="segmented">${PAYMENTS.map((pm) => `<label class="seg ${pm === s.payment ? 'is-active' : ''}">
          <input type="radio" name="ePay" value="${pm}" ${pm === s.payment ? 'checked' : ''} class="sr-only" data-change="radioChip">${pm}</label>`).join('')}</div>
        <div class="grid2">
          <label class="field"><span>Cliente</span><input id="eClient" value="${esc(s.client)}"></label>
          <label class="field"><span>Data</span><input type="date" id="eDate" value="${s.date}" max="${today()}"></label>
        </div>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Salvar alterações</button>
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
        <button type="button" class="btn btn-sm btn-secondary" data-action="evAddItem">${ICON.plus} Adicionar produto</button>
        <p class="hint" id="evSuggest">${evSuggestHtml()}</p>
        <div class="grid2 mt">
          <label class="field"><span>Valor total (R$) <em>*</em></span><input id="evValue" inputmode="decimal" value="${numField(evDraft.value)}" placeholder="0,00"></label>
          <label class="field"><span>Sinal pago (R$)</span><input id="evDeposit" inputmode="decimal" value="${numField(evDraft.deposit)}" placeholder="0,00"></label>
        </div>
        <label class="field"><span>Status</span><select id="evStatus">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === evDraft.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select></label>
        <label class="field"><span>Observações</span><textarea id="evNotes" placeholder="Sabores, decoração, endereço…">${esc(evDraft.notes)}</textarea></label>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Salvar evento</button>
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
        <span class="label">Forma de pagamento</span>
        <div class="segmented">${PAYMENTS.map((pm, k) => `<label class="seg ${k === 0 ? 'is-active' : ''}">
          <input type="radio" name="esPay" value="${pm}" ${k === 0 ? 'checked' : ''} class="sr-only" data-change="radioChip">${pm}</label>`).join('')}</div>
        <label class="field"><span>Data da venda</span><input type="date" id="esDate" value="${date}" max="${today()}"></label>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Lançar venda</button>
      </form>`);
  },

  /* --- Configurações --- */
  exportJson,
  exportAll: (ds, el) => withBusy(el, 'Gerando planilha…', exportAllXlsx),
  shareAll: (ds, el) => withBusy(el, 'Preparando…', shareAllXlsx),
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
      $('#photoPrev').innerHTML = thumbHtml(draft, 'lg');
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
  radioChip(el) { $$(`input[name="${el.name}"]`).forEach((r) => r.parentElement.classList.toggle('is-active', r.checked)); },
  importJson(el) { const f = el.files[0]; if (f) importJson(f); el.value = ''; },
  importXlsx(el) { const f = el.files[0]; if (f) { toast('Lendo planilha…'); importXlsx(f); } el.value = ''; },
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
  async syncConnect(form) {
    const repo = $('#syRepo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '');
    const branch = $('#syBranch').value.trim() || 'dados';
    const token = $('#syToken').value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return invalid($('#syRepo'), 'Informe o repositório no formato usuario/repositorio.');
    if (!token) return invalid($('#syToken'), 'Cole o token de acesso.');
    const btn = form.querySelector('[type=submit]');
    await withBusy(btn, 'Conectando…', async () => {
      try { const msg = await connectSync(repo, branch, token); toast(msg, 'ok'); }
      catch (e) { console.warn(e); toast(e.message || 'Não foi possível conectar.', 'error'); }
    });
    refresh();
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
    toast(neg.length ? `Venda lançada. Estoque negativo: ${neg.join(', ')}` : `Venda de ${money(sale.total)} lançada`, neg.length ? 'error' : 'ok');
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
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#modal').classList.contains('open')) actions.closeModal(); });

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
    const clean = normalizeData(data);
    const msg = `Importar dados com ${data.products.length} produto(s), ${data.ingredients.length} insumo(s), ${data.sales.length} venda(s) e ${data.events.length} evento(s)?\nOs dados atuais serão SUBSTITUÍDOS.`;
    if (!await confirmDialog(msg, { ok: 'Importar', danger: true })) return;
    keepCopy(db, 'Aparelho antes de importar um arquivo');
    db = clean;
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
// label: rótulo curto (barra inferior do celular) · long: rótulo da barra lateral (computador)
const NAV = [
  { r: 'dashboard', label: 'Início', long: 'Visão geral', icon: 'home' },
  { r: 'vendas', label: 'Vendas', long: 'Vendas', icon: 'cart' },
  { r: 'catalogo', label: 'Catálogo', long: 'Catálogo', icon: 'book' },
  { r: 'insumos', label: 'Insumos', long: 'Matéria-prima', icon: 'box' },
  { r: 'eventos', label: 'Agenda', long: 'Agenda', icon: 'calendar' },
  { r: 'fechamento', label: 'Mês', long: 'Fechamento', icon: 'chart' },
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
function setTitle(t) { document.title = `${t} · Lima Gourmet`; }

function navigate() {
  const [r, param] = location.hash.replace(/^#/, '').split('/');
  const name = ROUTES[r] ? r : 'dashboard';
  const route = ROUTES[name];
  if (syncChoice) syncChoice(null); // escolha de versão fica pendente
  closeModal();
  setTitle(route.title);
  $('#view').innerHTML = route.view(param);
  const active = route.nav || name;
  $$('#bottomnav a, #sidenav a').forEach((a) => {
    const on = a.dataset.r === active;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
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
  $('#bottomnav').innerHTML = NAV.map((n) => `<a href="#${n.r}" data-r="${n.r}">${ICON[n.icon]}<span>${n.label}</span></a>`).join('');
  $('#sidenav').innerHTML = NAV.map((n) => `<a href="#${n.r}" data-r="${n.r}">${ICON[n.icon]}<span>${n.long}</span></a>`).join('')
    + `<a href="#config" data-r="config" class="sidenav-foot">${ICON.gear}<span>Configurações</span></a>`;
  $('#btnConfig').innerHTML = ICON.gear;
  const firstRun = load();
  // Primeiro uso: carrega exemplos para testar (se já houver sincronização, os dados vêm do GitHub)
  if (firstRun && !syncOn()) { loadSeed(); syncState.dirty = false; saveSyncState(); }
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
  initSync();
}
init();
