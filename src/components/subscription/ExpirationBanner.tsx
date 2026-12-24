// CaixaCertus — banner de expiração no topo.
// Destino: src/components/subscription/ExpirationBanner.tsx
// Só aparece para assinante comum perto de vencer (<=15 dias),
// urgente (<=3) ou vencido. Vitalício/super admin: nada.
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Clock } from 'lucide-react';
import { useSubscriptionContext } from '@/contexts/SubscriptionContext';
import { cn } from '@/lib/utils';

export default function ExpirationBanner() {
  const navigate = useNavigate();
  const { avisoNivel, daysRemaining, expirationDate, isVitalicio } = useSubscriptionContext();

  if (isVitalicio || avisoNivel === 'nenhum') return null;

  const dataFmt = expirationDate
    ? new Date(`${expirationDate}T12:00:00`).toLocaleDateString('pt-BR')
    : null;

  const texto =
    avisoNivel === 'vencido'
      ? `Sua assinatura venceu${dataFmt ? ` em ${dataFmt}` : ''}. Renove para continuar usando o CaixaCertus.`
      : daysRemaining === 0
        ? 'Sua assinatura vence hoje. Renove para não perder o acesso.'
        : daysRemaining === 1
          ? 'Falta 1 dia para sua assinatura expirar. Renove para não perder o acesso.'
          : `Faltam ${daysRemaining} dias para sua assinatura expirar${dataFmt ? ` (${dataFmt})` : ''}.`;

  const urgente = avisoNivel === 'urgente' || avisoNivel === 'vencido';

  return (
    <div
      role="alert"
      className={cn(
        'flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-center',
        urgente
          ? 'bg-destructive text-destructive-foreground'
          : 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200',
      )}
    >
      {urgente ? <AlertTriangle size={16} className="shrink-0" /> : <Clock size={16} className="shrink-0" />}
      <span>{texto}</span>
      <button
        type="button"
        onClick={() => navigate('/configuracoes')}
        className="underline underline-offset-2 font-semibold shrink-0"
      >
        Renovar
      </button>
    </div>
  );
}
