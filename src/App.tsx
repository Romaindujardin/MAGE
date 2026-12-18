import { useEffect, useState } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from "react-router-dom";
import Sidebar from "./components/Sidebar";
import TopHeader from "./components/TopHeader";
import Dashboard from "./pages/Dashboard";
import BudgetTricount from "./pages/BudgetTricount";
import TricountGroups from "./pages/TricountGroups";
import ActivateAccount from "./pages/ActivateAccount";
import Strategy from "./pages/Strategy";
import Savings from "./pages/Savings";
import AIAnalysis from "./pages/AIAnalysis";
import Settings from "./pages/Settings";
import Patrimoine from "./pages/Patrimoine";
import Market from "./pages/Market";
import ErrorBoundary from "./components/ErrorBoundary";
import AuthModal from "./components/AuthModal";
import SetupModal from "./components/SetupModal";
import { UserProvider, useUser } from "./contexts/UserContext";
import { CurrencyProvider } from "./contexts/CurrencyContext";
import { initializeCryptoDatabase } from "./utils/cryptoDatabase";
import { MageLogo, MageWordmark } from "./components/MageBrand";

function App() {
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    const initializeDatabases = async () => {
      console.log("🚀 Initialisation des bases de données...");

      try {
        // Initialiser la base de données crypto (noms/logos des cryptos)
        await initializeCryptoDatabase();

        setIsReady(true);
        console.log("🚀 Application prête");
      } catch (error) {
        console.error(
          "❌ Erreur lors de l'initialisation des bases de données:",
          error,
        );
        // Continuer même en cas d'erreur pour que l'app reste utilisable
        setIsReady(true);
      }
    };

    initializeDatabases();
  }, []);

  if (!isReady) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center">
        <div className="text-center">
          <div className="flex flex-col items-center gap-3 mb-4">
            <MageLogo variant="hero" height={112} />
            <MageWordmark className="text-2xl font-bold tracking-tight" />
          </div>
          <div className="relative w-8 h-8 mx-auto mb-3">
            <div className="absolute inset-0 rounded-full border-2 border-[rgba(255,255,255,0.06)]"></div>
            <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-[#c8a55e] animate-spin"></div>
          </div>
          <p className="text-[#8a8a8a] text-sm">
            Chargement de l'application...
          </p>
        </div>
      </div>
    );
  }

  return (
    <Router>
      <UserProvider>
        <CurrencyProvider>
          <AppShell />
        </CurrencyProvider>
      </UserProvider>
    </Router>
  );
}

const AppShell = () => {
  const { setupRequired, isCheckingAuth, currentUser } = useUser();
  const location = useLocation();
  // Attendre le premier appel serveur avant d'afficher l'interface ou une
  // modale : évite un flash de l'écran de connexion sur une instance neuve.
  if (isCheckingAuth) {
    return <div className="min-h-screen bg-[#0a0a0a]" aria-busy="true" />;
  }
  // Page publique d'activation / réinitialisation : hors coquille et hors
  // modale de connexion, le lien portant son propre jeton à usage unique.
  if (/^\/activate\/[^/]+\/?$/.test(location.pathname)) {
    return <ActivateAccount />;
  }
  if (setupRequired) {
    return <SetupModal />;
  }
  return (
    <>
      <AuthModal />
      <div className="min-h-screen bg-[#0a0a0a]">
        <Sidebar />
        <main className="main-content">
          <TopHeader />
          <div className="max-w-[1400px] mx-auto px-6 py-8">
            <ErrorBoundary fallbackTitle="Erreur de chargement de la page">
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/investments" element={<Navigate to="/patrimoine?tab=crypto" replace />} />
                <Route path="/budget" element={<BudgetTricount />} />
                <Route path="/tricount" element={<TricountGroups />} />
                <Route
                  path="/household"
                  element={
                    <Navigate
                      to={currentUser ? `/settings/${currentUser}` : "/"}
                      replace
                    />
                  }
                />
                <Route
                  path="/admin/accounts"
                  element={
                    <Navigate
                      to={currentUser ? `/settings/${currentUser}` : "/"}
                      replace
                    />
                  }
                />
                <Route path="/strategy" element={<Strategy />} />
                <Route path="/savings" element={<Savings />} />
                <Route path="/ai-analysis" element={<AIAnalysis />} />
                <Route path="/banking" element={<Navigate to="/patrimoine" replace />} />
                <Route path="/patrimoine" element={<Patrimoine />} />
                <Route path="/market" element={<Market />} />
                <Route path="/marche" element={<Navigate to="/market" replace />} />
                <Route path="/settings/:username" element={<Settings />} />
              </Routes>
            </ErrorBoundary>
          </div>
        </main>
      </div>
    </>
  );
};

export default App;
