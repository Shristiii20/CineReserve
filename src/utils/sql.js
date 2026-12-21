// Small SQL helpers shared by repositories.

// In LIKE/ILIKE patterns, % and _ are wildcards. Escape them so searching for "50%"
// matches the literal text.
function escapeLike(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

module.exports = { escapeLike };