// CaixaCertus — hook único da conta financeira (banco novo + motor único).
//
// Substitui os cálculos separados de useDashboard, useFinancialSnapshot,
// useLancamentos, useCobrancas, useClients e useProlabore: UMA busca,
// UM motor (./financeiro), todos os números derivados da mesma fonte.
// Valores primários em CENTAVOS (*Cents); objetos `compat*` entregam os
// mesmos campos em reais que as telas atuais consomem, para migração
// página por página sem reescrever layout.
//
// Destino na branch: src/lib/financeiro/useContaFinanceira.ts
// (imports abaixo já nesse caminho: @/integrations/supabase/client,
//  @/contexts/AuthContext — conferidos no código atual).

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import {
  centsToReais,
  clientTotals,
  commissionCentsOf,
  commissionReport,
  closingForecast,
  formatBRL,
  periodReport,
  reconcile,
  safeProlabore,
  scheduleState,
  type Payment,
  type Schedule,
} from './financeiro';

// As tabelas do banco novo ainda não estão em integrations/supabase/types.ts
// (gerado do banco antigo). Regerar os tipos do projeto caixacertus-novo e
// remover este cast. Até lá, acesso sem tipagem, só nestas tabelas.
const db = supabase as any;

export const CONTA_FINANCEIRA_KEY = 'conta-financeira';

// ---------- Linhas do banco novo (schema-banco-novo.sql) ----------
export interface AccountRow {
  id: string;
  owner_id: string;
  business_name: string;
  niche: string;
  opening_balance_cents: number;
  prolabore_percent: number;
  monthly_goal_cents: number | null;
  created_at: string;
}
export interface ClientRow {
  id: string; account_id: string; name: string;
  whatsapp: string | null; birthday: string | null;
  notes: string | null; status: string; created_at: string;
}
export interface EntryRow {
  id: string; account_id: string;
  kind: 'venda' | 'compra' | 'despesa';
  client_id: string | null; description: string | null;
  total_cents: number; cost_cents: number;
  // Comissão manual da venda (24/12/2026); null = não informada.
  commission_percent: number | null; commission_cents: number | null;
  date: string; cancelled: boolean; created_at: string;
}
export interface ScheduleRow {
  id: string; account_id: string; entry_id: string;
  number: number; installments_total: number; due_date: string;
  amount_cents: number; cancelled: boolean;
}
export interface PaymentRow {
  id: string; account_id: string; client_id: string | null;
  kind: 'recebimento' | 'pagamento' | 'retirada' | 'estorno';
  amount_cents: number; date: string; method: string | null;
  reverses_payment_id: string | null; created_at: string;
}
export interface AllocationRow {
  id: string; payment_id: string; schedule_id: string; amount_cents: number;
}
export interface ProductRow {
  id: string; account_id: string; name: string;
  kind: 'produto' | 'servico'; price_cents: number; cost_cents: number;
  resale_percent: number | null; active: boolean; created_at: string;
}

export type MemberRole = 'dono' | 'admin' | 'operador' | 'visualizador';
export interface ConvitePendente {
  id: string; account_id: string; role: MemberRole;
  invited_email: string; invited_at: string;
}

export interface ContaFinanceiraRaw {
  conta: AccountRow | null;
  // Papel de quem está logado nesta conta + convites esperando aceite
  // (convidado sem conta própria vai para /convite, não cria conta).
  papel: MemberRole | null;
  convitesPendentes: ConvitePendente[];
  clientes: ClientRow[];
  produtos: ProductRow[];
  lancamentos: EntryRow[];
  parcelas: ScheduleRow[];
  pagamentos: PaymentRow[];
  alocacoes: AllocationRow[];
}

function todayISO(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function monthBounds(month?: string): { start: string; end: string } {
  const base = month ? `${month}-01` : `${todayISO().slice(0, 7)}-01`;
  const [y, m] = base.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: base, end: `${base.slice(0, 8)}${String(last).padStart(2, '0')}` };
}

// Teto de tempo da leitura da conta: query travada (lock de auth,
// rede) NÃO pode virar "Carregando..." eterno — estoura em erro e a
// tela mostra "tentar de novo" (ProtectedRoute/App).
const FETCH_TIMEOUT_MS = 12000;
async function withFetchTimeout<T>(promise: Promise<T>): Promise<T> {
  let timeoutId: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error('Tempo esgotado ao carregar sua conta. Confira sua conexão e tente de novo.')),
          FETCH_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
  }
}

