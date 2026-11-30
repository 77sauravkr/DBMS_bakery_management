// One cart shared by the shop page and the cart page.
const cartStore = (() => {
  const KEY = "bakeryCart";
  const read = () => {
    try {
      const data = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(data)
        ? data.filter((i) => Number.isInteger(i?.productId) && Number.isInteger(i?.quantity) && i.quantity > 0)
        : [];
    } catch {
      return [];
    }
  };
  const write = (items) => localStorage.setItem(KEY, JSON.stringify(items));
  const set = (productId, quantity) => {
    const items = read();
    const index = items.findIndex((i) => i.productId === productId);
    const next = Math.min(50, quantity);
    if (next <= 0) {
      if (index >= 0) items.splice(index, 1);
    } else if (index >= 0) items[index].quantity = next;
    else items.push({ productId, quantity: next });
    write(items);
  };
  return {
    read,
    set,
    add: (productId, quantity) => set(productId, (read().find((i) => i.productId === productId)?.quantity || 0) + quantity),
    clear: () => write([]),
    count: () => read().reduce((sum, i) => sum + i.quantity, 0),
  };
})();
