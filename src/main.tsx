import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { initPwaInstallCapture } from "./utils/pwaInstall";
import "./index.css";

// Initialize theme from localStorage (defaults to dark)
const savedTheme = localStorage.getItem("mage_theme");
if (savedTheme === "light") {
  document.documentElement.classList.remove("dark");
} else {
  document.documentElement.classList.add("dark");
}

// Capter l'invitation d'installation PWA dès le démarrage : elle peut arriver
// avant que l'utilisateur n'ouvre les réglages.
initPwaInstallCapture();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
