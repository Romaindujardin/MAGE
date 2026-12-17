// Applique le thème avant le premier rendu, sans script inline (CSP bloquante).
(function () {
  try {
    var theme = localStorage.getItem("mage_theme");
    if (theme === "light") {
      document.documentElement.classList.remove("dark");
    } else {
      document.documentElement.classList.add("dark");
    }
  } catch (error) {
    // localStorage indisponible : garder le thème sombre par défaut.
  }
})();
