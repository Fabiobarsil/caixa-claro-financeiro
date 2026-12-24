// CaixaCertus — regras de assinatura: vitalício e aviso de expiração.
// Destino: src/lib/assinatura.ts
// Pedido de Fabio (24/12/2026): contas vitalícias (Innove/super admin
// e Raquel) nunca expiram e nunca veem aviso; assinante comum recebe
// destaque no topo quando a assinatura está perto de vencer.

export type AvisoExpiracao = 'nenhum' | 'aviso' | 'urgente' | 'vencido';

export interface AssinaturaMinima {
  plan: string | null;
  status: string | null;
  current_period_end: string | null; // 'YYYY-MM-DD'
}

export function isVitalicio(sub: AssinaturaMinima | null | undefined): boolean {
  return sub?.plan === 'vitalicio';
}

/** Dias inteiros até o fim do período (hoje = 0, ontem = -1). */
export function diasRestantes(
  currentPeriodEnd: string | null | undefined,
  hoje: Date = new Date(),
): number | null {
  if (!currentPeriodEnd) return null;
  const fim = new Date(`${currentPeriodEnd}T12:00:00`);
  if (Number.isNaN(fim.getTime())) return null;
  const inicioHoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 12);
  return Math.round((fim.getTime() - inicioHoje.getTime()) / 86_400_000);
}

/**
 * Nível do banner no topo:
 * - vitalício ou super admin: nunca avisa;
 * - sem assinatura/sem data: não avisa aqui (Settings já mostra);
 * - vencido (status vencida ou data passada): 'vencido';
 * - faltam <= 3 dias: 'urgente'; <= 15 dias: 'aviso'; senão 'nenhum'.
 */
export function nivelAvisoExpiracao(
  sub: AssinaturaMinima | null | undefined,
  opts: { isSystemAdmin?: boolean; hoje?: Date } = {},
): { nivel: AvisoExpiracao; dias: number | null } {
  if (!sub || opts.isSystemAdmin || isVitalicio(sub)) {
    return { nivel: 'nenhum', dias: null };
  }
  const dias = diasRestantes(sub.current_period_end, opts.hoje);
  if (sub.status === 'vencida' || (dias !== null && dias < 0)) {
    return { nivel: 'vencido', dias };
  }
  if (dias === null) return { nivel: 'nenhum', dias };
  if (dias <= 3) return { nivel: 'urgente', dias };
  if (dias <= 15) return { nivel: 'aviso', dias };
  return { nivel: 'nenhum', dias };
}

export const PLAN_LABEL: Record<string, string> = {
  mensal: 'Plano Mensal',
  semestral: 'Plano Semestral',
  anual: 'Plano Anual',
  vitalicio: 'Vitalício',
};
