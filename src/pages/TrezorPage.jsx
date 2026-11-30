import { useState } from 'react';
import { useApp } from '../store/AppContext.jsx';
import { fmtEUR, invPrincipalAtCost } from '../utils/finance.js';
import { tbillPrice } from '../utils/tbill.js';

// ─── Pomoćne funkcije ───────────────────────────────────────────────────────

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + parseInt(days));
  return d.toISOString().slice(0, 10);
}

function daysBetween(from, to) {
  return Math.round((new Date(to) - new Date(from)) / 86400000);
}

function fmtDate(dateStr) {
  if (!dateStr) return '–';
  const [y, m, d] = dateStr.split('-');
  return d + '.' + m + '.' + y + '.';
}

function fmtPct(v) {
  return Number(v).toLocaleString('hr-HR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
}

function fmtEUR2(v) {
  // Prikazuje 2 decimale za cijenu kupnje
  return new Intl.NumberFormat('hr-HR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v) + ' EUR';
}

const calcPurchasePrice = tbillPrice;

// Prinos = nominalna - cijena kupnje
// Backward compat: stari zapisi (bez faceValue) koristili su amount × rate × days/365
function calcInterest(inv) {
  if (inv.faceValue) return inv.faceValue - inv.amount;           // novi format
  return inv.amount * (inv.rate / 100) * (inv.days / 365);       // stari format
}

function calcMaturityValue(inv) {
  return inv.faceValue ?? (inv.amount + calcInterest(inv));
}

function calcAccrued(inv) {
  const t = todayStr();
  const elapsed = Math.max(0, Math.min(daysBetween(inv.date, t), inv.days));
  if (inv.faceValue) {
    // Prinos se linerarno obračunava od kupnje do dospijeća
    return (inv.faceValue - inv.amount) * (elapsed / inv.days);
  }
  return inv.amount * (inv.rate / 100) * (elapsed / 365);
}

// ─── Prihod od T-zapisa ─────────────────────────────────────────────────────

const TREZOR_CAT_ID   = 'inc-trezor';
const TREZOR_CAT_NAME = 'Prihod TZ';
const MONTHS_SHORT    = ['Sij','Velj','Ožu','Tra','Svi','Lip','Srp','Kol','Ruj','Lis','Stu','Pro'];

function ensureTrezorCat(state) {
  if (state.categories.income.some(c => c.id === TREZOR_CAT_ID)) return state;
  const cat = { id: TREZOR_CAT_ID, name: TREZOR_CAT_NAME, months: [0,1,2,3,4,5,6,7,8,9,10,11] };
  return {
    ...state,
    categories: { ...state.categories, income: [...state.categories.income, cat] },
    plan:   { ...state.plan,   [TREZOR_CAT_ID]: new Array(12).fill(0) },
    actual: { ...state.actual, [TREZOR_CAT_ID]: new Array(12).fill(0) },
  };
}

function recordInterest(state, amount, month) {
  let ns = ensureTrezorCat(state);
  const arr = [...(ns.actual[TREZOR_CAT_ID] || new Array(12).fill(0))];
  arr[month] = Math.round(((arr[month] || 0) + amount) * 100) / 100;
  return { ...ns, actual: { ...ns.actual, [TREZOR_CAT_ID]: arr } };
}

// ─── AddModal ───────────────────────────────────────────────────────────────

function AddModal({ prefill, onClose }) {
  const { state, updateState } = useApp();
  const isReinvest = !!prefill?.reinvestedFromId;

  // Unosi se nominalna vrijednost (ono što dobiješ na dospijeće)
  const [faceValue, setFaceValue] = useState(prefill?.faceValue ? String(prefill.faceValue) : '');
  const [rate,      setRate]      = useState(prefill?.rate ? String(prefill.rate) : '');
  const [date,      setDate]      = useState(prefill?.date || todayStr());
  const [days,      setDays]      = useState(String(prefill?.days || 364));
  const [notes,     setNotes]     = useState('');

  const faceNum     = parseFloat(faceValue) || 0;
  const rateNum     = parseFloat(rate) || 0;
  const daysNum     = parseInt(days) || 364;
  const billCount   = faceNum >= 1000 ? Math.floor(faceNum / 1000) : 0;
  const maturityDate = date ? addDays(date, daysNum) : '';

  // Izračun cijene kupnje
  const purchasePrice = (faceNum && rateNum && daysNum)
    ? calcPurchasePrice(faceNum, rateNum, daysNum)
    : null;
  const interest = purchasePrice !== null ? faceNum - purchasePrice : null;

  // Za reinvest: koliko je na raspolaganju iz dospijeća
  const availableFromMaturity = prefill?.availableAmount || 0;
  // Ostatak koji SKDD isplati na račun (dospjela nominala − cijena novog)
  const leftover = purchasePrice !== null ? Math.round((availableFromMaturity - purchasePrice) * 100) / 100 : 0;
  const recordedAmount = prefill?.recordLeftover ? leftover : (prefill?.interestToRecord || 0);
  const recordMonthLabel = prefill ? MONTHS_SHORT[prefill.interestMonth] : '';

  function save() {
    if (!faceNum || !rateNum || !date || !daysNum) return;
    const pp = calcPurchasePrice(faceNum, rateNum, daysNum);
    const newInv = {
      id: uid(),
      date,
      amount: pp,           // cijena kupnje (stvarno uplaćeni iznos)
      faceValue: faceNum,   // nominalna vrijednost (što dobiješ na dospijeće)
      rate: rateNum,
      days: daysNum,
      maturityDate: addDays(date, daysNum),
      status: 'active',
      reinvestedFromId: prefill?.reinvestedFromId || null,
      notes,
    };
    let newState = { ...state, investments: [...(state.investments || [])] };
    if (prefill?.reinvestedFromId) {
      newState.investments = newState.investments.map(inv =>
        inv.id === prefill.reinvestedFromId ? { ...inv, status: 'reinvested' } : inv
      );
      const toRecord = prefill.recordLeftover ? leftover : prefill.interestToRecord;
      if (toRecord > 0)
        newState = recordInterest(newState, toRecord, prefill.interestMonth);
    }
    newState.investments.push(newInv);
    updateState(newState);
    onClose();
  }

  return (
    <div className="fill-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="fill-modal">
        <div className="fill-modal-header">
          <span>{isReinvest ? '↩ Reinvestiraj' : '+ Novo ulaganje'}</span>
          <button className="fill-modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="fill-modal-body">

          {/* Reinvest: podsjetnik koliko dolazi s dospijeća */}
          {isReinvest && availableFromMaturity > 0 && (
            <div className="inv-reinvest-banner">
              <div className="inv-reinvest-meta">Na raspolaganju iz prethodnog dospijeća</div>
              <div className="inv-reinvest-val">{fmtEUR(availableFromMaturity)}</div>
              <div className="inv-reinvest-hint">
                Unesi nominalnu vrijednost novog ulaganja u polje ispod. Možeš zadržati isti iznos ili ga povećati.
              </div>
            </div>
          )}

          {/* Nominalna vrijednost */}
          <label className="inv-field-label">
            Nominalna vrijednost (EUR)
            <span className="inv-field-hint"> — što ćeš dobiti na dospijeće</span>
          </label>
          <input
            type="number"
            className="inv-input"
            placeholder="npr. 23.000"
            value={faceValue}
            onChange={e => setFaceValue(e.target.value)}
            min="1000"
            step="1000"
          />
          {billCount > 0 && (
            <div className="inv-bill-count">
              {billCount} {billCount === 1 ? 'zapis' : billCount < 5 ? 'zapisa' : 'zapisa'} × 1.000 EUR
            </div>
          )}

          <label className="inv-field-label">Godišnji prinos (%)</label>
          <input
            type="number"
            className="inv-input"
            placeholder="3.50"
            value={rate}
            onChange={e => setRate(e.target.value)}
            min="0" max="100" step="0.01"
          />

          <label className="inv-field-label">Datum ulaganja</label>
          <input
            type="date"
            className="inv-input"
            value={date}
            onChange={e => setDate(e.target.value)}
          />

          <label className="inv-field-label">Trajanje</label>
          <div className="inv-days-row">
            {[91, 364].map(d => (
              <button
                key={d}
                type="button"
                className={'inv-days-preset' + (daysNum === d ? ' active' : '')}
                onClick={() => setDays(String(d))}
              >{d}d</button>
            ))}
            <input
              type="number"
              className="inv-input"
              style={{ flex: 1, minWidth: '60px' }}
              value={days}
              onChange={e => setDays(e.target.value)}
              min="1" max="3650"
            />
          </div>
          {maturityDate && (
            <div className="inv-maturity-hint">Dospijeće: <b>{fmtDate(maturityDate)}</b></div>
          )}

          <label className="inv-field-label">Napomena (opcija)</label>
          <input
            type="text"
            className="inv-input"
            placeholder="npr. MF aukcija 03/2025"
            value={notes}
            onChange={e => setNotes(e.target.value)}
          />

          {/* Live preview */}
          {purchasePrice !== null && (
            <div className="inv-preview-box">
              <div className="inv-preview-row">
                <span>Plaćaš (cijena kupnje)</span>
                <span className="inv-preview-pay">{fmtEUR2(purchasePrice)}</span>
              </div>
              <div className="inv-preview-row">
                <span>Prinos (zarada)</span>
                <span className="pos">{fmtEUR2(interest)}</span>
              </div>
              <div className="inv-preview-row inv-preview-neto">
                <span><b>Primiš na dospijeće</b></span>
                <b>{fmtEUR(faceNum)}</b>
              </div>
              {isReinvest && availableFromMaturity > 0 && (
                <div className={'inv-preview-row inv-preview-diff ' + (purchasePrice <= availableFromMaturity ? 'pos' : 'neg')}>
                  <span>{purchasePrice <= availableFromMaturity ? 'Isplata na račun' : 'Trebaš dodati'}</span>
                  <span>{fmtEUR2(Math.abs(availableFromMaturity - purchasePrice))}</span>
                </div>
              )}
              {isReinvest && recordedAmount > 0 && (
                <div className="inv-preview-row">
                  <span className="muted">Upisuje se kao prihod ({TREZOR_CAT_NAME}, {recordMonthLabel})</span>
                  <span className="muted">{fmtEUR2(recordedAmount)}</span>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="fill-modal-footer">
          <button className="btn ghost" onClick={onClose}>Odustani</button>
          <button className="btn" onClick={save} disabled={!faceNum || !rateNum || !date}>
            {isReinvest ? 'Reinvestiraj' : 'Dodaj ulaganje'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── InvCard ─────────────────────────────────────────────────────────────────

function InvCard({ inv, onReinvest, onMarkMatured, onDelete }) {
  const [open, setOpen] = useState(false);
  const t = todayStr();

  const daysRem      = daysBetween(t, inv.maturityDate);
  const isExpired    = daysRem <= 0 && inv.status === 'active';
  const interest     = calcInterest(inv);
  const maturityVal  = calcMaturityValue(inv);
  const accrued      = calcAccrued(inv);
  const hasFaceValue = !!inv.faceValue; // novi format

  const statusLabel = inv.status === 'reinvested' ? '↩ Reinvestirano'
                    : inv.status === 'matured'     ? '✅ Naplaćeno'
                    : isExpired                     ? '⏰ Dospjelo'
                    :                                '🟢 Aktivno';

  const cardCls = 'inv-card'
    + (isExpired                         ? ' inv-expired' : '')
    + (inv.status === 'reinvested' || inv.status === 'matured' ? ' inv-done' : '');

  return (
    <div className={cardCls}>
      <div className="inv-card-summary" onClick={() => setOpen(o => !o)}>
        <div className="inv-card-left">
          {hasFaceValue ? (
            // Novi format: prikaži nominalnu vrijednost kao glavni iznos
            <>
              <div className="inv-card-amount">{fmtEUR(inv.faceValue)}</div>
              <div className="inv-card-meta">
                nominalna · {fmtPct(inv.rate)} · {inv.days} dana · {fmtDate(inv.date)}
                {inv.notes && <span className="inv-card-note"> · {inv.notes}</span>}
              </div>
            </>
          ) : (
            // Stari format
            <>
              <div className="inv-card-amount">{fmtEUR(inv.amount)}</div>
              <div className="inv-card-meta">
                {fmtPct(inv.rate)} · {inv.days} dana · {fmtDate(inv.date)}
                {inv.notes && <span className="inv-card-note"> · {inv.notes}</span>}
              </div>
            </>
          )}
        </div>
        <div className="inv-card-right">
          <div className={'inv-status-badge inv-status-' + (isExpired ? 'expired' : inv.status)}>
            {statusLabel}
          </div>
          <div className="inv-card-due">
            {inv.status === 'active'
              ? (isExpired ? 'Čeka naplatu' : `Dospijeće za ${daysRem} d`)
              : fmtDate(inv.maturityDate)}
          </div>
        </div>
        <span className="inv-card-chevron">{open ? '▲' : '▼'}</span>
      </div>

      {open && (
        <div className="inv-card-detail">
          <table className="inv-detail-table">
            <tbody>
              <tr>
                <td>Datum ulaganja</td>
                <td><b>{fmtDate(inv.date)}</b></td>
              </tr>
              <tr>
                <td>Datum dospijeća</td>
                <td><b>{fmtDate(inv.maturityDate)}</b></td>
              </tr>
              {hasFaceValue && (
                <tr>
                  <td>Nominalna vrijednost</td>
                  <td><b>{fmtEUR(inv.faceValue)}</b></td>
                </tr>
              )}
              {hasFaceValue && (
                <tr>
                  <td>Cijena kupnje (plaćeno)</td>
                  <td>{fmtEUR2(inv.amount)}</td>
                </tr>
              )}
              <tr>
                <td>Prinos</td>
                <td className="pos"><b>{fmtEUR2(interest)}</b></td>
              </tr>
              <tr className="inv-detail-total">
                <td><b>Primiš na dospijeće</b></td>
                <td><b>{fmtEUR(maturityVal)}</b></td>
              </tr>
              {inv.status === 'active' && !isExpired && (
                <tr>
                  <td>Obračunato danas</td>
                  <td className="pos">{fmtEUR2(accrued)}</td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="inv-card-actions">
            {inv.status === 'active' && isExpired && (
              <>
                <button className="btn small" onClick={() => onReinvest(inv)}>↩ Reinvestiraj</button>
                <button className="btn secondary small" onClick={() => onMarkMatured(inv)}>✅ Označi naplaćeno</button>
              </>
            )}
            {inv.status === 'matured' && (
              <button className="btn small" onClick={() => onReinvest(inv)}>↩ Reinvestiraj</button>
            )}
            <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => onDelete(inv.id)}>Obriši</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Kalkulator ─────────────────────────────────────────────────────────────

function KalkulatorSection() {
  const [principal, setPrincipal] = useState('');
  const [rate,      setRate]      = useState('');
  const [years,     setYears]     = useState('10');
  const [annualAdd, setAnnualAdd] = useState('');
  const [result,    setResult]    = useState(null);

  function calculate() {
    const P = parseFloat(principal) || 0;
    const r = (parseFloat(rate) || 0) / 100;
    const n = parseInt(years) || 0;
    const A = parseFloat(annualAdd) || 0;
    if (!P || !r || !n) return;

    let balance = P;
    let totalInvested = P;
    let totalEarned   = 0;
    const rows = [];

    for (let y = 1; y <= n; y++) {
      const earned = balance * r;
      balance += earned + A;
      totalInvested += A;
      totalEarned   += earned;
      rows.push({ year: y, yearEarned: earned, totalInvested, totalEarned, balance });
    }
    setResult({ rows, totalInvested, totalEarned, finalBalance: balance });
  }

  const maxBalance = result ? Math.max(...result.rows.map(r => r.balance)) : 1;
  const CHART_H = 130;

  return (
    <div className="card">
      <div className="card-title"><h2>📐 Kalkulator budućih zarada</h2></div>

      <div className="inv-calc-grid">
        <div>
          <label className="inv-field-label">Početni iznos (EUR)</label>
          <input type="number" className="inv-input" value={principal}
            onChange={e => setPrincipal(e.target.value)} placeholder="10.000" min="0" />
        </div>
        <div>
          <label className="inv-field-label">Godišnji prinos (%)</label>
          <input type="number" className="inv-input" value={rate}
            onChange={e => setRate(e.target.value)} placeholder="3.50" step="0.1" min="0" max="50" />
        </div>
        <div>
          <label className="inv-field-label">Broj godina</label>
          <input type="number" className="inv-input" value={years}
            onChange={e => setYears(e.target.value)} placeholder="10" min="1" max="50" />
        </div>
        <div>
          <label className="inv-field-label">Godišnji dodatak (EUR)</label>
          <input type="number" className="inv-input" value={annualAdd}
            onChange={e => setAnnualAdd(e.target.value)} placeholder="0" min="0" />
        </div>
      </div>

      <button className="btn" style={{ width: '100%', marginTop: '12px' }} onClick={calculate}>
        Izračunaj
      </button>

      {result && (
        <>
          <div className="inv-summary-cards" style={{ marginTop: '20px' }}>
            <div className="card inv-stat-card">
              <div className="inv-stat-label">Ukupno uloženo</div>
              <div className="inv-stat-value">{fmtEUR(result.totalInvested)}</div>
            </div>
            <div className="card inv-stat-card">
              <div className="inv-stat-label">Ukupna zarada</div>
              <div className="inv-stat-value pos">{fmtEUR(result.totalEarned)}</div>
            </div>
            <div className="card inv-stat-card">
              <div className="inv-stat-label">Vrijednost na kraju</div>
              <div className="inv-stat-value pos">{fmtEUR(result.finalBalance)}</div>
            </div>
          </div>

          <div className="inv-chart-scroll">
            <div className="inv-chart">
              {result.rows.map(row => {
                const invH = Math.round((row.totalInvested / maxBalance) * CHART_H);
                const earH = Math.round((row.totalEarned   / maxBalance) * CHART_H);
                return (
                  <div key={row.year} className="inv-bar-wrap"
                    title={`Godina ${row.year}\nUloženo: ${fmtEUR(row.totalInvested)}\nZarada: ${fmtEUR(row.totalEarned)}\nUkupno: ${fmtEUR(row.balance)}`}
                  >
                    <div className="inv-bar-col" style={{ height: CHART_H + 'px' }}>
                      <div className="inv-bar inv-bar-earned"   style={{ height: earH + 'px' }} />
                      <div className="inv-bar inv-bar-invested" style={{ height: invH + 'px' }} />
                    </div>
                    <div className="inv-bar-label">{row.year}</div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="inv-chart-legend">
            <span className="inv-legend-dot dot-invested" /> Uloženo
            <span className="inv-legend-dot dot-earned"   /> Zarada
          </div>

          <div className="table-wrap" style={{ marginTop: '16px' }}>
            <table id="kalkulatorTable">
              <thead>
                <tr>
                  <th>Godina</th>
                  <th className="num">Godišnja zarada</th>
                  <th className="num">Ukupno uloženo</th>
                  <th className="num">Ukupna zarada</th>
                  <th className="num">Vrijednost portfelja</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map(row => (
                  <tr key={row.year}>
                    <td>{row.year}. god.</td>
                    <td className="num pos">{fmtEUR(row.yearEarned)}</td>
                    <td className="num">{fmtEUR(row.totalInvested)}</td>
                    <td className="num pos">{fmtEUR(row.totalEarned)}</td>
                    <td className="num pos"><b>{fmtEUR(row.balance)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Zarada po ulaganju ─────────────────────────────────────────────────────
// Ostvareno = zapis je dospio (naplaćen, reinvestiran ili čeka naplatu).
// Očekivano = zapis još traje; prinos će se ostvariti na dospijeće.

function EarningsSection({ items }) {
  const byId = Object.fromEntries(items.map(i => [i.id, i]));
  const rows = [...items]
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .map(i => ({ ...i, realized: i.status !== 'active' || i.isExpired }));

  const realized = rows.filter(r => r.realized).reduce((s, r) => s + r.interest, 0);
  const expected = rows.filter(r => !r.realized).reduce((s, r) => s + r.interest, 0);

  if (rows.length === 0) {
    return <div className="card"><div className="hero-empty">Nema ulaganja.</div></div>;
  }

  return (
    <div className="card">
      <div className="card-title"><h2>💰 Zarada po ulaganju</h2></div>

      <div className="inv-summary-cards">
        <div className="card inv-stat-card">
          <div className="inv-stat-label">Ostvareno</div>
          <div className="inv-stat-value pos">{fmtEUR2(realized)}</div>
        </div>
        <div className="card inv-stat-card">
          <div className="inv-stat-label">Očekuje se</div>
          <div className="inv-stat-value">{fmtEUR2(expected)}</div>
        </div>
        <div className="card inv-stat-card">
          <div className="inv-stat-label">Ukupno</div>
          <div className="inv-stat-value pos">{fmtEUR2(realized + expected)}</div>
        </div>
      </div>

      <ul className="earn-list">
        {rows.map(r => {
          const from = r.reinvestedFromId && byId[r.reinvestedFromId];
          return (
            <li key={r.id} className={r.realized ? 'earn-done' : ''}>
              <div className="earn-main">
                <div className="earn-title">
                  {fmtEUR(r.matVal)} · {fmtPct(r.rate)}
                </div>
                <div className="earn-meta">
                  {fmtDate(r.date)} → {fmtDate(r.maturityDate)}
                  {from && <> · ↩ iz zapisa od {fmtDate(from.date)}</>}
                </div>
                <div className="earn-meta">plaćeno {fmtEUR2(r.amount)}</div>
              </div>
              <div className="earn-right">
                <div className="earn-amt pos">+{fmtEUR2(r.interest)}</div>
                <div className={'earn-status' + (r.realized ? ' done' : '')}>
                  {r.realized ? 'Ostvareno' : 'Očekuje se ' + fmtDate(r.maturityDate)}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="lt-row-sub" style={{ marginTop: 10 }}>
        Prinos trezorskog zapisa je razlika između nominale (što dobiješ na dospijeće) i cijene kupnje.
        Kod reinvestiranja ti se isplati ostatak dospjele nominale koji nije potreban za novi zapis —
        to nije unaprijed isplaćen prinos novog zapisa.
      </div>
    </div>
  );
}

// ─── Glavna stranica ─────────────────────────────────────────────────────────

export default function TrezorPage() {
  const { state, updateState } = useApp();
  const investments = state.investments || [];
  const [showAdd,        setShowAdd]        = useState(false);
  const [reinvestPrefil, setReinvestPrefil] = useState(null);
  const [tab,            setTab]            = useState('portfelj');

  const t = todayStr();

  const enriched = investments.map(inv => {
    const daysRem   = daysBetween(t, inv.maturityDate);
    const isExpired = daysRem <= 0 && inv.status === 'active';
    const interest  = calcInterest(inv);
    const matVal    = calcMaturityValue(inv);
    return { ...inv, daysRem, isExpired, interest, matVal };
  });

  const active          = enriched.filter(i => i.status === 'active');
  const doneItems       = enriched.filter(i => i.status === 'matured' || i.status === 'reinvested');

  // "Aktivno uloženo" = cijena kupnje (što je stvarno plaćeno)
  const totalPaid       = active.reduce((s, i) => s + i.amount, 0);
  // Nominalna vrijednost aktivnog portfelja
  const totalFaceValue  = active.reduce((s, i) => s + i.matVal, 0);
  // Zarada: ostvarena na završenim + obračunata danas na aktivnim
  const totalEarnedDone = doneItems.reduce((s, i) => s + i.interest, 0);
  const totalAccrued    = active.reduce((s, i) => s + calcAccrued(i), 0);
  const totalEarned     = totalEarnedDone + totalAccrued;

  const nextMaturity = active
    .filter(i => i.daysRem > 0)
    .sort((a, b) => a.daysRem - b.daysRem)[0];

  const expiredCount = active.filter(i => i.isExpired).length;

  function handleReinvest(inv) {
    const matVal = calcMaturityValue(inv);
    const month  = parseInt(inv.maturityDate.split('-')[1]) - 1;
    const atCost = invPrincipalAtCost(state, inv);
    setReinvestPrefil({
      faceValue: String(Math.round(matVal)),
      availableAmount: matVal,
      // Lanac nakon početka praćenja: prinos starog zapisa; inače ostatak isplaćen na račun
      interestToRecord: atCost ? calcInterest(inv) : 0,
      recordLeftover: !atCost,
      interestMonth: month,
      rate: inv.rate,
      days: inv.days,
      date: t,
      reinvestedFromId: inv.id,
    });
  }

  function handleMarkMatured(inv) {
    const interest = calcInterest(inv);
    const month    = parseInt(inv.maturityDate.split('-')[1]) - 1;
    const record   = invPrincipalAtCost(state, inv);
    const msg = record
      ? `Zarada ${fmtEUR(Math.round(interest))} bit će evidentirana kao prihod (${MONTHS_SHORT[month]}) u kategoriji "${TREZOR_CAT_NAME}".`
      : `Zapis je kupljen prije početka praćenja, pa je njegova nominala (s prinosom) već u početnom stanju — prinos se ne upisuje ponovo kao prihod.`;
    if (!confirm('Označiti kao naplaćeno?\n\n' + msg)) return;
    let ns = { ...state, investments: state.investments.map(i => i.id === inv.id ? { ...i, status: 'matured' } : i) };
    if (record) ns = recordInterest(ns, interest, month);
    updateState(ns);
  }

  function handleDelete(id) {
    if (!confirm('Obrisati ovo ulaganje?')) return;
    updateState({ ...state, investments: state.investments.filter(i => i.id !== id) });
  }

  return (
    <section>

      <div className="card">
        <div className="card-title">
          <h2>📈 Trezorski zapisi</h2>
          <button className="btn small" onClick={() => setShowAdd(true)}>+ Novo ulaganje</button>
        </div>

        {expiredCount > 0 && (
          <div className="inv-alert">
            ⏰ {expiredCount === 1 ? '1 ulaganje je dospjelo' : expiredCount + ' ulaganja su dospjela'} — otvori portfelj i odaberi akciju.
          </div>
        )}

        <div className="inv-summary-cards">
          <div className="card inv-stat-card">
            <div className="inv-stat-label">Plaćeno (cijena kupnje)</div>
            <div className="inv-stat-value">{fmtEUR(totalPaid)}</div>
          </div>
          <div className="card inv-stat-card">
            <div className="inv-stat-label">Nominalna vrijednost</div>
            <div className="inv-stat-value">{fmtEUR(totalFaceValue)}</div>
          </div>
          <div className="card inv-stat-card">
            <div className="inv-stat-label">Sljedeće dospijeće</div>
            <div className="inv-stat-value inv-next-mat">
              {nextMaturity
                ? <><b>{fmtDate(nextMaturity.maturityDate)}</b><span className="muted"> za {nextMaturity.daysRem} d</span></>
                : <span className="muted">–</span>}
            </div>
          </div>
        </div>

        {/* Ukupna zarada — ispod kartica */}
        {totalEarned > 0 && (
          <div className="inv-earned-row">
            <span className="inv-earned-label">Ukupna zarada (ostvarena + obračunata)</span>
            <span className="inv-earned-value pos">{fmtEUR(totalEarned)}</span>
          </div>
        )}
      </div>

      <div className={'type-toggle income'} style={{ margin: '0 0 12px' }}>
        <button className={tab === 'portfelj'   ? 'active' : ''} onClick={() => setTab('portfelj')}>Portfelj</button>
        <button className={tab === 'zarada'     ? 'active' : ''} onClick={() => setTab('zarada')}>Zarada</button>
        <button className={tab === 'kalkulator' ? 'active' : ''} onClick={() => setTab('kalkulator')}>Kalkulator</button>
      </div>

      {tab === 'portfelj' && (
        <div className="card">
          <div className="card-title"><h2>Ulaganja</h2></div>
          {enriched.length === 0 ? (
            <div className="hero-empty" style={{ padding: '24px 0' }}>
              Nema ulaganja. Klikni <b>+ Novo ulaganje</b> za početak.
            </div>
          ) : (
            <div className="inv-list">
              {[...enriched]
                .sort((a, b) => new Date(b.date) - new Date(a.date))
                .map(inv => (
                  <InvCard
                    key={inv.id}
                    inv={inv}
                    onReinvest={handleReinvest}
                    onMarkMatured={handleMarkMatured}
                    onDelete={handleDelete}
                  />
                ))
              }
            </div>
          )}
        </div>
      )}

      {tab === 'zarada'     && <EarningsSection items={enriched} />}
      {tab === 'kalkulator' && <KalkulatorSection />}

      {showAdd        && <AddModal onClose={() => setShowAdd(false)} />}
      {reinvestPrefil && <AddModal prefill={reinvestPrefil} onClose={() => setReinvestPrefil(null)} />}
    </section>
  );
}
