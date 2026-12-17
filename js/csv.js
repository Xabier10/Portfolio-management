// Import/export CSV sencillo (separador , o ;) para hojas de cálculo.
const HEADERS = ['ticker', 'shares', 'cost', 'date', 'broker', 'notes', 'id'];

export function lotsToCsv(lots) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [HEADERS.join(','), ...lots.map((l) => HEADERS.map((h) => esc(l[h])).join(','))].join('\n');
}

export function csvToLots(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
  const parse = (line) => {
    const out = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === sep) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const head = parse(lines[0]).map((h) => h.trim().toLowerCase());
  const num = (v) => Number(String(v).replace(/\s/g, '').replace(sep === ';' ? ',' : /$^/, '.'));
  return lines.slice(1).map((line) => {
    const cells = parse(line);
    const o = Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').trim()]));
    return { ...o, shares: num(o.shares), cost: num(o.cost), id: o.id || undefined };
  });
}
