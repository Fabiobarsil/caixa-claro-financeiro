// CaixaCertus — assinatura fora do caminho no MVP (branch
// reconstrucao-nucleo).
//
// O contexto antigo lia `profiles` (subscription_status, trial,
// paid_until...) do banco antigo. O banco novo só tem a tabela
// `subscriptions` simples (account_id/plan/status/current_period_end),
// ainda sem desenho de trial/Kiwify. Até esse desenho existir, este
// provider é NEUTRO: ninguém é bloqueado, nenhum banner de teste
// aparece e criar lançamento nunca é barrado por assinatura.
//
// Interface preservada para as telas que consomem
// (SubscriptionBanner no Dashboard, requireSubscriptionForCreate na
// Nova Venda): status 'ativo', isActive=true, require* = false.
//
// TODO(assinatura): desenhar trial (14 dias?) + Kiwify sobre
// `subscriptions` + webhook_events antes de vender; aí este provider
// volta a ler o banco e require* volta a bloquear expirado.

import { createContext, useContext, ReactNode, useCallback } from 'react';

// Tipos espelhados de hooks/useSubscriptionStatus.ts para não importar
// o hook antigo (que lê profiles). Ao desenhar a assinatura nova,
// mover estes tipos para cá de forma definitiva.
export type SubscriptionStatusType = 'trial' | 'ativo' | 'pendente' | 'em_atraso' | 'cancelado' | 'expirado';
export type SubscriptionPlanType = 'mensal' | 'semestral' | 'anual' | null;

export interface SubscriptionData {
  subscriptionStatus: SubscriptionStatusType;
  plan: SubscriptionPlanType;
  selectedPlan: SubscriptionPlanType;
  startDate: string | null;
  expirationDate: string | null;
  nextBillingDate: string | null;
  trialStartDate: string | null;
  trialEndDate: string | null;
  trialDaysRemaining: number | null;
  isActive: boolean;
  isBlocked: boolean;
  isTrial: boolean;
  isPending: boolean;
  daysRemaining: number | null;
}

interface SubscriptionContextType extends SubscriptionData {
  isLoading: boolean;
  error: string | null;
  checkSubscription: () => Promise<void>;
  requireActiveSubscription: () => boolean; // Returns true if blocked
  requireSubscriptionForCreate: () => boolean; // Alias for compatibility
}

const SubscriptionContext = createContext<SubscriptionContextType | undefined>(undefined);

// MVP sem cobrança: acesso completo, sem banner, sem bloqueio.
const MVP_DATA: SubscriptionData = {
  subscriptionStatus: 'ativo',
  plan: null,
  selectedPlan: null,
  startDate: null,
  expirationDate: null,
  nextBillingDate: null,
  trialStartDate: null,
  trialEndDate: null,
  trialDaysRemaining: null,
  isActive: true,
  isBlocked: false,
  isTrial: false,
  isPending: false,
  daysRemaining: null,
};

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const checkSubscription = useCallback(async () => {
    // TODO(assinatura): reler `subscriptions` da conta quando o
    // desenho trial/Kiwify existir. Hoje é no-op de propósito.
  }, []);

  const requireActiveSubscription = useCallback(() => false, []);

  return (
    <SubscriptionContext.Provider
      value={{
        ...MVP_DATA,
        isLoading: false,
        error: null,
        checkSubscription,
        requireActiveSubscription,
        requireSubscriptionForCreate: requireActiveSubscription, // Alias
      }}
    >
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscriptionContext() {
  const context = useContext(SubscriptionContext);
  if (context === undefined) {
    throw new Error('useSubscriptionContext must be used within a SubscriptionProvider');
  }
  return context;
}
