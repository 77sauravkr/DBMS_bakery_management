document.getElementById("registrationForm").addEventListener("submit", async function (event) {
  event.preventDefault();
  const error = document.getElementById("registerError");
  error.textContent = "";
  try {
    const response = await fetch("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(this))),
    });
    if (response.ok) return window.location.assign("/");
    error.textContent = (await response.json()).message;
  } catch {
    error.textContent = "Could not register. Please try again.";
  }
});
