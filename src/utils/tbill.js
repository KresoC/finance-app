// Cijena kupnje trezorskog zapisa kako je obračunava SKDD: cijena jednog
// zapisa od 1.000 EUR zaokružena na cent, pomnožena s brojem zapisa.
// Npr. 15.000 @ 2,85% / 364 d: 1000/(1+0,0285×364/365) = 972,36 → 14.585,40.
// Bez zaokruživanja po zapisu iznos odstupa nekoliko centi od isplate.
export function tbillPrice(faceValue, rate, days) {
  const unit = Math.round((1000 / (1 + (rate / 100) * (days / 365))) * 100) / 100;
  return Math.round(unit * (faceValue / 1000) * 100) / 100;
}

// Zapisi spremljeni prije ove formule imaju cijenu bez zaokruživanja po
// zapisu (npr. 14.620,898 umjesto 14.620,95). Ispravi samo ako je razlika
// zanemariva, da se ne pregazi ručno upisana drugačija cijena.
export function normalizeInvestments(s) {
  (s.investments || []).forEach(inv => {
    if (!inv.faceValue || !inv.rate || !inv.days) return;
    const p = tbillPrice(inv.faceValue, inv.rate, inv.days);
    if (Math.abs(inv.amount - p) < 0.5) inv.amount = p;
  });
}
