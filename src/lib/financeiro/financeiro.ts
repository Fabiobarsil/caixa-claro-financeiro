// CaixaCertus — núcleo financeiro único (versão TypeScript do motor
// testado em financeiro.mjs, 13 testes em financeiro.test.mjs).
// Regras-mãe (auditoria de 22/12/2026):
// 1. Dinheiro é sempre centavos inteiros. Nada de decimal solto.
// 2. Competência, aberto e caixa são três visões separadas; nenhum total
//    soma visões diferentes.
// 3. Pagamento é UM movimento alocado às parcelas; nunca gravar valor pago
//    duplicado em cada parcela (bug da quitação em lote).
// 4. Status é derivado dos pagamentos; "atrasada" é condição, não grupo.
// 5. Todo total devolve a lista que o compõe (clicável até a origem).

export interface Schedule {
  id: string;
  saleId: string;
  number: number;
  installmentsTotal: number;
  dueDate: string; // yyyy-MM-dd
  amountCents: number;
  cancelled: boolean;
}

export interface Allocation {
  scheduleId: string;
  amountCents: number;
}

export interface Payment {
  id: string;
  amountCents: number; // negativo somente em estorno
  date: string;
  method: string;
  clientId: string | null;
  kind: 'recebimento' | 'pagamento' | 'retirada' | 'estorno';
  reversesPaymentId?: string | null;
  allocations: Allocation[];
}

export interface SaleLike {
  id: string;
  clientId: string | null;
  totalCents: number;
  costCents?: number;
  date: string;
  cancelled?: boolean;
  // Comissão manual da venda (24/12/2026): R$ manual vence o %.
  commissionPercent?: number | null;
  commissionCents?: number | null;
}

export type ScheduleStatus = 'em_aberto' | 'parcial' | 'paga' | 'cancelada';

export interface ScheduleState {
  status: ScheduleStatus;
  paidCents: number;
  openCents: number;
  overdue: boolean;
  daysOverdue: number;
}

export function toCents(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'string') {
    const clean = value.replace(/[R$\s]/g, '');
    const normalized = clean.includes(',')
      ? clean.replace(/\./g, '').replace(',', '.')
      : clean;
    const num = Number(normalized);
    if (!Number.isFinite(num)) throw new Error(`Valor inválido: ${value}`);
    return Math.round(num * 100);
  }
  const num = Number(value);
  if (!Number.isFinite(num)) throw new Error(`Valor inválido: ${value}`);
  return Math.round(num * 100);
}

export function formatBRL(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const reais = Math.floor(abs / 100).toLocaleString('pt-BR');
  const cent = String(abs % 100).padStart(2, '0');
  return `${sign}R$ ${reais},${cent}`;
}

/** Centavos -> reais (só para compatibilidade com telas antigas). */
export function centsToReais(cents: number): number {
  return Math.round(cents) / 100;
}

// Resto de centavos 1 a 1 nas primeiras parcelas: 18990/4 -> [4748,4748,4747,4747]
export function splitInstallments(totalCents: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 1) throw new Error('Quantidade de parcelas inválida');
  const base = Math.floor(totalCents / count);
  const remainder = totalCents - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
}

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

export function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day)).toISOString().slice(0, 10);
}

export interface CreateSchedulesInput {
  saleId: string;
  totalCents: number;
  installments?: number;
  firstDueDate: string;
  intervalDays?: number;
  monthly?: boolean;
}

export function createSchedules({
  saleId, totalCents, installments = 1, firstDueDate, intervalDays = 30, monthly = true,
}: CreateSchedulesInput): Schedule[] {
  const amounts = splitInstallments(totalCents, installments);
  return amounts.map((amountCents, i) => ({
    id: `${saleId}-p${i + 1}`,
    saleId,
    number: i + 1,
    installmentsTotal: installments,
    dueDate: monthly ? addMonths(firstDueDate, i) : addDays(firstDueDate, i * intervalDays),
    amountCents,
    cancelled: false,
  }));
}

