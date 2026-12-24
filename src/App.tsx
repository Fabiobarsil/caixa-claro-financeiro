// CaixaCertus — porta de entrada no banco novo (branch
// reconstrucao-nucleo). Gate: logado + precisaCriarConta →
// /primeiro-acesso; com conta → dashboard; deslogado → login.
// Saíram useAdminExists e a dependência de profiles/assinatura
// antiga do caminho principal. Rotas públicas intactas
// (/reset-password, /privacidade, /termos, /lgpd). Admin/Equipe
// seguem roteadas mas fora do caminho (sem papel de sistema no
// banco novo); nada foi apagado. Ver README-ENTRADA.md.
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import { AuthProvider, useAuth, isSupabaseConfigured, supabaseConnectionError } from "@/contexts/AuthContext";
import { SubscriptionProvider } from "@/contexts/SubscriptionContext";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useContaFinanceira } from "@/lib/financeiro/useContaFinanceira";

import Login from "./pages/Login";
import FirstAccess from "./pages/FirstAccess";
import Dashboard from "./pages/Dashboard";
import Entries from "./pages/Entries";
import NewEntry from "./pages/NewEntry";
import Clients from "./pages/Clients";
import ClientForm from "./pages/ClientForm";
import Expenses from "./pages/Expenses";
import Settings from "./pages/Settings";
import Team from "./pages/Team";
import ServicesProducts from "./pages/ServicesProducts";
import Prolabore from "./pages/Prolabore";
import ServiceProductForm from "./pages/ServiceProductForm";
import NotFound from "./pages/NotFound";
import ResetPassword from "./pages/ResetPassword";
import ProtectedRoute from "./components/ProtectedRoute";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import TermsOfUse from "./pages/TermsOfUse";
import AdminSubscriptions from "./pages/AdminSubscriptions";
import LGPD from "./pages/LGPD";
// TODO(boas-vindas): Welcome lê/grava `profiles` do banco antigo; rota
// redireciona para o dashboard até a tela ser refeita no banco novo.
// import Welcome from "./pages/Welcome";
import Cobrancas from "./pages/Cobrancas";
import AceitarConvite from "./pages/AceitarConvite";
import Reports from "./pages/Reports";

// Component to show configuration error
function SupabaseConfigError() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="max-w-md w-full bg-destructive/10 border border-destructive rounded-lg p-6 text-center">
        <AlertTriangle className="h-12 w-12 text-destructive mx-auto mb-4" />
        <h1 className="text-xl font-bold text-destructive mb-2">
          Erro de Configuração
        </h1>
        <p className="text-muted-foreground mb-4">
          O Supabase não está configurado corretamente.
        </p>
        <div className="bg-background rounded p-3 text-left text-sm font-mono">
          <p className="text-destructive">{supabaseConnectionError}</p>
        </div>
        <p className="text-xs text-muted-foreground mt-4">
          Configure as variáveis de ambiente VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY
        </p>
      </div>
    </div>
  );
}

const queryClient = new QueryClient();

// Link de e-mail (convite/recuperação/confirmação) cai na RAIZ com
// #access_token=...&type=recovery|invite|signup (Site URL do
// Supabase). Sem este desvio, a raiz mandava direto ao dashboard e
// a pessoa nunca criava a senha. Preserva o hash inteiro.
const AUTH_HASH_TYPES = ["recovery", "invite", "signup"];
function authHashType(hash: string): string | null {
  if (!hash || hash.length < 2) return null;
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const type = params.get("type");
  return type && AUTH_HASH_TYPES.includes(type) && params.get("access_token")
    ? type
    : null;
}
// Rotas públicas NUNCA esperam auth/conta: se a leitura da conta
// travar, /reset-password (e legais) têm que abrir mesmo assim.
const PUBLIC_PATHS = ["/reset-password", "/privacidade", "/termos", "/lgpd"];

