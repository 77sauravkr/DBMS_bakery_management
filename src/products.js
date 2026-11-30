// Seed catalogue. Once a database is connected, the products table is the source of truth.
const names = [
  ["Whole Grain", 6000],
  ["Rye", 8000],
  ["Wheat", 3000],
  ["Multigrain", 5000],
  ["Sourdough", 7000],
  ["French", 3000],
];

module.exports = names.map(([name, priceCents], i) => ({
  id: i + 1,
  name,
  price_cents: priceCents,
  image: `/img/favorite-bread-${i + 1}.png`,
  available: true,
  stock: 25,
}));
