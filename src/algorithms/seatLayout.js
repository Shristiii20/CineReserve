// Turns a few numbers into a full list of seats.
//
// This is a PURE function: no database, no Express, same input gives the same output.
// That makes it trivial to unit-test (we'll do that in the testing step), and the
// browser preview in owner.js mirrors the same logic.
//
// Row 0 ("A") is the row closest to the screen.
//
// Example: rows 2, seatsPerRow 6, aisleAfter 3 produces, for each row,
//   seat numbers  1  2  3  .  4  5  6
//   grid columns  1  2  3  .  5  6  7      (grid column 4 is the aisle: nobody sits there)
// "Adjacent" seats are the ones with consecutive grid columns, so seat 3 and seat 4 are
// NOT adjacent. The seat-recommendation algorithm later relies on this.

function buildSeatLayout({ rows, seatsPerRow, aisleAfter, categoryBlocks, accessible = [] }) {
  // Which category does each row belong to? Blocks run from the front of the room back.
  const rowCategories = [];
  categoryBlocks.forEach((block) => {
    for (let i = 0; i < block.rows; i += 1) {
      rowCategories.push(block.category);
    }
  });

  const accessibleRefs = new Set(accessible.map((ref) => ref.toUpperCase()));
  const seats = [];

  for (let r = 0; r < rows; r += 1) {
    const rowLabel = String.fromCharCode(65 + r); // 0 -> 'A', 1 -> 'B' ...

    for (let n = 1; n <= seatsPerRow; n += 1) {
      seats.push({
        rowLabel,
        seatNumber: n,
        gridColumn: aisleAfter > 0 && n > aisleAfter ? n + 1 : n, // skip one column for the aisle
        categoryName: rowCategories[r],
        isAccessible: accessibleRefs.has(`${rowLabel}${n}`),
      });
    }
  }

  // Accessible seats the owner typed that don't exist in this layout (e.g. "Z9").
  const existing = new Set(seats.map((seat) => `${seat.rowLabel}${seat.seatNumber}`));
  const unknownAccessible = [...accessibleRefs].filter((ref) => !existing.has(ref));

  return { seats, unknownAccessible };
}

module.exports = { buildSeatLayout };