export function paidCentsOf(scheduleId: string, payments: Payment[]): number {
  return payments.reduce((sum, payment) => {
    const alloc = (payment.allocations || []).find((a) => a.scheduleId === scheduleId);
    return sum + (alloc ? alloc.amountCents : 0);
  }, 0);
}

export function scheduleState(schedule: Schedule, payments: Payment[], today: string): ScheduleState {
  if (schedule.cancelled) return { status: 'cancelada', paidCents: 0, openCents: 0, overdue: false, daysOverdue: 0 };
  const paidCents = paidCentsOf(schedule.id, payments);
  const openCents = schedule.amountCents - paidCents;
  const status: ScheduleStatus = openCents <= 0 ? 'paga' : paidCents > 0 ? 'parcial' : 'em_aberto';
  const overdue = openCents > 0 && schedule.dueDate < today;
  const daysOverdue = overdue
    ? Math.round((Date.parse(today) - Date.parse(schedule.dueDate)) / 86400000)
    : 0;
  return { status, paidCents, openCents: Math.max(0, openCents), overdue, daysOverdue };
}

export interface ApplyPaymentInput {
  id: string;
  amountCents: number;
  date: string;
  method?: string;
  clientId?: string | null;
  kind?: 'recebimento' | 'pagamento';
}

// UM pagamento alocado às parcelas mais antigas primeiro. Sobra vira
// crédito visível do cliente, nunca some dentro de uma parcela.
export function applyPayment(
  { id, amountCents, date, method = 'pix', clientId = null, kind = 'recebimento' }: ApplyPaymentInput,
  schedules: Schedule[],
  payments: Payment[],
): { payment: Payment; creditCents: number } {
  if (amountCents <= 0) throw new Error('Pagamento precisa ser maior que zero');
  const open = schedules
    .filter((s) => !s.cancelled)
    .map((s) => ({ schedule: s, ...scheduleState(s, payments, date) }))
    .filter((s) => s.openCents > 0)
    .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate) || a.schedule.number - b.schedule.number);

  let remaining = amountCents;
  const allocations: Allocation[] = [];
  for (const item of open) {
    if (remaining <= 0) break;
    const allocated = Math.min(remaining, item.openCents);
    allocations.push({ scheduleId: item.schedule.id, amountCents: allocated });
    remaining -= allocated;
  }
  return {
    payment: { id, amountCents, date, method, clientId, allocations, kind },
    creditCents: remaining,
  };
}

export function reversePayment(payment: Payment, { id, date }: { id: string; date: string }): Payment {
  return {
    id,
    amountCents: -payment.amountCents,
    date,
    method: payment.method,
    clientId: payment.clientId,
    kind: 'estorno',
    reversesPaymentId: payment.id,
    allocations: (payment.allocations || []).map((a) => ({ scheduleId: a.scheduleId, amountCents: -a.amountCents })),
  };
}

const inPeriod = (date: string, start?: string, end?: string) =>
  (!start || date >= start) && (!end || date <= end);

export interface OpenSummary {
  totalCents: number;
  overdueCents: number;
  upcomingCents: number;
  count: number;
  overdueCount: number;
  items: Array<{ schedule: Schedule } & ScheduleState>;
}

export interface PeriodReportInput {
  sales?: SaleLike[];
  purchases?: SaleLike[];
  receivableSchedules?: Schedule[];
  payableSchedules?: Schedule[];
  payments?: Payment[];
  expensePayments?: Payment[];
  withdrawals?: Payment[];
  start?: string;
  end?: string;
  today: string;
}

