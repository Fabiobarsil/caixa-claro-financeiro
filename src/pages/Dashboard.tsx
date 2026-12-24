// CaixaCertus — Dashboard adaptado à camada de dados nova
// (src/lib/financeiro/useContaFinanceira + financeiro).
//
// Fonte única: useContaFinanceira(mês). Saíram useFinancialSnapshot,
// useDashboard, useEntries, useUserStats, useSmartState e
// useSemesterProjection (views/tabelas do banco antigo). Layout e textos
// preservados; tooltips ajustados só onde a semântica do motor mudou
// (aberto acumulado x competência do mês).
//
// TODO(migração): useChartContext ainda importa os tipos
// FinancialSnapshot/ChartDataPoint de @/hooks/useFinancialSnapshot;
// mover esses tipos para @/lib/financeiro ao remover os hooks antigos.
// Os componentes de dashboard também importam tipos de lá — idem.

import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import AppLayout from '@/components/AppLayout';
import KPICard from '@/components/dashboard/KPICard';
import SectionCard from '@/components/dashboard/SectionCard';
import UpcomingDeadlines from '@/components/dashboard/UpcomingDeadlines';
import MiniCalendar from '@/components/dashboard/MiniCalendar';
import DistributionChart from '@/components/dashboard/DistributionChart';
import FinancialEvolutionChart from '@/components/dashboard/FinancialEvolutionChart';
import FinancialProjection from '@/components/dashboard/FinancialProjection';
import FinancialRisk from '@/components/dashboard/FinancialRisk';
import CriticalDueDates from '@/components/dashboard/CriticalDueDates';
import SmartStateBanner from '@/components/dashboard/SmartStateBanner';
import OnboardingBanner from '@/components/dashboard/OnboardingBanner';
import OnboardingWelcome from '@/components/dashboard/OnboardingWelcome';
import OnboardingChecklist from '@/components/dashboard/OnboardingChecklist';
import DataTimestamp from '@/components/dashboard/DataTimestamp';
import MilestoneToast from '@/components/dashboard/MilestoneToast';
import SubscriptionBanner from '@/components/subscription/SubscriptionBanner';
import MonthSelector, { type MonthPeriod } from '@/components/dashboard/TimeWindowSelector';
import { useChartContext } from '@/hooks/useChartContext';
import { useAuth } from '@/contexts/AuthContext';
import { useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { centsToReais, formatBRL } from '@/lib/financeiro/financeiro';
import { Button } from '@/components/ui/button';
import {
  ArrowDownCircle,
  Wallet,
  TrendingDown,
  TrendingUp,
  Loader2,
  X,
} from 'lucide-react';
import OverviewCard from '@/components/dashboard/OverviewCard';

// Constantes para persistência
const STORAGE_KEY = 'dashboard_month_period';

function getStoredMonthPeriod(): MonthPeriod {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return JSON.parse(stored);
  } catch {}
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const [monthPeriod, setMonthPeriod] = useState<MonthPeriod>(getStoredMonthPeriod);

  // Persistir período no localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(monthPeriod));
    } catch {}
  }, [monthPeriod]);

  // ============================================
  // FONTE ÚNICA DA VERDADE: useContaFinanceira
  // O hook recebe o mês como 'yyyy-MM' (contrato real dele);
  // o MonthSelector continua trabalhando com { year, month }.
  // ============================================
  const month = `${monthPeriod.year}-${String(monthPeriod.month + 1).padStart(2, '0')}`;
  const {
    raw,
    today,
    monthStart,
    monthEnd,
    precisaCriarConta,
    relatorio,
    comissao,
    previsao,
    dashboardCents,
    compatSnapshot: snapshot,
    lancamentosConsolidados,
    parcelasReceber,
    parcelasPagar,
    isLoading,
    error,
  } = useContaFinanceira(month);

  if (error) {
    console.error('[Dashboard] Conta financeira error:', error);
  }

  const monthLabel = useMemo(() => {
    const first = new Date(monthPeriod.year, monthPeriod.month, 1);
    return format(first, 'MMMM/yyyy', { locale: ptBR }).replace(/^\w/, (c) => c.toUpperCase());
  }, [monthPeriod]);

  // Recentes/pendentes: mesma lista consolidada do motor.
  // (A tela original não renderizava uma seção de recentes; a lista
  // alimenta hasEntries/marcos e os pendentes reforçam o calendário.)
  const recentes = useMemo(
    () => [...lancamentosConsolidados].sort((a, b) => b.data_venda.localeCompare(a.data_venda)),
    [lancamentosConsolidados],
  );
  const pendentes = useMemo(
    () => lancamentosConsolidados.filter((l) => l.status_geral !== 'PAGO'),
    [lancamentosConsolidados],
  );

  const hasEntries = recentes.length > 0;

  // Marcos (antes useUserStats, que lia profiles/transactions antigos):
  // derivados do raw da mesma fonte.
  const stats = useMemo(
    () => ({
      totalEntries: lancamentosConsolidados.length,
      accountCreatedAt: raw.conta?.created_at ?? null,
      hasFirstPayment: raw.pagamentos.some(
        (p) => p.kind === 'recebimento' || p.kind === 'pagamento',
      ),
    }),
    [lancamentosConsolidados.length, raw.conta, raw.pagamentos],
  );

  // TODO(migração): smart_states não existe no banco novo; sem cobertura
  // na camada nova, o banner fica silencioso (smartState=null) até a
  // regra ser redesenhada a partir de relatorio/aberto.
  const smartState = null;

  // Vencimentos críticos/próximos prazos: parcelas a receber em aberto
  // (saldo aberto da parcela, não o valor cheio de parcela parcial).
  const criticalDueDates = useMemo(() => {
    const abertas = parcelasReceber
      .filter((p) => p.openCents > 0 && p.entry && !p.entry.cancelled)
      .map((p) => {
        const daysUntilDue = Math.round(
          (Date.parse(p.schedule.dueDate) - Date.parse(today)) / 86400000,
        );
        return {
          id: p.schedule.id,
          scheduleId: p.schedule.id,
          clientName: p.clientName || 'Cliente',
          value: centsToReais(p.openCents),
          dueDate: p.schedule.dueDate,
          daysUntilDue,
          isOverdue: daysUntilDue < 0,
        };
      })
      .sort((a, b) => a.daysUntilDue - b.daysUntilDue);
    // UpcomingDeadlines filtra próximos 7 dias e CriticalDueDates só
    // atrasados; entregar os dois recortes para um não esconder o outro.
    return [
      ...abertas.filter((i) => i.isOverdue).slice(0, 5),
      ...abertas.filter((i) => !i.isOverdue && i.daysUntilDue <= 7).slice(0, 5),
    ];
  }, [parcelasReceber, today]);

  // Risco derivado de relatorio.aberto.receivable (mesmos limiares da
  // tela antiga: >30% ou >5 clientes = alto; >15% ou >2 = médio).
  const risk = useMemo(() => {
    const { totalCents, overdueCents } = relatorio.aberto.receivable;
    const riscoPercentual = totalCents > 0 ? (overdueCents / totalCents) * 100 : 0;
    const clientesInadimplentes = new Set(
      parcelasReceber
        .filter((p) => p.overdue && p.openCents > 0 && p.entry?.client_id)
        .map((p) => p.entry!.client_id as string),
    ).size;
    const nivelRisco: 'baixo' | 'medio' | 'alto' =
      riscoPercentual > 30 || clientesInadimplentes > 5
        ? 'alto'
        : riscoPercentual > 15 || clientesInadimplentes > 2
          ? 'medio'
          : 'baixo';
    return {
      risco_percentual: riscoPercentual,
      nivel_risco: nivelRisco,
      clientes_inadimplentes: clientesInadimplentes,
    };
  }, [relatorio, parcelasReceber]);

  // Evolução diária acumulada derivada de relatorio:
  // recebido/despesas = caixa do mês por data do pagamento;
  // a_receber = saldo aberto das parcelas que vencem no mês, por vencimento.
  const chartData = useMemo(() => {
    const days: string[] = [];
    for (
      let d = new Date(`${monthStart}T00:00:00Z`);
      d.toISOString().slice(0, 10) <= monthEnd;
      d = new Date(d.getTime() + 86400000)
    ) {
      days.push(d.toISOString().slice(0, 10));
    }
    const recebidoPorDia = new Map<string, number>();
    for (const p of relatorio.caixa.received) {
      recebidoPorDia.set(p.date, (recebidoPorDia.get(p.date) ?? 0) + p.amountCents);
    }
    const despesasPorDia = new Map<string, number>();
    for (const p of relatorio.caixa.paid) {
      despesasPorDia.set(p.date, (despesasPorDia.get(p.date) ?? 0) + p.amountCents);
    }
    const aReceberPorDia = new Map<string, number>();
    for (const item of relatorio.aberto.receivable.items) {
      const due = item.schedule.dueDate;
      if (due >= monthStart && due <= monthEnd) {
        aReceberPorDia.set(due, (aReceberPorDia.get(due) ?? 0) + item.openCents);
      }
    }
    let accRecebido = 0;
    let accAReceber = 0;
    let accDespesas = 0;
    return days.map((date) => {
      accRecebido += recebidoPorDia.get(date) ?? 0;
      accAReceber += aReceberPorDia.get(date) ?? 0;
      accDespesas += despesasPorDia.get(date) ?? 0;
      return {
        date,
        recebido: centsToReais(accRecebido),
        a_receber: centsToReais(accAReceber),
        despesas: centsToReais(accDespesas),
      };
    });
  }, [relatorio, monthStart, monthEnd]);

  // Distribuição derivada de relatorio.aberto.payable (uma visão só:
  // aberto acumulado). Total zero cai no estado vazio do próprio
  // DistributionChart — nada de rosca metade/metade.
  // TODO(migração): o banco novo não tem categoria de despesa
  // (expenses.category saiu; ver MAPA-ADAPTACAO) e o título do
  // componente continua "Despesas por Categoria"; as fatias aqui são
  // por situação (a vencer x em atraso) até existir categoria ou o
  // componente ganhar título novo.
  const expensesByCategory = useMemo(
    () =>
      [
        { name: 'A vencer', value: centsToReais(relatorio.aberto.payable.upcomingCents) },
        { name: 'Em atraso', value: centsToReais(relatorio.aberto.payable.overdueCents) },
      ].filter((d) => d.value > 0),
    [relatorio],
  );

  // Projeção semestral derivada das parcelas (valor das parcelas que
  // vencem em cada mês, a partir do mês selecionado). Antes vinha de
  // entry_schedules/transactions/expenses antigos, misturando pago por
  // data de pagamento com pendente por vencimento.
  const semesterData = useMemo(() => {
    const buckets = new Map<string, { receitas: number; despesas: number }>();
    const labels: { month: string; monthKey: string }[] = [];
    for (let i = 0; i < 6; i++) {
      const d = new Date(monthPeriod.year, monthPeriod.month + i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      buckets.set(key, { receitas: 0, despesas: 0 });
      labels.push({ month: format(d, 'MMM/yy', { locale: ptBR }), monthKey: key });
    }
    for (const p of parcelasReceber) {
      if (p.status === 'cancelada' || p.entry?.cancelled) continue;
      const bucket = buckets.get(p.schedule.dueDate.slice(0, 7));
      if (bucket) bucket.receitas += p.schedule.amountCents;
    }
    for (const p of parcelasPagar) {
      if (p.status === 'cancelada' || p.entry?.cancelled) continue;
      const bucket = buckets.get(p.schedule.dueDate.slice(0, 7));
      if (bucket) bucket.despesas += p.schedule.amountCents;
    }
    return labels.map(({ month: label, monthKey }) => ({
      month: label,
      monthKey,
      receitas: centsToReais(buckets.get(monthKey)!.receitas),
      despesas: centsToReais(buckets.get(monthKey)!.despesas),
    }));
  }, [monthPeriod, parcelasReceber, parcelasPagar]);

  // Chart context for interactive filtering
  const {
    evolutionContext,
    setEvolutionContext,
    activeContextLabel,
    resetContext,
    hasActiveContext,
    filteredSnapshot,
  } = useChartContext({ snapshot, chartData });

  // Calendário: parcelas em aberto (receber + pagar) que vencem no mês
  // SELECIONADO, não no mês corrente.
  // TODO(migração): MiniCalendar mantém o mês exibido em estado interno
  // (começa no mês corrente) e não aceita mês inicial por prop; ao
  // selecionar outro mês aqui, os destaques só aparecem quando o
  // usuário navega o calendário até lá. Precisa de prop de mês inicial.
  const dueDates = useMemo(() => {
    const dates = new Set<string>();
    for (const p of [...parcelasReceber, ...parcelasPagar]) {
      const due = p.schedule.dueDate;
      if (p.openCents > 0 && due >= monthStart && due <= monthEnd) dates.add(due);
    }
    for (const l of pendentes) {
      const due = l.proximo_vencimento;
      if (due && due >= monthStart && due <= monthEnd) dates.add(due);
    }
    return [...dates];
  }, [parcelasReceber, parcelasPagar, pendentes, monthStart, monthEnd]);

  // FinancialProjection recalcula a previsão a partir do snapshot
  // ((recebido + a_receber) - (despesas_pagas + despesas_a_vencer)).
  // Para o número exibido ser o do motor (previsao.forecastCents, que
  // inclui o aberto que vence no mês), a_receber/despesas_a_vencer
  // aqui são os vencimentos em aberto do mês, não o aberto acumulado
  // do compatSnapshot.
  const snapshotPrevisao = useMemo(
    () => ({
      ...snapshot,
      a_receber: centsToReais(previsao.receivableDueCents),
      despesas_a_vencer: centsToReais(previsao.payableDueCents),
    }),
    [snapshot, previsao],
  );

  // OverviewCard força 0,01 em entrou/saiu zerados (rosca metade/metade
  // quando total=0). Com caixa zerado no mês, estado vazio no lugar.
  const overviewVazio = relatorio.caixa.receivedCents === 0 && relatorio.caixa.paidCents === 0;

  return (
    <AppLayout>
      <div className="flex flex-col h-full">
        <OnboardingWelcome isAdmin={isAdmin} />
        <MilestoneToast
          totalEntries={stats.totalEntries}
          accountCreatedAt={stats.accountCreatedAt || undefined}
          hasFirstPayment={stats.hasFirstPayment}
        />

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-6">
          <p className="text-sm text-muted-foreground">
            Tenha clareza sobre seu dinheiro hoje e previsibilidade para os próximos dias.
          </p>
          <DataTimestamp />
        </div>

        {isLoading ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="flex-1 overflow-auto -mx-4 px-4 pb-6">
            <SubscriptionBanner />
            <SmartStateBanner smartState={smartState} />
            <OnboardingChecklist isAdmin={isAdmin} />
            <OnboardingBanner hasEntries={hasEntries} />

            {/* Primeiro acesso: conta ainda não criada no banco novo.
                TODO(migração): ligar ao fluxo que chama criarConta()
                (nome do negócio, nicho, saldo inicial conferido). */}
            {precisaCriarConta && (
              <SectionCard title="Complete o cadastro da sua conta" className="mb-6">
                <p className="text-sm text-muted-foreground">
                  Para começar, informe o nome do negócio e o saldo inicial conferido.
                  Seus lançamentos e cobranças aparecerão aqui.
                </p>
              </SectionCard>
            )}

            {/* Month Selector */}
            <div className="mb-6 flex items-center justify-between bg-card border border-border rounded-lg px-4 py-3 shadow-sm">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-foreground">Competência</span>
                <span className="text-xs text-muted-foreground">Selecione o mês para seu diagnóstico</span>
              </div>
              <MonthSelector value={monthPeriod} onChange={setMonthPeriod} />
            </div>

            {/* Context Active Banner */}
            {hasActiveContext && (
              <div className="mb-4 flex items-center justify-between bg-primary/10 border border-primary/20 rounded-lg px-4 py-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-foreground">
                    Filtro ativo: <strong>{activeContextLabel}</strong>
                  </span>
                </div>
                <Button variant="ghost" size="sm" onClick={resetContext} className="h-7 px-2 text-xs hover:bg-primary/20">
                  <X className="h-3 w-3 mr-1" />
                  Limpar
                </Button>
              </div>
            )}

            {/* KPI Cards — valores do motor (compatSnapshot em reais;
                KPICard formata internamente com formatCurrency) */}
            <section className="mb-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KPICard
                  title="Recebido"
                  value={hasActiveContext ? filteredSnapshot.recebido : snapshot.recebido}
                  icon={ArrowDownCircle}
                  variant="success"
                  onClick={!hasActiveContext ? () => navigate(`/lancamentos?status=pagos&y=${monthPeriod.year}&m=${monthPeriod.month}`) : undefined}
                  tooltip="Total recebido no mês (caixa)."
                  subtitle={hasActiveContext ? `Filtrado: ${activeContextLabel}` : monthLabel}
                />
                <KPICard
                  title="A Receber"
                  value={hasActiveContext ? filteredSnapshot.a_receber : (snapshot.a_receber + snapshot.em_atraso)}
                  icon={Wallet}
                  variant="info"
                  onClick={!hasActiveContext ? () => navigate(`/cobrancas?y=${monthPeriod.year}&m=${monthPeriod.month}`) : undefined}
                  tooltip="Total em aberto a receber (a vencer + em atraso), acumulado — vencido não some em mês zerado."
                  subtitle={hasActiveContext ? `Filtrado: ${activeContextLabel}` : monthLabel}
                />
                <KPICard
                  title="Despesas"
                  value={hasActiveContext ? filteredSnapshot.despesas_pagas : snapshot.despesas_pagas}
                  icon={TrendingDown}
                  variant="expense"
                  onClick={!hasActiveContext ? () => navigate(`/despesas?y=${monthPeriod.year}&m=${monthPeriod.month}`) : undefined}
                  tooltip="Total de despesas pagas no mês (caixa)."
                  subtitle={hasActiveContext ? `Filtrado: ${activeContextLabel}` : monthLabel}
                />
                <KPICard
                  title="Lucro Real"
                  value={hasActiveContext ? filteredSnapshot.lucro_real : snapshot.lucro_real}
                  icon={TrendingUp}
                  variant="neutral"
                  tooltip="Recebido menos despesas pagas e retiradas do mês."
                  subtitle={hasActiveContext ? `Filtrado: ${activeContextLabel}` : monthLabel}
                />
              </div>
            </section>

            {/* 2️⃣ Ação Imediata + Diagnóstico */}
            <section className="mb-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <UpcomingDeadlines items={criticalDueDates} />
                {overviewVazio ? (
                  <SectionCard title="Visão Geral" subtitle="Entrou × Saiu neste mês">
                    <div className="flex items-center justify-center py-6 text-muted-foreground text-sm">
                      Sem entradas ou saídas neste mês.
                    </div>
                  </SectionCard>
                ) : (
                  <OverviewCard snapshot={snapshot} />
                )}
              </div>
            </section>

            {/* 3️⃣ Vencimentos Críticos + Projeção Futura */}
            <CriticalDueDates items={criticalDueDates} />

            {/* 4️⃣ Projeção Futura */}
            <section className="mb-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <FinancialProjection
                  snapshot={snapshotPrevisao}
                  monthLabel={monthLabel}
                  hasData={hasEntries}
                />
                <FinancialRisk risk={risk} />
              </div>
            </section>

            {/* 5️⃣ Informações Complementares */}
            <section className="mb-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <FinancialEvolutionChart
                  data={chartData}
                  activeContext={evolutionContext}
                  onContextChange={setEvolutionContext}
                  monthLabel={monthLabel}
                  semesterData={semesterData}
                  semesterLoading={false}
                />
                <DistributionChart
                  expensesByCategory={expensesByCategory}
                  monthLabel={monthLabel}
                />
              </div>
            </section>

            {/* Resumo & Calendário (menor destaque) */}
            <section className="mb-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <SectionCard title={`Resumo | ${monthLabel}`} className="border-border/60 shadow-none bg-card/80">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between py-2 border-b border-border/50">
                      <span className="text-sm text-muted-foreground">Total de atendimentos</span>
                      <span className="text-base font-semibold text-foreground">{dashboardCents.totalEntries}</span>
                    </div>
                    <div className="flex items-center justify-between py-2 border-b border-border/50">
                      <span className="text-sm text-muted-foreground">Ticket médio</span>
                      <span className="text-base font-semibold text-foreground">{formatBRL(dashboardCents.averageTicketCents)}</span>
                    </div>
                    <div className="flex items-center justify-between py-2 border-b border-border/50">
                      <span className="text-sm text-muted-foreground">Comissão recebida no mês</span>
                      <span className="text-base font-semibold text-foreground">
                        {formatBRL(comissao.receivedCents)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2 border-b border-border/50">
                      <span className="text-sm text-muted-foreground">Comissão a receber</span>
                      <span className="text-base font-semibold text-foreground">
                        {formatBRL(comissao.openCents)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2 border-b border-border/50">
                      <span className="text-sm text-muted-foreground">Sobra prevista do mês</span>
                      <span className="text-base font-semibold text-foreground">
                        {formatBRL(comissao.forecastLeftoverCents)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <span className="text-sm text-muted-foreground">Previsão de Saldo</span>
                      <span className="text-base font-semibold text-foreground">
                        {formatBRL(previsao.forecastCents)}
                      </span>
                    </div>
                  </div>
                </SectionCard>
                <MiniCalendar highlightDates={dueDates} />
              </div>
            </section>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
