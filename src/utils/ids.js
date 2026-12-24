// Helpers for lists of database ids.
//
// IDs arrive as STRINGS (pg returns BIGINT as text). SORTING THEM NUMERICALLY MATTERS:
// every code path that locks several seat rows must lock them in the SAME order
// (ascending id). That single rule is what makes deadlocks impossible.

function uniqueIds(ids) {
  return [...new Set(ids.map(String))];
}

function sortIds(ids) {
  return [...ids].sort((a, b) => {
    const left = BigInt(a);
    const right = BigInt(b);
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  });
}

module.exports = { uniqueIds, sortIds };