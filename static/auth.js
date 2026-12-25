// Login / Register pages: show-hide password and client-side validation (the server validates again)
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

document.querySelectorAll(".pw-toggle").forEach((btn) =>
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.target);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.textContent = show ? "Hide" : "Show";
    btn.setAttribute("aria-pressed", String(show));
  })
);

document.querySelectorAll("form[data-validate]").forEach((form) =>
  form.addEventListener("submit", (e) => {
    const value = (name) => form.elements[name].value;
    let error = "";
    if (form.dataset.validate === "login") {
      if (!value("email").trim() || !value("password")) error = "Please enter your email and password.";
      else if (!EMAIL_PATTERN.test(value("email").trim())) error = "Please enter a valid email address.";
    } else {
      const name = value("name").trim();
      if (!name || !value("email").trim() || !value("password") || !value("confirm_password"))
        error = "Please fill in all fields.";
      else if (name.length < 2) error = "Full name must be at least 2 characters.";
      else if (!EMAIL_PATTERN.test(value("email").trim())) error = "Please enter a valid email address.";
      else if (value("password").length < 8) error = "Password must be at least 8 characters.";
      else if (value("password") !== value("confirm_password")) error = "Passwords do not match.";
    }
    if (error) {
      e.preventDefault();
      const box = document.getElementById("form-error");
      box.textContent = error;
      box.classList.remove("hidden");
    }
  })
);