async function fetchContaInner(userId: string, email: string): Promise<ContaFinanceiraRaw> {
  // Conta resolvida por account_members: dono e colaborador ATIVO
  // trabalham na mesma conta (RLS can_read_account). Fallback
  // owner_id para conta criada antes do trigger de membro.
  const [membroRes, convitesRes] = await Promise.all([
    db.from('account_members').select('account_id, role')
      .eq('user_id', userId).eq('status', 'ativo')
      .order('created_at', { ascending: true }).limit(1).maybeSingle(),
    // RLS deixa o convidado ver o próprio convite pelo e-mail do login.
    email
      ? db.from('account_members')
          .select('id, account_id, role, invited_email, invited_at')
          .eq('status', 'convidado').ilike('invited_email', email)
          .order('invited_at', { ascending: true })
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (membroRes.error) throw membroRes.error;
  const convitesPendentes: ConvitePendente[] = convitesRes.error ? [] : (convitesRes.data ?? []);

  let conta: AccountRow | null = null;
  let papel: MemberRole | null = null;
  if (membroRes.data) {
    papel = membroRes.data.role as MemberRole;
    const { data, error } = await db
      .from('accounts').select('*').eq('id', membroRes.data.account_id).maybeSingle();
    if (error) throw error;
    conta = data;
  }
  if (!conta) {
    const { data, error: contaError } = await db
      .from('accounts').select('*').eq('owner_id', userId)
      .order('created_at', { ascending: true }).limit(1).maybeSingle();
    if (contaError) throw contaError;
    conta = data;
    if (conta) papel = 'dono';
  }
  if (!conta) {
    return { conta: null, papel: null, convitesPendentes, clientes: [], produtos: [], lancamentos: [], parcelas: [], pagamentos: [], alocacoes: [] };
  }
  const accountId = conta.id as string;
  const [clientes, produtos, lancamentos, parcelas, pagamentos] = await Promise.all([
    db.from('clients').select('*').eq('account_id', accountId).order('name'),
    db.from('products_services').select('*').eq('account_id', accountId).order('name'),
    db.from('entries').select('*').eq('account_id', accountId).order('date', { ascending: false }),
    db.from('entry_schedules').select('*').eq('account_id', accountId).order('due_date'),
    db.from('payments').select('*').eq('account_id', accountId).order('date', { ascending: false }),
  ]);
  for (const r of [clientes, produtos, lancamentos, parcelas, pagamentos]) {
    if (r.error) throw r.error;
  }
  const paymentIds = (pagamentos.data ?? []).map((p: PaymentRow) => p.id);
  const alocacoes = paymentIds.length
    ? await db.from('payment_allocations').select('*').in('payment_id', paymentIds)
    : { data: [], error: null };
  if (alocacoes.error) throw alocacoes.error;
  return {
    conta,
    papel,
    convitesPendentes,
    clientes: clientes.data ?? [],
    produtos: produtos.data ?? [],
    lancamentos: lancamentos.data ?? [],
    parcelas: parcelas.data ?? [],
    pagamentos: pagamentos.data ?? [],
    alocacoes: alocacoes.data ?? [],
  };
}

function fetchConta(userId: string, email: string): Promise<ContaFinanceiraRaw> {
  return withFetchTimeout(fetchContaInner(userId, email));
}

/**
 * @param month mês de referência 'yyyy-MM' (padrão: mês atual), mesmo
 *              parâmetro que useDashboard(selectedMonth) já recebe.
 */
export function useContaFinanceira(month?: string) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: [CONTA_FINANCEIRA_KEY, user?.id],
    queryFn: () => fetchConta(user!.id, user!.email ?? ''),
    enabled: !!user?.id,
    // Retry curto: padrão (3x com backoff) segurava o spinner por
    // muito tempo em erro de rede/RLS. 1 retry e erro visível.
    retry: 1,
    retryDelay: 1000,
  });

  const derived = useMemo(() => {
    const raw: ContaFinanceiraRaw = query.data ?? {
      conta: null, papel: null, convitesPendentes: [], clientes: [], produtos: [], lancamentos: [],
      parcelas: [], pagamentos: [], alocacoes: [],
    };
    const today = todayISO();
    const { start: monthStart, end: monthEnd } = monthBounds(month);

    const entryById = new Map(raw.lancamentos.map((e) => [e.id, e]));
    const clientById = new Map(raw.clientes.map((c) => [c.id, c]));

    const toSchedule = (row: ScheduleRow): Schedule => ({
      id: row.id, saleId: row.entry_id, number: row.number,
      installmentsTotal: row.installments_total, dueDate: row.due_date,
      amountCents: Number(row.amount_cents), cancelled: row.cancelled,
    });
    const allocationsByPayment = new Map<string, AllocationRow[]>();
    for (const a of raw.alocacoes) {
      const list = allocationsByPayment.get(a.payment_id) ?? [];
      list.push(a);
      allocationsByPayment.set(a.payment_id, list);
    }
    const toPayment = (row: PaymentRow): Payment => ({
      id: row.id, amountCents: Number(row.amount_cents), date: row.date,
      method: row.method ?? 'pix', clientId: row.client_id, kind: row.kind,
      reversesPaymentId: row.reverses_payment_id,
      allocations: (allocationsByPayment.get(row.id) ?? []).map((a) => ({
        scheduleId: a.schedule_id, amountCents: Number(a.amount_cents),
      })),
    });

    const vendas = raw.lancamentos.filter((e) => e.kind === 'venda');
    const compras = raw.lancamentos.filter((e) => e.kind === 'compra');
    const despesas = raw.lancamentos.filter((e) => e.kind === 'despesa');
    const receivableSchedules = raw.parcelas
      .filter((p) => entryById.get(p.entry_id)?.kind === 'venda').map(toSchedule);
    const payableSchedules = raw.parcelas
      .filter((p) => entryById.get(p.entry_id)?.kind !== 'venda').map(toSchedule);

    const allPayments = raw.pagamentos.map(toPayment);
    // Estorno entra na visão do pagamento que ele espelha (alocações).
    const scheduleKind = new Map(raw.parcelas.map((p) => [p.id, entryById.get(p.entry_id)?.kind]));
    const isReceivablePayment = (p: Payment) =>
      p.kind === 'recebimento' ||
      (p.kind === 'estorno' && p.allocations.some((a) => scheduleKind.get(a.scheduleId) === 'venda'));
    const recebimentos = allPayments.filter(isReceivablePayment);
    const pagamentosDespesa = allPayments.filter(
      (p) => p.kind === 'pagamento' || (p.kind === 'estorno' && !isReceivablePayment(p)),
    );
    const retiradas = allPayments.filter((p) => p.kind === 'retirada');

    const saleLike = (e: EntryRow) => ({
      id: e.id, clientId: e.client_id, totalCents: Number(e.total_cents),
      costCents: Number(e.cost_cents), date: e.date, cancelled: e.cancelled,
      commissionPercent: e.commission_percent != null ? Number(e.commission_percent) : null,
      commissionCents: e.commission_cents != null ? Number(e.commission_cents) : null,
    });

    // Relatório do mês + acumulado aberto (vencido NUNCA some em mês zerado)
    const relatorio = periodReport({
      sales: vendas.map(saleLike),
      purchases: [...compras, ...despesas].map(saleLike),
      receivableSchedules, payableSchedules,
      payments: recebimentos, expensePayments: pagamentosDespesa,
      withdrawals: retiradas, start: monthStart, end: monthEnd, today,
    });
    const previsao = closingForecast({
      receivedCents: relatorio.caixa.receivedCents,
      receivableSchedules, payments: recebimentos,
      paidCents: relatorio.caixa.paidCents,
      payableSchedules, expensePayments: pagamentosDespesa,
      monthStart, monthEnd, today,
    });
    const prolaboreBase = safeProlabore({
      cashInCents: relatorio.caixa.receivedCents,
      cashOutCents: relatorio.caixa.paidCents,
      withdrawalsCents: relatorio.caixa.withdrawnCents,
      payableSchedules, expensePayments: pagamentosDespesa, today,
      percent: raw.conta?.prolabore_percent ?? 40,
    });
    // Comissão manual (24/12/2026): sobre o RECEBIDO, proporcional ao
    // pago — nunca sobre o vendido, para não inflar o pró-labore.
    // Inclui a receber (parcelas abertas) e a sobra prevista do mês:
    // comissão total do período − contas do período.
    const comissao = commissionReport({
      sales: vendas.map(saleLike),
      receivableSchedules, payments: recebimentos,
      payableSchedules, expensePayments: pagamentosDespesa,
      start: monthStart, end: monthEnd,
    });
    // Quando existe comissão informada, o sugerido não passa da
    // comissão já recebida no mês (o ganho real dela): tirar além
    // disso é tirar do dinheiro das contas/produtos. Sem comissão
    // informada, comportamento anterior intacto.
    const prolabore = comissao.hasCommission
      ? {
          ...prolaboreBase,
          suggestedCents: Math.min(
            prolaboreBase.suggestedCents,
            Math.max(0, comissao.receivedCents - relatorio.caixa.withdrawnCents),
          ),
          commissionCapped: true,
        }
      : { ...prolaboreBase, commissionCapped: false };
    const conferencia = reconcile({
      openingBalanceCents: Number(raw.conta?.opening_balance_cents ?? 0),
      movements: [
        ...recebimentos.map((p) => ({ ...p, amountCents: p.amountCents })),
        ...pagamentosDespesa.map((p) => ({ ...p, amountCents: -p.amountCents })),
        ...retiradas.map((p) => ({ ...p, amountCents: -p.amountCents })),
      ],
    });

    // Parcelas com estado derivado (uma parcela = um estado só)
    const parcelasReceber = receivableSchedules.map((schedule) => {
      const entry = entryById.get(schedule.saleId);
      return {
        schedule, entry,
        clientName: entry?.client_id ? clientById.get(entry.client_id)?.name ?? '' : '',
        clientPhone: entry?.client_id ? clientById.get(entry.client_id)?.whatsapp ?? '' : '',
        ...scheduleState(schedule, recebimentos, today),
      };
    });
    const parcelasPagar = payableSchedules.map((schedule) => ({
      schedule, entry: entryById.get(schedule.saleId),
      ...scheduleState(schedule, pagamentosDespesa, today),
    }));

    // Lançamentos consolidados (mesmos campos de LancamentoConsolidado,
    // em centavos; status_geral derivado, sem grupo duplicado)
    const lancamentosConsolidados = raw.lancamentos
      .filter((e) => !e.cancelled)
      .map((entry) => {
        const doEntry = (entry.kind === 'venda' ? parcelasReceber : parcelasPagar)
          .filter((p) => p.schedule.saleId === entry.id);
        const totalPago = doEntry.reduce((s, p) => s + p.paidCents, 0);
        const totalPendente = doEntry.reduce((s, p) => s + p.openCents, 0);
        const totalAtrasado = doEntry.filter((p) => p.overdue).reduce((s, p) => s + p.openCents, 0);
        const abertas = doEntry.filter((p) => p.openCents > 0)
          .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate));
        const statusGeral = totalPendente <= 0 ? 'PAGO'
          : totalAtrasado > 0 ? 'ATRASADO'
          : totalPago > 0 ? 'PARCIAL' : 'PENDENTE';
        return {
          id_master: entry.id,
          account_id: entry.account_id,
          kind: entry.kind,
          nome_cliente: entry.client_id ? clientById.get(entry.client_id)?.name ?? 'Cliente não informado' : 'Cliente não informado',
          description: entry.description,
          data_venda: entry.date,
          total_original_cents: Number(entry.total_cents),
          total_pago_cents: totalPago,
          total_pendente_cents: totalPendente,
          total_atrasado_cents: totalAtrasado,
          proximo_vencimento: abertas[0]?.schedule.dueDate ?? null,
          qtd_parcelas_total: doEntry.length,
          qtd_parcelas_pagas: doEntry.filter((p) => p.status === 'paga').length,
          qtd_parcelas_pendentes: abertas.length,
          status_geral: statusGeral,
          commission_percent: entry.commission_percent,
          commission_cents: entry.kind === 'venda' ? commissionCentsOf(saleLike(entry)) : 0,
          parcelas: doEntry,
        };
      });

    // Cobranças: parcela aberta de venda (campos de Receivable, em centavos)
    const cobrancas = parcelasReceber
      .filter((p) => p.openCents > 0)
      .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate))
      .map((p) => ({
        id: p.schedule.id,
        entryId: p.schedule.saleId,
        clientName: p.clientName,
        clientPhone: p.clientPhone,
        productName: p.entry?.description ?? '',
        installmentCurrent: p.schedule.number,
        installmentsTotal: p.schedule.installmentsTotal,
        totalAmountCents: p.schedule.amountCents,
        paidAmountCents: p.paidCents,
        openAmountCents: p.openCents,
        dueDate: p.schedule.dueDate,
        daysOverdue: p.daysOverdue,
        status: p.overdue ? 'atrasado' as const : p.status === 'parcial' ? 'parcial' as const : 'em_dia' as const,
      }));

    // Clientes: total pago vem dos pagamentos (clientTotals), duplicado sinalizado
    const totals = clientTotals({
      clients: raw.clientes, sales: vendas.map(saleLike),
      payments: recebimentos, receivableSchedules, today,
    });
    const totalByClientId = new Map<string, (typeof totals)[number]>();
    for (const t of totals) for (const id of t.clientIds) totalByClientId.set(id, t);
    const clientesComStats = raw.clientes.map((c) => {
      const t = totalByClientId.get(c.id);
      return {
        ...c,
        phone: c.whatsapp, // compat: telas atuais leem client.phone
        totalPaidCents: t?.paidCents ?? 0,
        totalSoldCents: t?.soldCents ?? 0,
        totalOpenCents: t?.openCents ?? 0,
        totalOverdueCents: t?.overdueCents ?? 0,
        duplicated: t?.duplicated ?? false,
        totalEntries: vendas.filter((v) => v.client_id === c.id && !v.cancelled).length,
      };
    });

    const vendasMes = vendas.filter((v) => !v.cancelled && v.date >= monthStart && v.date <= monthEnd);
    const dashboardCents = {
      receivedCents: relatorio.caixa.receivedCents,
      pendingCents: relatorio.aberto.receivable.totalCents,
      expensesCents: relatorio.caixa.paidCents,
      profitCents: relatorio.competencia.marginCents,
      averageTicketCents: vendasMes.length
        ? Math.round(relatorio.competencia.soldCents / vendasMes.length) : 0,
      totalEntries: vendasMes.length,
      upcomingValueCents: relatorio.aberto.receivable.upcomingCents,
      upcomingCount: relatorio.aberto.receivable.count - relatorio.aberto.receivable.overdueCount,
      overdueValueCents: relatorio.aberto.receivable.overdueCents,
      overdueCount: relatorio.aberto.receivable.overdueCount,
      globalPendingCents: relatorio.aberto.receivable.totalCents,
      globalOverdueCents: relatorio.aberto.receivable.overdueCents,
      forecastCents: previsao.forecastCents,
      commissionReceivedCents: comissao.receivedCents,
      commissionOpenCents: comissao.openCents,
      commissionDueInPeriodCents: comissao.dueInPeriodCents,
      commissionForecastLeftoverCents: comissao.forecastLeftoverCents,
    };

    return {
      raw, today, monthStart, monthEnd,
      // Convidado esperando aceite NÃO cria conta própria: o gate
      // manda para /convite antes do primeiro acesso.
      precisaCriarConta: !raw.conta && raw.convitesPendentes.length === 0,
      temConvitePendente: !raw.conta && raw.convitesPendentes.length > 0,
      papel: raw.papel,
      canWrite: raw.papel !== 'visualizador',
      canManageTeam: raw.papel === 'dono' || raw.papel === 'admin',
      relatorio, previsao, prolabore, conferencia, comissao,
      dashboardCents, lancamentosConsolidados, cobrancas,
      clientesComStats, parcelasReceber, parcelasPagar,
      // ---- Compatibilidade em reais (interfaces atuais das telas) ----
      compatDashboardMetrics: {
        received: centsToReais(dashboardCents.receivedCents),
        pending: centsToReais(dashboardCents.pendingCents),
        expenses: centsToReais(dashboardCents.expensesCents),
        profit: centsToReais(dashboardCents.profitCents),
        averageTicket: centsToReais(dashboardCents.averageTicketCents),
        totalEntries: dashboardCents.totalEntries,
        upcomingValue: centsToReais(dashboardCents.upcomingValueCents),
        upcomingCount: dashboardCents.upcomingCount,
        overdueValue: centsToReais(dashboardCents.overdueValueCents),
        overdueCount: dashboardCents.overdueCount,
        globalPending: centsToReais(dashboardCents.globalPendingCents),
        globalNext30Days: centsToReais(dashboardCents.upcomingValueCents),
        globalOverdue: centsToReais(dashboardCents.globalOverdueCents),
      },
      compatSnapshot: {
        recebido: centsToReais(relatorio.caixa.receivedCents),
        a_receber: centsToReais(relatorio.aberto.receivable.upcomingCents),
        em_atraso: centsToReais(relatorio.aberto.receivable.overdueCents),
        despesas_pagas: centsToReais(relatorio.caixa.paidCents),
        despesas_a_vencer: centsToReais(relatorio.aberto.payable.upcomingCents),
        despesas_em_atraso: centsToReais(relatorio.aberto.payable.overdueCents),
        lucro_real: centsToReais(relatorio.caixa.balanceCents),
        total_entradas: centsToReais(relatorio.caixa.receivedCents),
        total_saidas: centsToReais(relatorio.caixa.paidCents + relatorio.caixa.withdrawnCents),
        total_atendimentos: vendasMes.length,
        ticket_medio: centsToReais(dashboardCents.averageTicketCents),
      },
      compatProlabore: {
        // Antes: competência sem filtro de status (bug). Agora: caixa seguro.
        profit_m: centsToReais(prolabore.availableCents),
        recommended_prolabore: centsToReais(prolabore.suggestedCents),
      },
    };
  }, [query.data, month]);

  return {
    ...derived,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    formatBRL,
  };
}
