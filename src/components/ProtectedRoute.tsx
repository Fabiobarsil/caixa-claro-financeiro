// CaixaCertus — guarda de rota no banco novo (branch
// reconstrucao-nucleo).
//
// Gate novo: logado + precisaCriarConta (useContaFinanceira, conta por
// accounts.owner_id) → /primeiro-acesso; logado com conta → tela.
// Saiu o bloqueio antigo "Aguardando liberação" (operador sem
// profiles.account_id) e a dependência de papéis do banco antigo.
//
// requireAdmin: no MVP o dono é admin da própria conta, então passa.
// requireSystemAdmin: sem papel de sistema no banco novo, ninguém
// passa — /assinaturas (Admin) e equipe ficam fora do caminho, sem
// apagar as telas. TODO: papel de sistema/equipe com desenho próprio.

import { ReactNode, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ProtectedRouteProps {
  children: ReactNode;
  requireAdmin?: boolean;
  requireSystemAdmin?: boolean;
}

export default function ProtectedRoute({
  children,
  requireAdmin = false,
  requireSystemAdmin = false
}: ProtectedRouteProps) {
  const { isAuthenticated, isAdmin, isSystemAdmin, isLoading, isAuthReady } = useAuth();
  // Mesma query das telas (cache compartilhado): confirma se a conta
  // do negócio já existe antes de liberar qualquer tela interna.
  const location = useLocation();
  const { precisaCriarConta, temConvitePendente, isLoading: isLoadingConta, error, refetch } = useContaFinanceira();

  // Spinner eterno, nunca: auth/conta travados >12s viram erro
  // visível com tentar de novo, mesmo se a query nunca responder.
  const gateLoading = !isAuthReady || isLoading || isLoadingConta;
  const [gateTimedOut, setGateTimedOut] = useState(false);
  useEffect(() => {
    if (!gateLoading) { setGateTimedOut(false); return; }
    const id = window.setTimeout(() => setGateTimedOut(true), 12000);
    return () => window.clearTimeout(id);
  }, [gateLoading]);
  if (gateLoading && gateTimedOut && isAuthenticated) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background px-4 text-center">
        <ShieldAlert className="h-16 w-16 text-warning mb-4" />
        <h1 className="text-xl font-bold text-foreground mb-2">Não consegui carregar sua conta</h1>
        <p className="text-muted-foreground max-w-md mb-4">
          Demorou mais que o normal. Pode ser a conexão. Tente de novo;
          se continuar, fale com o suporte.
        </p>
        <Button onClick={() => { setGateTimedOut(false); refetch(); }}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  // Wait for auth to be fully ready before making any decisions
  if (!isAuthReady || isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-2">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <span className="text-sm text-muted-foreground">Carregando...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  // System admin route protection (fora do MVP: ninguém é system admin)
  if (requireSystemAdmin && !isSystemAdmin) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background px-4 text-center">
        <ShieldAlert className="h-16 w-16 text-destructive mb-4" />
        <h1 className="text-xl font-bold text-foreground mb-2">Acesso Restrito</h1>
        <p className="text-muted-foreground max-w-md">
          Esta página é exclusiva para o Owner do sistema.
        </p>
      </div>
    );
  }

  if (requireAdmin && !isAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  // Conta do negócio: espera a confirmação antes de decidir o destino.
  if (isLoadingConta) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-2">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <span className="text-sm text-muted-foreground">Carregando...</span>
        </div>
      </div>
    );
  }

  // Erro de leitura não é "sem conta": não manda recriar conta por
  // falha de rede/RLS. Mostra o problema e deixa tentar de novo.
  if (error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background px-4 text-center">
        <ShieldAlert className="h-16 w-16 text-warning mb-4" />
        <h1 className="text-xl font-bold text-foreground mb-2">Não consegui carregar sua conta</h1>
        <p className="text-muted-foreground max-w-md mb-4">
          Pode ser a conexão. Tente de novo; se continuar, fale com o suporte.
        </p>
        <Button onClick={() => refetch()}>Tentar de novo</Button>
      </div>
    );
  }

  // Logado sem conta do negócio: primeiro acesso cria a conta
  // (nome, nicho e saldo inicial conferido) antes de qualquer tela.
  // Convidado sem conta própria: aceita o convite antes de tudo
  // (não cria conta duplicada).
  if (temConvitePendente && location.pathname !== '/convite') {
    return <Navigate to="/convite" replace />;
  }
  if (precisaCriarConta) {
    return <Navigate to="/primeiro-acesso" replace />;
  }

  return <>{children}</>;
}