function AppRoutes() {
  const location = useLocation();
  const { isAuthenticated, isAuthReady, isLoading } = useAuth();
  // Banco novo: sem useAdminExists/profiles. O destino de quem está
  // logado depende de já ter conta do negócio (accounts.owner_id).
  const { precisaCriarConta, temConvitePendente, isLoading: isLoadingConta, error: contaError } = useContaFinanceira();

  // Spinner eterno, nunca: gate travado >12s vira erro visível com
  // tentar de novo (recarregar), em vez de "Carregando..." para sempre.
  const gateLoading = !isAuthReady || isLoading || (isAuthenticated && isLoadingConta);
  const [gateTimedOut, setGateTimedOut] = useState(false);
  useEffect(() => {
    if (!gateLoading) { setGateTimedOut(false); return; }
    const id = window.setTimeout(() => setGateTimedOut(true), 12000);
    return () => window.clearTimeout(id);
  }, [gateLoading]);

  // 1) Link de e-mail na raiz -> criar senha, hash preservado.
  if (location.pathname === "/" && authHashType(location.hash)) {
    return (
      <Navigate
        to={{ pathname: "/reset-password", hash: location.hash }}
        replace
      />
    );
  }

  // 2) Rotas públicas fora do gate de auth/conta.
  if (PUBLIC_PATHS.includes(location.pathname)) {
    return (
      <Routes>
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/privacidade" element={<PrivacyPolicy />} />
        <Route path="/termos" element={<TermsOfUse />} />
        <Route path="/lgpd" element={<LGPD />} />
      </Routes>
    );
  }

  // Block route rendering until auth (and, se logado, a conta) ready
  // — com teto de 12s: passou disso, erro visível + tentar de novo.
  if (gateLoading) {
    if (gateTimedOut) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background p-4">
          <div className="max-w-md w-full text-center">
            <AlertTriangle className="h-12 w-12 text-warning mx-auto mb-4" />
            <h1 className="text-xl font-bold text-foreground mb-2">
              Demorou mais que o normal
            </h1>
            <p className="text-muted-foreground mb-6">
              Não consegui carregar sua conta. Pode ser a conexão.
              Tente de novo; se continuar, fale com o suporte.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Tentar de novo
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-2">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <span className="text-sm text-muted-foreground">Carregando...</span>
        </div>
      </div>
    );
  }

  // Raiz: deslogado vê login; logado sem conta vai ao primeiro
  // acesso; logado com conta vai ao dashboard. Erro de leitura da
  // conta cai no dashboard, onde o ProtectedRoute mostra o erro com
  // "tentar de novo" (nunca recria conta por falha de rede).
  const getRootElement = () => {
    if (!isAuthenticated) {
      return <Login />;
    }
    if (temConvitePendente && !contaError) {
      return <Navigate to="/convite" replace />;
    }
    if (precisaCriarConta && !contaError) {
      return <Navigate to="/primeiro-acesso" replace />;
    }
    return <Navigate to="/dashboard" replace />;
  };

  // Primeiro acesso é só para quem está logado e ainda não tem conta.
  const getFirstAccessElement = () => {
    if (!isAuthenticated) {
      return <Navigate to="/" replace />;
    }
    if (!precisaCriarConta || contaError) {
      return <Navigate to="/dashboard" replace />;
    }
    return <FirstAccess />;
  };

  return (
    <Routes>
      <Route path="/" element={getRootElement()} />
      <Route path="/primeiro-acesso" element={getFirstAccessElement()} />
      <Route
        path="/convite"
        element={isAuthenticated ? <AceitarConvite /> : <Navigate to="/" replace />}
      />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/privacidade" element={<PrivacyPolicy />} />
      <Route path="/termos" element={<TermsOfUse />} />
      <Route path="/lgpd" element={<LGPD />} />
      {/* TODO(boas-vindas): Welcome depende de `profiles`; fora do
          caminho no MVP, sem apagar a tela. */}
      <Route
        path="/boas-vindas"
        element={<Navigate to="/dashboard" replace />}
      />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <Dashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/pro-labore"
        element={
          <ProtectedRoute>
            <Prolabore />
          </ProtectedRoute>
        }
      />
      <Route
        path="/lancamentos"
        element={
          <ProtectedRoute>
            <Entries />
          </ProtectedRoute>
        }
      />
      <Route
        path="/lancamentos/novo"
        element={
          <ProtectedRoute>
            <NewEntry />
          </ProtectedRoute>
        }
      />
      <Route
        path="/clientes"
        element={
          <ProtectedRoute>
            <Clients />
          </ProtectedRoute>
        }
      />
      <Route
        path="/clientes/novo"
        element={
          <ProtectedRoute>
            <ClientForm />
          </ProtectedRoute>
        }
      />
      <Route
        path="/despesas"
        element={
          <ProtectedRoute>
            <Expenses />
          </ProtectedRoute>
        }
      />
      <Route
        path="/configuracoes"
        element={
          <ProtectedRoute>
            <Settings />
          </ProtectedRoute>
        }
      />
        {/* Equipe: dono/admin gerenciam; operador/visualizador veem
            o próprio acesso (RLS + tela). */}
        <Route
          path="/configuracoes/equipe"
          element={
            <ProtectedRoute>
              <Team />
            </ProtectedRoute>
          }
        />
        {/* TODO(admin): AdminSubscriptions fora do caminho no MVP
            (isSystemAdmin sempre false sem profiles). */}
        <Route
          path="/assinaturas"
          element={
            <ProtectedRoute requireSystemAdmin>
              <AdminSubscriptions />
            </ProtectedRoute>
          }
        />
        <Route
          path="/servicos-produtos"
          element={
            <ProtectedRoute>
              <ServicesProducts />
            </ProtectedRoute>
          }
        />
        <Route
          path="/servicos-produtos/novo"
        element={
          <ProtectedRoute>
            <ServiceProductForm />
          </ProtectedRoute>
        }
      />
      <Route
        path="/cobrancas"
        element={
          <ProtectedRoute>
            <Cobrancas />
          </ProtectedRoute>
        }
      />
      <Route
        path="/relatorios"
        element={
          <ProtectedRoute>
            <Reports />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

const App = () => {
  // Show error if Supabase is not configured
  if (!isSupabaseConfigured) {
    return <SupabaseConfigError />;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <SubscriptionProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </TooltipProvider>
        </SubscriptionProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
};

export default App;
