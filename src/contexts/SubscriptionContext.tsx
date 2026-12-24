// CaixaCertus — assinatura da conta (branch reconstrucao-nucleo).
// Destino: src/contexts/SubscriptionContext.tsx
//
// Lê a assinatura real de `subscriptions` (RLS da própria conta).
// - Vitalício (plan='vitalicio', current_period_end null): nunca
//   expira, nunca avisa. Super admin também nunca vê aviso — a conta
//   dele não pode expirar e trancar o sistema (Fabio, 24/12/2026).
// - Assinante comum: avisoNivel alimenta o banner no topo
//   (<=15 dias aviso, <=3 urgente, vencido destaque).
// - require* continua NÃO bloqueando: bloqueio por assinatura é
//   decisão comercial futura (trial/Kiwify), não deste passo.

import { createContext, useContext, ReactNode, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { isVitalicio, nivelAvisoExpiracao, type AvisoExpiracao } from '@/lib/assinatura';

const db = supabase as any;

export type SubscriptionStatusType = 'trial' | 'ativo' | 'pendente' | 'em_atraso' | 'cancelado' | 'expirado';
export type SubscriptionPlanType = 'mensal' | 'semestral' | 'anual' | 'vitalicio' | null;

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
  isVitalicio: boolean;
  avisoNivel: AvisoExpiracao;
}

interface SubscriptionContextType extends SubscriptionData {
  isLoading: boolean;
  error: string | null;
  checkSubscription: () => Promise<void>;
  requireActiveSubscription: () => boolean;
  requireSubscriptionForCreate: () => boolean;
}

const SubscriptionContext = createContext<SubscriptionContextType | undefined>(undefined);

const STATUS_MAP: Record<string, SubscriptionStatusType> = {
  ativa: 'ativo',
  trial: 'trial',
  pendente: 'pendente',
  vencida: 'expirado',
  cancelada: 'cancelado',
};

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { accountId, isSystemAdmin, isAuthenticated } = useAuth();

  const query = useQuery({
    queryKey: ['minha-assinatura', accountId],
    enabled: isAuthenticated && !!accountId,
    queryFn: async () => {
      const { data, error } = await db
        .from('subscriptions')
        .select('id, plan, status, started_at, current_period_end, created_at')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  });

  const sub = query.data ?? null;
  const vitalicio = isVitalicio(sub) || isSystemAdmin;
  const { nivel, dias } = nivelAvisoExpiracao(sub, { isSystemAdmin });

  const checkSubscription = useCallback(async () => {
    await query.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  const requireActiveSubscription = useCallback(() => false, []);

  const value: SubscriptionContextType = {
    subscriptionStatus: sub ? STATUS_MAP[sub.status] ?? 'ativo' : 'ativo',
    plan: (sub?.plan as SubscriptionPlanType) ?? null,
    selectedPlan: (sub?.plan as SubscriptionPlanType) ?? null,
    startDate: sub?.started_at ?? null,
    expirationDate: vitalicio ? null : sub?.current_period_end ?? null,
    nextBillingDate: vitalicio ? null : sub?.current_period_end ?? null,
    trialStartDate: null,
    trialEndDate: sub?.status === 'trial' ? sub?.current_period_end ?? null : null,
    trialDaysRemaining: sub?.status === 'trial' ? dias : null,
    isActive: vitalicio || !sub || sub.status === 'ativa' || sub.status === 'trial',
    isBlocked: false,
    isTrial: sub?.status === 'trial',
    isPending: sub?.status === 'pendente',
    daysRemaining: vitalicio ? null : dias,
    isVitalicio: vitalicio,
    avisoNivel: nivel,
    isLoading: query.isLoading,
    error: query.isError ? 'Não foi possível ler sua assinatura' : null,
    checkSubscription,
    requireActiveSubscription,
    requireSubscriptionForCreate: requireActiveSubscription,
  };

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}

export function useSubscriptionContext() {
  const context = useContext(SubscriptionContext);
  if (context === undefined) {
    throw new Error('useSubscriptionContext must be used within a SubscriptionProvider');
  }
  return context;
}
