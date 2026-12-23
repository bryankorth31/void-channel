// The Archive items real viewers failed on, for the nightly link check (scripts/linkcheck.js asks these first; Bryan, 23 Dec 2026).
// rows: the cfa.js errors report ({ file, n }), where file is the item a playback error names. held: the items the catalog uses.
// Returns the held items, most failed first, at most 60 a night (one Archive request each). Show-load errors and items the
// catalog no longer uses are left out. Pure.
function failedItems(rows, held) {
  const n = new Map();
  for (const r of rows || []) { const it = String((r && r.file) || ''); if (it && held.has(it)) n.set(it, (n.get(it) || 0) + (+r.n || 0)); }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 60).map((x) => x[0]);
}
module.exports = { failedItems };
