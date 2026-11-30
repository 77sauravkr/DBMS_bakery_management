require("dotenv").config();
const path = require("path");
const express = require("express");
const cookieSession = require("cookie-session");
const routes = require("./src/routes");

const production = process.env.NODE_ENV === "production";
let secret = process.env.SESSION_SECRET;
if (!secret) {
  // Without a configured secret, sessions are signed with a throwaway key and end on restart.
  console.warn("SESSION_SECRET is not set; logins will not survive a restart.");
  secret = require("crypto").randomBytes(32).toString("hex");
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.locals.money = (cents) => `₹${(Number(cents) / 100).toFixed(2)}`;

app.locals.when = (date) =>
  date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

app.use((req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" });
  next();
});
app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use(express.json({ limit: "20kb" }));
// sameSite=lax keeps other sites from sending POSTs with this cookie.
app.use(cookieSession({ name: "bakery", keys: [secret], httpOnly: true, sameSite: "lax", secure: production, maxAge: 7 * 24 * 60 * 60 * 1000 }));
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  next();
});

app.use(routes);

app.use((req, res) => res.status(404).render("message", { title: "Page not found", text: "That page does not exist." }));

app.use((error, req, res, next) => {
  const status = error.status || 500;
  if (status >= 500) console.error(error);
  const text = status === 500 ? "Something went wrong. Please try again." : error.message;
  if (req.path.startsWith("/api/") || req.is("application/json")) return res.status(status).json({ message: text });
  res.status(status).render("message", { title: "Sorry", text });
});

if (require.main === module) {
  const port = process.env.PORT || 8000;
  app.listen(port, () => console.log(`Server is running on http://localhost:${port}`));
}

module.exports = app;
