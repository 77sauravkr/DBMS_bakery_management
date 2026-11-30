const itemsBox = document.getElementById("items");
const summary = document.getElementById("summary");
const notice = document.getElementById("notice");
const checkout = document.getElementById("checkout");
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
let products = [];

const element = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const render = () => {
  const lines = cartStore
    .read()
    .map((item) => ({ ...item, product: products.find((p) => p.id === item.productId && p.available && p.stock > 0) }))
    .filter((line) => line.product)
    .map((line) => ({ ...line, quantity: Math.min(line.quantity, line.product.stock) }))
    .filter((line) => line.quantity > 0);
  // Keep the saved cart within what is left in stock.
  lines.forEach((line) => cartStore.set(line.productId, line.quantity));
  summary.hidden = lines.length === 0;
  if (lines.length === 0) {
    itemsBox.replaceChildren(element("p", {}, "Your cart is empty. ", element("a", { href: "/#favorite" }, "Pick some bread.")));
    return;
  }
  const step = (line, delta, label, name) => {
    const button = element("button", { type: "button", className: "step", ariaLabel: `${name} ${line.product.name}` }, label);
    button.addEventListener("click", () => {
      cartStore.set(line.productId, Math.min(line.quantity + delta, line.product.stock));
      render();
    });
    return button;
  };
  itemsBox.replaceChildren(
    ...lines.map((line) =>
      element(
        "div",
        { className: "line" },
        element("img", { src: line.product.image, alt: "" }),
        element("span", { className: "name" }, line.product.name),
        element("span", {}, step(line, -1, "-", "Remove one"), ` ${line.quantity} `, step(line, 1, "+", "Add one")),
        element("span", { className: "price" }, money(line.product.price_cents * line.quantity))
      )
    )
  );
  document.getElementById("total").textContent = money(lines.reduce((sum, l) => sum + l.product.price_cents * l.quantity, 0));
};

checkout.addEventListener("click", async () => {
  checkout.disabled = true;
  notice.textContent = "";
  const items = cartStore.read().filter((i) => products.some((p) => p.id === i.productId && p.available));
  try {
    const response = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items, pickupAt: document.getElementById("pickup").value }),
    });
    if (response.status === 401) return window.location.assign("/login");
    const data = await response.json();
    if (!response.ok) {
      // Stock may have changed since the page loaded.
      if (response.status === 409) await load();
      throw new Error(data.message);
    }
    cartStore.clear();
    render();
    notice.textContent = `Order #${data.orderId} placed. See it under My Orders.`;
  } catch (error) {
    notice.textContent = error.message || "Could not place the order.";
  } finally {
    checkout.disabled = false;
  }
});

async function load() {
  const response = await fetch("/api/products");
  products = await response.json();
  render();
}

load().catch(() => {
  itemsBox.textContent = "Could not load the cart. Please refresh.";
});