export function periodReport({
  sales = [], purchases = [], receivableSchedules = [], payableSchedules = [],
  payments = [], expensePayments = [], withdrawals = [], start, end, today,
}: PeriodReportInput) {
  const salesIn = sales.filter((s) => inPeriod(s.date, start, end) && !s.cancelled);
  const purchasesIn = purchases.filter((p) => inPeriod(p.date, start, end) && !p.cancelled);
  const receivedIn = payments.filter((p) => inPeriod(p.date, start, end));
  const paidOutIn = expensePayments.filter((p) => inPeriod(p.date, start, end));
  const withdrawalsIn = withdrawals.filter((w) => inPeriod(w.date, start, end));

  const openSummary = (schedules: Schedule[], pays: Payment[]): OpenSummary => {
    const items = schedules
      .map((s) => ({ schedule: s, ...scheduleState(s, pays, today) }))
      .filter((s) => s.openCents > 0);
    const overdueItems = items.filter((s) => s.overdue);
    const upcomingItems = items.filter((s) => !s.overdue);
    return {
      totalCents: items.reduce((sum, s) => sum + s.openCents, 0),
      overdueCents: overdueItems.reduce((sum, s) => sum + s.openCents, 0),
      upcomingCents: upcomingItems.reduce((sum, s) => sum + s.openCents, 0),
      count: items.length,
      overdueCount: overdueItems.length,
      items,
    };
  };

  const soldCents = salesIn.reduce((sum, s) => sum + s.totalCents, 0);
  const costCents = salesIn.reduce((sum, s) => sum + (s.costCents || 0), 0);
  const receivedCents = receivedIn.reduce((sum, p) => sum + p.amountCents, 0);
  const paidCents = paidOutIn.reduce((sum, p) => sum + p.amountCents, 0);
  const withdrawnCents = withdrawalsIn.reduce((sum, w) => sum + w.amountCents, 0);

  return {
    competencia: {
      soldCents,
      costCents,
      marginCents: soldCents - costCents,
      purchasedCents: purchasesIn.reduce((sum, p) => sum + p.totalCents, 0),
      sales: salesIn,
    },
    caixa: {
      receivedCents,
      paidCents,
      withdrawnCents,
      balanceCents: receivedCents - paidCents - withdrawnCents,
      received: receivedIn,
      paid: paidOutIn,
      withdrawals: withdrawalsIn,
    },
    aberto: {
      receivable: openSummary(receivableSchedules, payments),
      payable: openSummary(payableSchedules, expensePayments),
    },
  };
}

export type PeriodReport = ReturnType<typeof periodReport>;

export interface Movement {
  amountCents: number;
  [key: string]: unknown;
}

export function reconcile({
  openingBalanceCents = 0, movements = [], reportedBalanceCents = null,
}: {
  openingBalanceCents?: number;
  movements?: Movement[];
  reportedBalanceCents?: number | null;
}) {
  const inCents = movements.filter((m) => m.amountCents > 0).reduce((s, m) => s + m.amountCents, 0);
  const outCents = movements.filter((m) => m.amountCents < 0).reduce((s, m) => s - m.amountCents, 0);
  const expectedBalanceCents = openingBalanceCents + inCents - outCents;
  return {
    openingBalanceCents,
    inCents,
    outCents,
    expectedBalanceCents,
    reportedBalanceCents,
    differenceCents: reportedBalanceCents === null ? null : reportedBalanceCents - expectedBalanceCents,
    movements,
  };
}

