/*=============== SHOW MENU ===============*/
const navMenu = document.getElementById("nav-menu"),
  navToggle = document.getElementById("nav-toggle"),
  navClose = document.getElementById("nav-close");

/* Menu show */
if (navToggle) {
  navToggle.addEventListener("click", () => {
    navMenu.classList.add("show-menu");
  });
}

/* Menu hidden */
if (navClose) {
  navClose.addEventListener("click", () => {
    navMenu.classList.remove("show-menu");
  });
}

/*=============== REMOVE MENU MOBILE ===============*/
const navLink = document.querySelectorAll(".nav__link");

const linkAction = () => {
  const navMenu = document.getElementById("nav-menu");
  // When we click on each nav__link, we remove the show-menu class
  navMenu.classList.remove("show-menu");
};
navLink.forEach((n) => n.addEventListener("click", linkAction));

/*=============== ADD BLUR HEADER ===============*/
const blurHeader = () => {
  const header = document.getElementById("header");
  // Add a class if the bottom offset is greater than 50 of the viewport
  this.scrollY >= 50
    ? header.classList.add("blur-header")
    : header.classList.remove("blur-header");
};
window.addEventListener("scroll", blurHeader);

/*=============== SHOW SCROLL UP ===============*/
const scrollUp = () => {
  const scrollUp = document.getElementById("scroll-up");
  // When the scroll is higher than 350 viewport height, add the show-scroll class to the a tag with the scrollup class
  this.scrollY >= 350
    ? scrollUp.classList.add("show-scroll")
    : scrollUp.classList.remove("show-scroll");
};
window.addEventListener("scroll", scrollUp);

/*=============== SCROLL SECTIONS ACTIVE LINK ===============*/
const sections = document.querySelectorAll("section[id]");

const scrollActive = () => {
  const scrollDown = window.scrollY;

  sections.forEach((current) => {
    const sectionHeight = current.offsetHeight,
      sectionTop = current.offsetTop - 58,
      sectionId = current.getAttribute("id"),
      sectionsClass = document.querySelector(
        ".nav__menu a[href*=" + sectionId + "]"
      );

    if (!sectionsClass) return;

    if (scrollDown > sectionTop && scrollDown <= sectionTop + sectionHeight) {
      sectionsClass.classList.add("active-link");
    } else {
      sectionsClass.classList.remove("active-link");
    }
  });
};
window.addEventListener("scroll", scrollActive);

/*=============== SCROLL REVEAL ANIMATION ===============*/
const sr = ScrollReveal({
  origin: "top",
  distance: "40px",
  opacity: 1,
  scale: 1.1,
  duration: 2500,
  delay: 300,
  //reset: true, //animation repeat
});

sr.reveal(`.home__data, .about__img, .about__data, .visit__data`);

sr.reveal(
  `.home__image, .footer__img-1, .footer__img-2
`,
  {
    rotate: {
      z: -15,
    },
  }
);
sr.reveal(`.home__bread, .about__bread`, {
  rotate: {
    z: 15,
  },
});
sr.reveal(`.home__footer`, {
  scale: 1,
  origin: "bottom",
});

sr.reveal(`.new__card:nth-child(1) img`, {
  rotate: {
    z: -30,
  },
  distance: 0,
});
sr.reveal(`.new__card:nth-child(2) img`, {
  rotate: {
    z: 15,
  },
  distance: 0,
  delay: 600,
});
sr.reveal(`.new__card:nth-child(3) img`, {
  rotate: {
    z: -30,
  },
  distance: 0,
  delay: 900,
});

sr.reveal(`.favorite__card img`, {
  interval: 100,
  rotate: {
    z: 15,
  },
  distance: 0,
});

sr.reveal(`.footer__container`, {
  scale: 1,
});

/*=============== PRODUCT POPUP AND CART ===============*/
const catalogue = JSON.parse(document.getElementById("catalogue").textContent);
const popup = document.getElementById("popup");
const popupQty = document.getElementById("popupQty");
let selected;

const updateBadge = () => {
  document.getElementById("cartCount").textContent = cartStore.count() || "";
};

const addToCart = (id, quantity) => {
  cartStore.add(id, quantity);
  updateBadge();
  const toast = document.getElementById("toast");
  toast.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toast.classList.remove("show"), 1800);
};

document.querySelector(".favorite__container").addEventListener("click", (event) => {
  const add = event.target.closest("[data-add]");
  if (add) return addToCart(Number(add.dataset.add), 1);
  const card = event.target.closest(".favorite__card");
  if (!card) return;
  selected = catalogue.find((p) => p.id === Number(card.dataset.id));
  document.getElementById("popupImg").src = selected.image;
  document.getElementById("popupImg").alt = selected.name;
  document.getElementById("popupTitle").textContent = selected.name;
  document.getElementById("popupPrice").textContent = `₹${(selected.price_cents / 100).toFixed(2)}`;
  popupQty.textContent = 1;
  document.getElementById("popupAdd").disabled = selected.stock === 0;
  document.getElementById("popupAdd").textContent = selected.stock === 0 ? "Sold out" : "Add to Cart";
  popup.style.display = "flex";
});

document.getElementById("popupMinus").addEventListener("click", () => {
  popupQty.textContent = Math.max(1, Number(popupQty.textContent) - 1);
});
document.getElementById("popupPlus").addEventListener("click", () => {
  popupQty.textContent = Math.max(1, Math.min(50, selected.stock, Number(popupQty.textContent) + 1));
});
document.getElementById("popupAdd").addEventListener("click", () => {
  addToCart(selected.id, Number(popupQty.textContent));
  popup.style.display = "none";
});
popup.addEventListener("click", (event) => {
  if (event.target === popup) popup.style.display = "none";
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") popup.style.display = "none";
});
updateBadge();
