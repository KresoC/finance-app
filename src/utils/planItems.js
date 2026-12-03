// Stavke plana: iznos plana kategorije u mjesecu = zbroj stavki (npr. rate po
// karticama). Plan ostaje običan broj, pa sav ostali izračun radi kao i prije;
// stavke služe za raščlambu i za raspored po datumu dospijeća.
//
// state.planItems[catId][year][month] = [{ id, date: 'YYYY-MM-DD', name, amount }]
// Žive izvan yearsData jer jedna stavka može pasti u iduću godinu.

const uid = () => 'pi-' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const round2 = n => Math.round(n * 100) / 100;

// Ciklus počinje 15.: dospijeće do 14. pripada prethodnom mjesecu.
// 14.01.2027 → prosinac 2026, 15.12.2026 → prosinac 2026, 12.12.2026 → studeni 2026.
export function billingMonthOf(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  if (d < 15) return mo === 1 ? { year: y - 1, month: 11 } : { year: y, month: mo - 2 };
  return { year: y, month: mo - 1 };
}

export function getItems(state, catId, year, m) {
  return state.planItems?.[catId]?.[year]?.[m] || [];
}

export function sumItems(items) {
  return round2(items.reduce((s, i) => s + (i.amount || 0), 0));
}

// Upiše zbroj stavki u plan: aktivna godina u state.plan, ostale u yearsData.
// Godina koja još ne postoji dobije iznos kad se kreira (applyPlanItems).
function writePlanSum(s, catId, year, m) {
  const total = sumItems(getItems(s, catId, year, m));
  if (year === s.year) {
    s.plan = { ...s.plan, [catId]: [...(s.plan?.[catId] || new Array(12).fill(0))] };
    s.plan[catId][m] = total;
  } else if (s.yearsData?.[year]) {
    const yd = { ...s.yearsData[year] };
    yd.plan = { ...(yd.plan || {}), [catId]: [...(yd.plan?.[catId] || new Array(12).fill(0))] };
    yd.plan[catId][m] = total;
    s.yearsData = { ...s.yearsData, [year]: yd };
  }
}

export function setMonthItems(state, catId, year, m, items) {
  const s = { ...state };
  const byCat = { ...(s.planItems || {}) };
  const byYear = { ...(byCat[catId] || {}) };
  const byMonth = { ...(byYear[year] || {}) };
  if (items.length) byMonth[m] = items; else delete byMonth[m];
  byYear[year] = byMonth;
  byCat[catId] = byYear;
  s.planItems = byCat;
  writePlanSum(s, catId, year, m);

  // Kategorija skrivena u tom mjesecu (c.months) ne bi prikazala iznos u Planu
  if (items.length) {
    s.categories = {
      ...s.categories,
      expense: s.categories.expense.map(c => (c.id === catId && c.months && !c.months.includes(m)
        ? { ...c, months: [...c.months, m].sort((a, b) => a - b) } : c)),
      income: s.categories.income.map(c => (c.id === catId && c.months && !c.months.includes(m)
        ? { ...c, months: [...c.months, m].sort((a, b) => a - b) } : c)),
    };
  }
  return s;
}

export function addItemsByDate(state, catId, rows) {
  let s = state;
  rows.forEach(r => {
    const { year, month } = billingMonthOf(r.date);
    const cur = getItems(s, catId, year, month);
    s = setMonthItems(s, catId, year, month, [...cur, { id: uid(), date: r.date, name: r.name, amount: round2(r.amount) }]);
  });
  return s;
}

// Za aktivnu godinu prepiše plan zbrojem stavki (poziva se pri učitavanju i
// promjeni godine). Mutira s.
export function applyPlanItems(s) {
  Object.entries(s.planItems || {}).forEach(([catId, byYear]) => {
    const months = byYear?.[s.year];
    if (!months) return;
    Object.entries(months).forEach(([m, items]) => {
      if (!items?.length) return;
      if (!s.plan[catId]) s.plan[catId] = new Array(12).fill(0);
      s.plan[catId][Number(m)] = sumItems(items);
    });
  });
}

function parseAmount(raw) {
  let t = String(raw).replace(/eur|€|\s/gi, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(t);
  return isFinite(n) ? n : null;
}

function parseDate(raw) {
  const t = String(raw).trim();
  let m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\.?$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return t;
  return null;
}

// Jedna stavka po retku: "datum;opis;iznos" (dopušteno i | ili tab).
export function parseItemLines(text) {
  const rows = [], errors = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const parts = line.split(/[;|\t]/).map(p => p.trim());
    if (parts.length < 3) { errors.push(`Red ${i + 1}: treba datum;opis;iznos`); return; }
    const date = parseDate(parts[0]);
    const amount = parseAmount(parts[parts.length - 1]);
    const name = parts.slice(1, -1).join(' ').trim();
    if (!date) { errors.push(`Red ${i + 1}: neispravan datum "${parts[0]}"`); return; }
    if (amount === null) { errors.push(`Red ${i + 1}: neispravan iznos "${parts[parts.length - 1]}"`); return; }
    rows.push({ date, name: name || 'Stavka', amount });
  });
  return { rows, errors };
}