export function normalizeName(name: string | null | undefined): string {
  return String(name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

export interface ClientTotal {
  name: string;
  clientIds: string[];
  soldCents: number;
  paidCents: number;
  openCents: number;
  overdueCents: number;
  duplicated: boolean;
}

export function clientTotals({
  clients = [], sales = [], payments = [], receivableSchedules = [], today,
}: {
  clients?: Array<{ id: string; name: string }>;
  sales?: SaleLike[];
  payments?: Payment[];
  receivableSchedules?: Schedule[];
  today: string;
}): ClientTotal[] {
  const byKey = new Map<string, Omit<ClientTotal, 'duplicated'>>();
  for (const client of clients) {
    const key = normalizeName(client.name);
    if (!byKey.has(key)) {
      byKey.set(key, { name: client.name, clientIds: [], soldCents: 0, paidCents: 0, openCents: 0, overdueCents: 0 });
    }
    byKey.get(key)!.clientIds.push(client.id);
  }
  const keyOfClient = (id: string | null | undefined) => {
    const client = clients.find((c) => c.id === id);
    return client ? normalizeName(client.name) : null;
  };
  for (const sale of sales.filter((s) => !s.cancelled)) {
    const key = keyOfClient(sale.clientId);
    if (key && byKey.has(key)) byKey.get(key)!.soldCents += sale.totalCents;
  }
  for (const payment of payments) {
    const key = keyOfClient(payment.clientId);
    if (key && byKey.has(key)) byKey.get(key)!.paidCents += payment.amountCents;
  }
  const saleClient = new Map(sales.map((s) => [s.id, s.clientId]));
  for (const schedule of receivableSchedules) {
    const state = scheduleState(schedule, payments, today);
    const key = keyOfClient(saleClient.get(schedule.saleId));
    if (key && byKey.has(key) && state.openCents > 0) {
      byKey.get(key)!.openCents += state.openCents;
      if (state.overdue) byKey.get(key)!.overdueCents += state.openCents;
    }
  }
  return [...byKey.values()].map((c) => ({ ...c, duplicated: c.clientIds.length > 1 }));
}

// Só dinheiro que ENTROU, menos reserva a pagar (vencidas + próximos dias),
// menos retiradas. Venda não recebida nunca entra (bug antigo do pró-labore).
export function safeProlabore({
  cashInCents, cashOutCents = 0, withdrawalsCents = 0,
  payableSchedules = [], expensePayments = [], today, reserveDays = 7, percent = 40,
}: {
  cashInCents: number;
  cashOutCents?: number;
  withdrawalsCents?: number;
  payableSchedules?: Schedule[];
  expensePayments?: Payment[];
  today: string;
  reserveDays?: number;
  percent?: number;
}) {
  const reserveLimit = addDays(today, reserveDays);
  const reserveCents = payableSchedules
    .map((s) => ({ schedule: s, ...scheduleState(s, expensePayments, today) }))
    .filter((s) => s.openCents > 0 && s.schedule.dueDate <= reserveLimit)
    .reduce((sum, s) => sum + s.openCents, 0);
  const availableCents = cashInCents - cashOutCents - withdrawalsCents - reserveCents;
  const suggestedCents = Math.max(0, Math.floor((availableCents * percent) / 100));
  return { availableCents, reserveCents, suggestedCents, percent };
}

export function closingForecast({
  receivedCents, receivableSchedules = [], payments = [], paidCents,
  payableSchedules = [], expensePayments = [], monthStart, monthEnd, today,
}: {
  receivedCents: number;
  receivableSchedules?: Schedule[];
  payments?: Payment[];
  paidCents: number;
  payableSchedules?: Schedule[];
  expensePayments?: Payment[];
  monthStart: string;
  monthEnd: string;
  today: string;
}) {
  const dueInMonth = (schedules: Schedule[], pays: Payment[]) =>
    schedules
      .filter((s) => inPeriod(s.dueDate, monthStart, monthEnd))
      .map((s) => scheduleState(s, pays, today))
      .reduce((sum, s) => sum + s.openCents, 0);
  const receivableDueCents = dueInMonth(receivableSchedules, payments);
  const payableDueCents = dueInMonth(payableSchedules, expensePayments);
  return {
    receivedCents,
    receivableDueCents,
    paidCents,
    payableDueCents,
    forecastCents: receivedCents + receivableDueCents - paidCents - payableDueCents,
  };
}

// ---------------------------------------------------------------------
// Comissão manual por venda (Fabio, 24/12/2026)
// ---------------------------------------------------------------------
// A comissão varia por empresa e por venda: é preenchida À MÃO no
// lançamento, nunca presumida de um percentual fixo da conta.
//   commissionCents (R$ manual) preenchido -> vence sempre.
//   só commissionPercent (%) preenchido    -> app calcula sobre o total.
//   nenhum dos dois                        -> sem comissão (0).
//
// REGRA DE LEITURA (relatório/dashboard/pró-labore): comissão conta
// sobre o RECEBIDO, proporcional ao que o cliente já pagou — nunca
// sobre o vendido. Venda parcelada de R$ 400 com comissão de R$ 120 e
// 1ª parcela de R$ 100 paga = R$ 30 de comissão recebida, não R$ 120.
// Assim a comissão não infla o pró-labore com dinheiro que ainda não
// entrou. Estorno reduz a comissão recebida na mesma proporção.

export interface CommissionFields {
  commissionPercent?: number | null;
  commissionCents?: number | null;
}

/** Comissão total da venda em centavos (manual em R$ vence o %). */
export function commissionCentsOf(
  sale: Pick<SaleLike, 'totalCents'> & CommissionFields,
): number {
  if (sale.commissionCents !== null && sale.commissionCents !== undefined) {
    return Math.max(0, Math.round(sale.commissionCents));
  }
  if (sale.commissionPercent !== null && sale.commissionPercent !== undefined) {
    return Math.max(0, Math.round((sale.totalCents * sale.commissionPercent) / 100));
  }
  return 0;
}

/** A venda tem comissão informada (manual em R$ ou em %)? */
export function hasCommission(sale: CommissionFields): boolean {
  return sale.commissionCents != null || sale.commissionPercent != null;
}

export interface CommissionItem {
  saleId: string;
  clientId: string | null;
  date: string;
  totalCents: number;
  /** Comissão total da venda (manual vence %). */
  commissionCents: number;
  /** Quanto da venda já foi pago pelo cliente (alocações, com estorno). */
  paidCents: number;
  /** Comissão proporcional ao pago acumulado (todas as datas). */
  receivedCents: number;
  /** Comissão proporcional ao pago DENTRO do período. */
  receivedInPeriodCents: number;
  /** Comissão ainda a receber (total − recebido acumulado). */
  openCents: number;
}

/**
 * Comissão do período, proporcional ao recebido.
 * Arredondamento cumulativo por venda: recebido = round(comissão ×
 * pagoAcumulado / total). Quando a venda quita, a soma fecha EXATA na
 * comissão total (sem sobrar/faltar centavo entre meses).
 */
export function commissionReport({
  sales = [], receivableSchedules = [], payments = [],
  payableSchedules = [], expensePayments = [], start, end,
}: {
  sales?: Array<SaleLike & CommissionFields>;
  receivableSchedules?: Schedule[];
  payments?: Payment[];
  payableSchedules?: Schedule[];
  expensePayments?: Payment[];
  start?: string;
  end?: string;
}) {
  const scheduleSale = new Map(receivableSchedules.map((s) => [s.id, s.saleId]));

  // Pago acumulado por venda: até o fim do período e antes do período.
  const paidUntil = (limit?: string, exclusive = false) => {
    const bySale = new Map<string, number>();
    for (const payment of payments) {
      if (limit && (exclusive ? payment.date >= limit : payment.date > limit)) continue;
      for (const alloc of payment.allocations || []) {
        const saleId = scheduleSale.get(alloc.scheduleId);
        if (!saleId) continue;
        bySale.set(saleId, (bySale.get(saleId) ?? 0) + alloc.amountCents);
      }
    }
    return bySale;
  };
  const paidAll = paidUntil();
  const paidUntilEnd = paidUntil(end);
  const paidBeforeStart = paidUntil(start, true);

  const proportional = (commission: number, paid: number, total: number) =>
    total > 0 ? Math.round((commission * Math.min(Math.max(paid, 0), total)) / total) : 0;

  const items: CommissionItem[] = sales
    .filter((s) => !s.cancelled && hasCommission(s))
    .map((sale) => {
      const commission = commissionCentsOf(sale);
      const paidCents = paidAll.get(sale.id) ?? 0;
      const receivedCents = proportional(commission, paidCents, sale.totalCents);
      const receivedInPeriodCents =
        proportional(commission, paidUntilEnd.get(sale.id) ?? 0, sale.totalCents) -
        proportional(commission, paidBeforeStart.get(sale.id) ?? 0, sale.totalCents);
      return {
        saleId: sale.id,
        clientId: sale.clientId,
        date: sale.date,
        totalCents: sale.totalCents,
        commissionCents: commission,
        paidCents,
        receivedCents,
        receivedInPeriodCents,
        openCents: commission - receivedCents,
      };
    });

  // Comissão a receber das parcelas ABERTAS que vencem no período:
  // proporcional ao saldo aberto dessas parcelas (se o cliente pagar
  // no vencimento, é isso que entra de comissão até o fim do período).
  const openDueBySale = new Map<string, number>();
  for (const schedule of receivableSchedules) {
    if (!inPeriod(schedule.dueDate, start, end)) continue;
    const state = scheduleState(schedule, payments, end ?? schedule.dueDate);
    if (state.openCents <= 0) continue;
    openDueBySale.set(schedule.saleId, (openDueBySale.get(schedule.saleId) ?? 0) + state.openCents);
  }
  const dueInPeriodCents = items.reduce((sum, i) => {
    const openDue = openDueBySale.get(i.saleId) ?? 0;
    if (!openDue) return sum;
    return sum
      + proportional(i.commissionCents, i.paidCents + openDue, i.totalCents)
      - proportional(i.commissionCents, i.paidCents, i.totalCents);
  }, 0);

  // Contas do período: já pagas no período + abertas que vencem nele.
  const paidInPeriodCents = expensePayments
    .filter((p) => inPeriod(p.date, start, end))
    .reduce((sum, p) => sum + p.amountCents, 0);
  const payableDueInPeriodCents = payableSchedules
    .filter((sch) => inPeriod(sch.dueDate, start, end))
    .reduce((sum, sch) => sum + scheduleState(sch, expensePayments, end ?? sch.dueDate).openCents, 0);
  const billsInPeriodCents = paidInPeriodCents + payableDueInPeriodCents;

  const salesInPeriod = items.filter((i) => inPeriod(i.date, start, end));
  const receivedInPeriodCents = items.reduce((s, i) => s + i.receivedInPeriodCents, 0);
  // Comissão total do período = já recebida nele + a receber das
  // parcelas que vencem nele. Sobra prevista = isso − contas do
  // período (pagas + a pagar que vencem nele): "quanto vai sobrar".
  const totalInPeriodCents = receivedInPeriodCents + dueInPeriodCents;
  return {
    /** Comissão a receber das parcelas abertas que vencem no período. */
    dueInPeriodCents,
    /** Comissão total do período: recebida + a receber que vence nele. */
    totalInPeriodCents,
    /** Contas do período: pagas nele + a pagar abertas que vencem nele. */
    billsInPeriodCents,
    /** Sobra prevista do período: comissão total do período − contas. */
    forecastLeftoverCents: totalInPeriodCents - billsInPeriodCents,
    /** Comissão das vendas LANÇADAS no período (competência; ainda não é caixa). */
    soldCommissionCents: salesInPeriod.reduce((s, i) => s + i.commissionCents, 0),
    /** Comissão proporcional ao que foi RECEBIDO no período (caixa). */
    receivedCents: receivedInPeriodCents,
    /** Comissão ainda a receber, acumulado (todas as vendas com comissão). */
    openCents: items.reduce((s, i) => s + i.openCents, 0),
    /** Existe alguma venda com comissão informada? (liga o teto do pró-labore) */
    hasCommission: items.length > 0,
    items: items
      .filter((i) => i.receivedInPeriodCents !== 0)
      .sort((a, b) => b.receivedInPeriodCents - a.receivedInPeriodCents),
    allItems: items,
  };
}

export type CommissionReport = ReturnType<typeof commissionReport>;
