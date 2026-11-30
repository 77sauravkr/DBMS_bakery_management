// Seed catalogue. Once a database is connected, the products table is the source of truth.
const names = [
  ["Whole Grain", 600],
  ["Rye", 800],
  ["Wheat", 300],
  ["Multigrain", 500],
  ["Sourdough", 700],
  ["French", 300],
];

module.exports = names.map(([name, priceCents], i) => ({
  id: i + 1,
  name,
  price_cents: priceCents,
  image: `/img/favorite-bread-${i + 1}.png`,
  available: true,
  stock: 25,
}));
