import { useState, useEffect, useRef } from 'react';
import { useApp } from '../store/AppContext.jsx';
import { MONTHS_LONG } from '../store/state.js';
import {
  billingMonthOf, getItems, sumItems, setMonthItems, addItemsByDate, parseItemLines,
} from '../utils/planItems.js';

const fmt2 = v => new Intl.NumberFormat('hr-HR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v) + ' EUR';
const fmtDate = d => { const [y, m, dd] = d.split('-'); return `${dd}.${m}.${y}.`; };
const monthLabel = (year, m) => `${MONTHS_LONG[m]} ${year}`;

// Sve stavke kategorije kroz sve godine, grupirane po mjesecu ciklusa.
export default function PlanItemsModal({ cat, focus, onClose }) {
  const { state, updateState } = useApp();
  const focusRef = useRef(null);

  const [date, setDate]     = useState('');
  const [name, setName]     = useState('');
  const [amount, setAmount] = useState('');
  const [paste, setPaste]   = useState('');
  const [parsed, setParsed] = useState(null);

  const byYear = state.planItems?.[cat.id] || {};
  const groups = [];
  Object.keys(byYear).map(Number).sort((a, b) => a - b).forEach(year => {
    Object.keys(byYear[year]).map(Number).sort((a, b) => a - b).forEach(m => {
      const items = [...getItems(state, cat.id, year, m)].sort((a, b) => a.date.localeCompare(b.date));
      if (items.length) groups.push({ year, m, items, total: sumItems(items) });
    });
  });

  useEffect(() => { focusRef.current?.scrollIntoView({ block: 'center' }); }, []);

  const yearMissing = y => y !== state.year && !state.yearsData?.[y];

  function removeItem(year, m, id) {
    const items = getItems(state, cat.id, year, m).filter(i => i.id !== id);
    updateState(prev => setMonthItems(prev, cat.id, year, m, items));
  }

  const amountNum = parseFloat(String(amount).replace(',', '.'));
  const target = date ? billingMonthOf(date) : null;
  const canAdd = date && isFinite(amountNum);

  function addOne() {
    if (!canAdd) return;
    updateState(prev => addItemsByDate(prev, cat.id, [{ date, name: name.trim() || 'Stavka', amount: amountNum }]));
    setName(''); setAmount('');
  }

  function preview() { setParsed(parseItemLines(paste)); }

  function addParsed() {
    if (!parsed?.rows.length) return;
    updateState(prev => addItemsByDate(prev, cat.id, parsed.rows));
    setPaste(''); setParsed(null);
  }

  return (
    <div className="fill-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="fill-modal pi-modal">
        <div className="fill-modal-header">
          <span>📋 {cat.name}</span>
          <button className="fill-modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="fill-modal-body">
          <div className="pi-hint">
            Iznos u planu za mjesec je zbroj stavki. Dospijeće do 14. u mjesecu ide u prethodni mjesec
            (ciklus počinje 15.).
          </div>

          {groups.length === 0 && <div className="hero-empty">Nema stavki.</div>}

          {groups.map(g => {
            const isFocus = focus && focus.year === g.year && focus.month === g.m;
            return (
              <div key={g.year + '-' + g.m} className={'pi-group' + (isFocus ? ' focus' : '')} ref={isFocus ? focusRef : null}>
                <div className="pi-group-head">
                  <span>{monthLabel(g.year, g.m)}</span>
                  <b>{fmt2(g.total)}</b>
                </div>
                {yearMissing(g.year) && (
                  <div className="pi-warn">Plan za {g.year}. još ne postoji — iznos će se upisati kad kreiraš tu godinu.</div>
                )}
                <ul className="pi-list">
                  {g.items.map(i => (
                    <li key={i.id}>
                      <span className="pi-date">{fmtDate(i.date)}</span>
                      <span className="pi-name">{i.name}</span>
                      <span className="pi-amt">{fmt2(i.amount)}</span>
                      <button className="pi-del" title="Obriši" onClick={() => removeItem(g.year, g.m, i.id)}>✕</button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}

          <div className="pi-section-title">Dodaj stavku</div>
          <div className="pi-add-row">
            <input type="date" className="inv-input" value={date} onChange={e => setDate(e.target.value)} />
            <input type="number" className="inv-input" placeholder="iznos" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} />
          </div>
          <input type="text" className="inv-input" placeholder="opis (npr. Mastercard rata 3/12)" value={name} onChange={e => setName(e.target.value)} />
          <div className="pi-add-foot">
            <span className="muted">{target ? 'ide u: ' + monthLabel(target.year, target.month) : 'unesi datum dospijeća'}</span>
            <button className="btn small" disabled={!canAdd} onClick={addOne}>Dodaj</button>
          </div>

          <div className="pi-section-title">Zalijepi više stavki</div>
          <textarea
            className="inv-input pi-paste"
            rows={5}
            placeholder={'jedna po retku: datum;opis;iznos\n23.12.2026;Rata 1/12;29,33'}
            value={paste}
            onChange={e => { setPaste(e.target.value); setParsed(null); }}
          />
          {!parsed && <button className="btn secondary small" disabled={!paste.trim()} onClick={preview}>Pregledaj</button>}
          {parsed && (
            <div className="pi-preview">
              {parsed.errors.map((er, i) => <div key={i} className="pi-warn">{er}</div>)}
              <ul className="pi-list">
                {parsed.rows.map((r, i) => {
                  const t = billingMonthOf(r.date);
                  return (
                    <li key={i}>
                      <span className="pi-date">{fmtDate(r.date)}</span>
                      <span className="pi-name">{r.name}<span className="pi-to">→ {monthLabel(t.year, t.month)}</span></span>
                      <span className="pi-amt">{fmt2(r.amount)}</span>
                    </li>
                  );
                })}
              </ul>
              <div className="pi-add-foot">
                <span className="muted">{parsed.rows.length} stavki · {fmt2(sumItems(parsed.rows))}</span>
                <button className="btn small" disabled={!parsed.rows.length} onClick={addParsed}>Dodaj {parsed.rows.length}</button>
              </div>
            </div>
          )}
        </div>
        <div className="fill-modal-footer">
          <button className="btn" onClick={onClose}>Zatvori</button>
        </div>
      </div>
    </div>
  );
}
