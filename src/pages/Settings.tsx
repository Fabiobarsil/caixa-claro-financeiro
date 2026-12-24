// CaixaCertus — Configurações no banco novo.
// Destino na branch reconstrucao-nucleo: src/pages/Settings.tsx
//
// O que muda em relação à tela antiga:
// - Plano Atual lê a assinatura real de `subscriptions` (RLS da própria
//   conta): selo e texto saem do mesmo status — fim da contradição
//   "ATIVO" + "Sem assinatura ativa" dos prints de 24/12/2026.
// - Meu Perfil: nome/telefone nos metadados do Supabase Auth (banco
//   novo não tem profiles); e-mail é o do login, só leitura.
// - Dados da empresa: accounts.business_name / niche /
//   prolabore_percent, editáveis e salvos de verdade.
// - Uso do sistema: calculado da camada única (useContaFinanceira),
//   dinheiro em centavos com formatBRL.
// - Meta mensal: accounts.monthly_goal_cents, editável (antes era
//   texto fixo R$ 10.000,00 sem salvar nada).
// - Controle de estoque: preferência visual neste aparelho por
//   enquanto (products_services não tem estoque no banco novo).
//   TODO(estoque): coluna accounts.stock_enabled (SCHEMA-ADMIN.sql) +
//   campo de quantidade, só se o controle voltar de verdade.
// - Exportar resumo: CSV do mês gerado no navegador a partir do
//   relatorio do motor (competência, caixa e aberto), sem servidor.

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import AppLayout from '@/components/AppLayout';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { CONTA_FINANCEIRA_KEY, useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { centsToReais, formatBRL, toCents } from '@/lib/financeiro/financeiro';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  User,
  Target,
  Package,
  FileText,
  LogOut,
  ChevronRight,
  Users,
  Loader2,
  BarChart3,
  Building2,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { enviarAvatar, iniciaisDoNome, removerAvatar } from '@/lib/perfil/avatar';
import { Camera, Trash2 } from 'lucide-react';

// Tabelas do banco novo fora de integrations/supabase/types.ts (banco
// antigo). Regerar os tipos do projeto caixacertus-novo e remover o cast.
const db = supabase as any;

interface SubscriptionRow {
  id: string;
  plan: string | null;
  status: string;
  started_at: string | null;
  current_period_end: string | null;
  created_at: string;
}

const PLAN_LABEL: Record<string, string> = {
  mensal: 'Plano Mensal',
  semestral: 'Plano Semestral',
  anual: 'Plano Anual',
  vitalicio: 'Vitalício',
};

const STOCK_PREF_KEY = 'caixacertus-stock-enabled';

export default function Settings() {
  const { user, logout, isAdmin, canManageTeam, isSystemAdmin, isLoading, refreshUser } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { raw, relatorio, monthStart, isLoading: contaLoading } = useContaFinanceira();
  const conta = raw.conta;

  const [stockEnabled, setStockEnabled] = useState(
    () => typeof window !== 'undefined' && window.localStorage.getItem(STOCK_PREF_KEY) === '1',
  );

  // Formulários locais, preenchidos quando a conta carrega.
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [niche, setNiche] = useState('revendedora');
  const [prolaborePercent, setProlaborePercent] = useState('40');
  const [goalInput, setGoalInput] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);

  const handleAvatarFile = async (file: File | undefined) => {
    if (!file || !user) return;
    setAvatarBusy(true);
    try {
      await enviarAvatar(user.id, file);
      await refreshUser();
      toast({ title: 'Foto atualizada' });
    } catch (err) {
      toast({
        title: 'Erro ao enviar foto',
        description: err instanceof Error ? err.message : 'Erro desconhecido',
        variant: 'destructive',
      });
    } finally {
      setAvatarBusy(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    if (!user) return;
    setAvatarBusy(true);
    try {
      await removerAvatar(user.id);
      await refreshUser();
      toast({ title: 'Foto removida' });
    } catch (err) {
      toast({
        title: 'Erro ao remover foto',
        description: err instanceof Error ? err.message : 'Erro desconhecido',
        variant: 'destructive',
      });
    } finally {
      setAvatarBusy(false);
    }
  };

  // Perfil é de todo mundo (dono, colaborador, super admin). Plano,
  // empresa, meta e equipe só aparecem para dono/admin (isAdmin).
  useEffect(() => {
    if (user) {
      setProfileName(user.name ?? '');
      setProfilePhone(user.phone ?? '');
    }
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (conta) {
      setBusinessName(conta.business_name ?? '');
      setNiche(conta.niche ?? 'revendedora');
      setProlaborePercent(String(conta.prolabore_percent ?? 40));
      setGoalInput(
        conta.monthly_goal_cents != null
          ? centsToReais(Number(conta.monthly_goal_cents)).toFixed(2).replace('.', ',')
          : '',
      );
    }
  }, [conta?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Assinatura da própria conta (RLS subscriptions_owner).
  const subscriptionQuery = useQuery({
    queryKey: ['minha-assinatura', conta?.id],
    enabled: !!conta?.id,
    queryFn: async (): Promise<SubscriptionRow | null> => {
      const { data, error } = await db
        .from('subscriptions')
        .select('id, plan, status, started_at, current_period_end, created_at')
        .eq('account_id', conta!.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  });
  const subscription = subscriptionQuery.data ?? null;

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  const invalidateConta = () =>
    queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });

  const saveProfile = async () => {
    setSaving('perfil');
    try {
      const { error } = await supabase.auth.updateUser({
        data: { name: profileName.trim(), phone: profilePhone.trim() },
      });
      if (error) throw error;
      toast({ title: 'Perfil salvo' });
    } catch (err) {
      toast({
        title: 'Erro ao salvar perfil',
        description: err instanceof Error ? err.message : 'Erro desconhecido',
        variant: 'destructive',
      });
    } finally {
      setSaving(null);
    }
  };

  // TODO(camada): mover para mutacoes.ts como atualizarConta(), junto
  // das outras escritas, quando a camada for revisada.
  const updateAccount = async (fields: Record<string, unknown>) => {
    if (!conta) throw new Error('Conta ainda não criada');
    const { error } = await db.from('accounts').update(fields).eq('id', conta.id);
    if (error) throw error;
    await invalidateConta();
  };

  const saveCompany = async () => {
    const percent = Number(prolaborePercent);
    if (!businessName.trim()) {
      toast({ title: 'Informe o nome do negócio', variant: 'destructive' });
      return;
    }
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
      toast({ title: 'Percentual do pró-labore deve ser de 0 a 100', variant: 'destructive' });
      return;
    }
    setSaving('empresa');
    try {
      await updateAccount({
        business_name: businessName.trim(),
        niche,
        prolabore_percent: percent,
      });
      toast({ title: 'Dados da empresa salvos' });
    } catch (err) {
      toast({
        title: 'Erro ao salvar',
        description: err instanceof Error ? err.message : 'Erro desconhecido',
        variant: 'destructive',
      });
    } finally {
      setSaving(null);
    }
  };

  const saveGoal = async () => {
    setSaving('meta');
    try {
      const goalCents = goalInput.trim() === '' ? null : toCents(goalInput);
      if (goalCents !== null && goalCents < 0) throw new Error('Meta não pode ser negativa');
      await updateAccount({ monthly_goal_cents: goalCents });
      toast({ title: 'Meta mensal salva' });
    } catch (err) {
      toast({
        title: 'Erro ao salvar meta',
        description: err instanceof Error ? err.message : 'Valor inválido',
        variant: 'destructive',
      });
    } finally {
      setSaving(null);
    }
  };

  const toggleStock = (enabled: boolean) => {
    setStockEnabled(enabled);
    // TODO(estoque): persistir em accounts.stock_enabled quando a
    // coluna existir e houver controle de quantidade de verdade.
    window.localStorage.setItem(STOCK_PREF_KEY, enabled ? '1' : '0');
  };

  const exportSummaryCsv = () => {
    const month = monthStart.slice(0, 7);
    const money = (cents: number) => centsToReais(cents).toFixed(2).replace('.', ',');
    const rows: Array<[string, string, string]> = [
      ['secao', 'item', 'valor_reais'],
      ['competencia', 'Vendido no mês', money(relatorio.competencia.soldCents)],
      ['competencia', 'Custo das vendas', money(relatorio.competencia.costCents)],
      ['competencia', 'Margem', money(relatorio.competencia.marginCents)],
      ['competencia', 'Comprado/despesas do mês', money(relatorio.competencia.purchasedCents)],
      ['caixa', 'Recebido no mês', money(relatorio.caixa.receivedCents)],
      ['caixa', 'Pago no mês', money(relatorio.caixa.paidCents)],
      ['caixa', 'Retirado (pró-labore) no mês', money(relatorio.caixa.withdrawnCents)],
      ['caixa', 'Saldo do mês', money(relatorio.caixa.balanceCents)],
      ['aberto', 'A receber (total)', money(relatorio.aberto.receivable.totalCents)],
      ['aberto', 'A receber vencido', money(relatorio.aberto.receivable.overdueCents)],
      ['aberto', 'A pagar (total)', money(relatorio.aberto.payable.totalCents)],
      ['aberto', 'A pagar vencido', money(relatorio.aberto.payable.overdueCents)],
    ];
    const csv = rows
      .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(';'))
      .join('\r\n');
    // BOM para o Excel abrir acentos certos.
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `caixacertus-resumo-${month}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast({ title: 'Resumo exportado', description: `caixacertus-resumo-${month}.csv` });
  };

  if (isLoading || contaLoading) {
    return (
      <AppLayout showFab={false}>
        <div className="flex items-center justify-center min-h-[50vh]">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </AppLayout>
    );
  }

  // Uso do sistema, da mesma fonte das outras telas.
  const totalEntries = raw.lancamentos.filter((e) => !e.cancelled).length;
  const totalClients = raw.clientes.length;
  const totalMovimentadoCents = raw.pagamentos
    .filter((p) => Number(p.amount_cents) > 0)
    .reduce((sum, p) => sum + Number(p.amount_cents), 0);
  const accountCreatedDate = conta?.created_at
    ? format(new Date(conta.created_at), "d 'de' MMMM 'de' yyyy", { locale: ptBR })
    : '—';

  // Plano: selo e texto derivados do MESMO status.
  const planView = (() => {
    if (subscriptionQuery.isLoading) {
      return { badge: null as React.ReactNode, title: 'Carregando assinatura…', subtitle: '' };
    }
    if (subscriptionQuery.isError) {
      return {
        badge: <Badge variant="destructive">ERRO</Badge>,
        title: 'Não foi possível ler sua assinatura',
        subtitle: 'Tente atualizar a página em instantes.',
      };
    }
    if (!subscription) {
      return {
        badge: <Badge variant="secondary">SEM ASSINATURA</Badge>,
        title: 'Sem assinatura ativa',
        subtitle: 'Escolha um plano para continuar',
      };
    }
    const planLabel = subscription.plan ? PLAN_LABEL[subscription.plan] ?? subscription.plan : 'Plano';
    if (subscription.plan === 'vitalicio') {
      return {
        badge: <Badge>VITALÍCIO</Badge>,
        title: 'Vitalício',
        subtitle: 'Assinatura vitalícia — nunca expira',
      };
    }
    const until = subscription.current_period_end
      ? ` até ${format(new Date(`${subscription.current_period_end}T12:00:00`), 'dd/MM/yyyy')}`
      : '';
    switch (subscription.status) {
      case 'ativa':
        return {
          badge: <Badge>ATIVO</Badge>,
          title: planLabel,
          subtitle: `Assinatura ativa${until}`,
        };
      case 'trial':
        return {
          badge: <Badge variant="secondary">TESTE</Badge>,
          title: 'Período de teste',
          subtitle: `Teste em andamento${until}`,
        };
      case 'pendente':
        return {
          badge: <Badge variant="secondary">PENDENTE</Badge>,
          title: planLabel,
          subtitle: 'Pagamento pendente de confirmação',
        };
      case 'vencida':
        return {
          badge: <Badge variant="destructive">VENCIDA</Badge>,
          title: planLabel,
          subtitle: `Assinatura vencida${until}. Renove para continuar`,
        };
      case 'cancelada':
        return {
          badge: <Badge variant="outline">CANCELADA</Badge>,
          title: planLabel,
          subtitle: `Assinatura cancelada${until ? `, acesso${until}` : ''}`,
        };
      default:
        return {
          badge: <Badge variant="outline">{subscription.status.toUpperCase()}</Badge>,
          title: planLabel,
          subtitle: `Status: ${subscription.status}`,
        };
    }
  })();

  const sectionCard = 'bg-card rounded-xl border border-border mb-6';
  const sectionHeader = 'flex items-center gap-3 p-4 border-b border-border';
  const iconBox = 'w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center text-primary';

  return (
    <AppLayout showFab={false}>
      <div className="px-4 pt-4">
        <div className="mb-6">
          <h1 className="text-xl font-bold text-foreground">Configurações</h1>
        </div>

        {/* Plano Atual (dono/admin) */}
        {isAdmin && (<div className={sectionCard}>
          <div className="flex items-center justify-between p-4 border-b border-border">
            <div className="flex items-center gap-3">
              <div className={iconBox}>
                <Sparkles size={20} />
              </div>
              <div>
                <p className="font-medium text-foreground">Plano Atual</p>
                <p className="text-sm text-muted-foreground">Gerencie sua assinatura</p>
              </div>
            </div>
            {planView.badge}
          </div>
          <div className="p-4 space-y-3">
            <div>
              <p className="font-medium text-foreground">{planView.title}</p>
              {planView.subtitle && (
                <p className="text-sm text-muted-foreground">{planView.subtitle}</p>
              )}
            </div>
            {/* TODO(assinatura): trocar pela página de vendas/checkout
                Kiwify definitivo quando trial e cobrança forem ligados. */}
            {subscription?.plan !== 'vitalicio' && (<Button
              className="w-full justify-between"
              onClick={() => window.open('https://certus.innoveservice.com.br/', '_blank', 'noopener')}
            >
              Ver Planos
              <ChevronRight size={18} />
            </Button>)}
          </div>
        </div>)}

        {/* Meu Perfil */}
        <div className={sectionCard}>
          <div className={sectionHeader}>
            <div className={iconBox}>
              <User size={20} />
            </div>
            <div>
              <p className="font-medium text-foreground">Meu Perfil</p>
              <p className="text-sm text-muted-foreground">Edite suas informações pessoais</p>
            </div>
          </div>
          <div className="p-4 space-y-4">
            <div className="flex items-center gap-4">
              <Avatar className="h-20 w-20 ring-2 ring-border ring-offset-2 ring-offset-background">
                {user?.avatarUrl ? <AvatarImage src={user.avatarUrl} alt={user.name} /> : null}
                <AvatarFallback className="bg-primary/20 text-primary font-semibold text-xl">
                  {iniciaisDoNome(user?.name, user?.email)}
                </AvatarFallback>
              </Avatar>
              <div className="space-y-2">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => handleAvatarFile(e.target.files?.[0])}
                />
                <div className="flex gap-2">
                  <Button
                    type="button" variant="outline" size="sm" disabled={avatarBusy}
                    onClick={() => avatarInputRef.current?.click()}
                  >
                    {avatarBusy ? <Loader2 size={14} className="animate-spin mr-1" /> : <Camera size={14} className="mr-1" />}
                    {user?.avatarUrl ? 'Trocar foto' : 'Enviar foto'}
                  </Button>
                  {user?.avatarUrl && (
                    <Button
                      type="button" variant="outline" size="sm" disabled={avatarBusy}
                      className="text-destructive hover:text-destructive"
                      onClick={handleRemoveAvatar}
                    >
                      <Trash2 size={14} className="mr-1" /> Remover
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">JPG, PNG, WebP ou GIF, até 2 MB. Aparece no topo do sistema.</p>
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Nome *</label>
              <Input value={profileName} onChange={(e) => setProfileName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Email</label>
              <Input value={user?.email ?? ''} disabled />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Telefone</label>
              <Input
                value={profilePhone}
                onChange={(e) => setProfilePhone(e.target.value)}
                placeholder="21999999999"
              />
            </div>
            <div className="flex justify-end">
              <Button onClick={saveProfile} disabled={saving === 'perfil'}>
                {saving === 'perfil' ? 'Salvando…' : 'Salvar Alterações'}
              </Button>
            </div>
          </div>
        </div>

        {/* Dados da empresa (dono/admin) */}
        {isAdmin && (<div className={sectionCard}>
          <div className={sectionHeader}>
            <div className={iconBox}>
              <Building2 size={20} />
            </div>
            <div>
              <p className="font-medium text-foreground">Dados da empresa</p>
              <p className="text-sm text-muted-foreground">Nome, nicho e pró-labore</p>
            </div>
          </div>
          <div className="p-4 space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Nome do negócio *</label>
              <Input value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Nicho</label>
              <Select value={niche} onValueChange={setNiche}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione o nicho" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="revendedora">Revendedora</SelectItem>
                  <SelectItem value="prestador">Prestador de serviço</SelectItem>
                  <SelectItem value="outro">Outro</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Percentual do pró-labore (%)</label>
              <Input
                type="number"
                min={0}
                max={100}
                value={prolaborePercent}
                onChange={(e) => setProlaborePercent(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Usado na sugestão da tela Meu Pró-Labore, sobre o caixa que realmente entrou.
              </p>
            </div>
            <div className="flex justify-end">
              <Button onClick={saveCompany} disabled={saving === 'empresa' || !conta}>
                {saving === 'empresa' ? 'Salvando…' : 'Salvar Alterações'}
              </Button>
            </div>
          </div>
        </div>)}

        {/* Uso do sistema */}
        <div className={sectionCard}>
          <div className={sectionHeader}>
            <div className={iconBox}>
              <BarChart3 size={20} />
            </div>
            <div>
              <p className="font-medium text-foreground">Uso do sistema</p>
              <p className="text-sm text-muted-foreground">Resumo da sua atividade</p>
            </div>
          </div>

          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between py-2">
              <span className="text-sm text-muted-foreground">Conta criada em</span>
              <span className="text-sm font-medium text-foreground">{accountCreatedDate}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-t border-border">
              <span className="text-sm text-muted-foreground">Total de lançamentos</span>
              <span className="text-sm font-medium text-foreground">{totalEntries}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-t border-border">
              <span className="text-sm text-muted-foreground">Total de clientes</span>
              <span className="text-sm font-medium text-foreground">{totalClients}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-t border-border">
              <span className="text-sm text-muted-foreground">Total movimentado</span>
              <span className="text-sm font-medium text-foreground">
                {formatBRL(totalMovimentadoCents)}
              </span>
            </div>
          </div>

          <div className="px-4 pb-4">
            <p className="text-xs text-muted-foreground text-center bg-secondary/50 rounded-lg py-2">
              Você já utiliza o CaixaCertus de forma ativa.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          {/* Meta mensal (dono/admin) */}
          {isAdmin && (<div className="p-4 bg-card rounded-xl border border-border">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-lg bg-secondary flex items-center justify-center text-muted-foreground">
                <Target size={20} />
              </div>
              <div>
                <p className="font-medium text-foreground">Meta mensal</p>
                <p className="text-sm text-muted-foreground">
                  {conta?.monthly_goal_cents != null
                    ? formatBRL(Number(conta.monthly_goal_cents))
                    : 'Sem meta definida'}
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <Input
                inputMode="decimal"
                placeholder="Ex.: 10.000,00"
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
              />
              <Button onClick={saveGoal} disabled={saving === 'meta' || !conta}>
                {saving === 'meta' ? 'Salvando…' : 'Salvar'}
              </Button>
            </div>
          </div>)}

          {/* Assinaturas (super admin) */}
          {isSystemAdmin && (
            <div
              onClick={() => navigate('/assinaturas')}
              className="flex items-center justify-between p-4 bg-card rounded-xl border border-border cursor-pointer hover:border-primary/30 transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-secondary flex items-center justify-center text-muted-foreground">
                  <ShieldCheck size={20} />
                </div>
                <div>
                  <p className="font-medium text-foreground">Assinaturas</p>
                  <p className="text-sm text-muted-foreground">Gestão de assinantes e webhooks</p>
                </div>
              </div>
              <ChevronRight size={20} className="text-muted-foreground" />
            </div>
          )}

          {/* Equipe */}
          <div
            onClick={() => navigate('/configuracoes/equipe')}
            className="flex items-center justify-between p-4 bg-card rounded-xl border border-border cursor-pointer hover:border-primary/30 transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-secondary flex items-center justify-center text-muted-foreground">
                <Users size={20} />
              </div>
              <div>
                <p className="font-medium text-foreground">Equipe</p>
                <p className="text-sm text-muted-foreground">{canManageTeam ? 'Convidar e definir acessos' : 'Ver seu acesso na equipe'}</p>
              </div>
            </div>
            <ChevronRight size={20} className="text-muted-foreground" />
          </div>

          {/* Controle de estoque (dono/admin) */}
          {isAdmin && (<div className="flex items-center justify-between p-4 bg-card rounded-xl border border-border">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-secondary flex items-center justify-center text-muted-foreground">
                <Package size={20} />
              </div>
              <div>
                <p className="font-medium text-foreground">Controle de estoque</p>
                <p className="text-sm text-muted-foreground">
                  {stockEnabled ? 'Ativado' : 'Desativado'}
                </p>
              </div>
            </div>
            <Switch checked={stockEnabled} onCheckedChange={toggleStock} />
          </div>)}

          {/* Exportar (dono/admin) */}
          {isAdmin && (<div
            onClick={exportSummaryCsv}
            className="flex items-center justify-between p-4 bg-card rounded-xl border border-border cursor-pointer hover:border-primary/30 transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-secondary flex items-center justify-center text-muted-foreground">
                <FileText size={20} />
              </div>
              <div>
                <p className="font-medium text-foreground">Exportar resumo</p>
                <p className="text-sm text-muted-foreground">Baixar relatório do mês (CSV)</p>
              </div>
            </div>
            <ChevronRight size={20} className="text-muted-foreground" />
          </div>)}
        </div>

        <button
          onClick={handleLogout}
          className="w-full flex items-center justify-center gap-2 mt-8 p-4 bg-destructive/10 text-destructive rounded-xl font-medium hover:bg-destructive/20 transition-colors"
        >
          <LogOut size={20} />
          Sair da conta
        </button>
      </div>
    </AppLayout>
  );
}
