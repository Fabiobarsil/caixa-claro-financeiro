// CaixaCertus — núcleo financeiro único
// Regras-mãe (auditoria de 22/12/2026):
// 1. Dinheiro é sempre centavos inteiros. Nada de decimal solto.
// 2. Venda/compra (competência), contas a receber/pagar (parcelas em aberto)
//    e caixa (dinheiro que realmente entrou/saiu) são três visões separadas.
//    Nenhum total soma visões diferentes.
// 3. Pagamento é UM movimento, alocado às parcelas. Nunca gravar o valor
//    pago duplicado em cada parcela (bug da quitação em lote).
// 4. Status é derivado dos pagamentos, nunca digitado: uma parcela tem um
//    estado só (em aberto, parcial, paga, cancelada); "atrasada" é condição
//    de vencimento, não grupo duplicado.
// 5. Todo total devolve também a lista que o compõe (clicável até a origem).

export function toCents(value) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'string') {
    const clean = value.replace(/[R$\s]/g, '');
    // "1.234,56" (pt-BR) ou "1234.56"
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

export function formatBRL(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const reais = Math.floor(abs / 100).toLocaleString('pt-BR');
  const cent = String(abs % 100).padStart(2, '0');
  return `${sign}R$ ${reais},${cent}`;
}

// Divide um total em parcelas cuja soma é EXATAMENTE o total.
// O resto de centavos vai 1 a 1 nas primeiras parcelas.
// Ex.: 18990 em 4x -> [4748, 4748, 4747, 4747] (soma 18990)
export function splitInstallments(totalCents, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error('Quantidade de parcelas inválida');
  const base = Math.floor(totalCents / count);
  const remainder = totalCents - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
}

function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

function addMonths(isoDate, months) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day)).toISOString().slice(0, 10);
}

// Cria as parcelas de uma venda/compra. Cada parcela nasce "em aberto";
// quem muda o estado é o pagamento alocado a ela.
export function createSchedules({ saleId, totalCents, installments = 1, firstDueDate, intervalDays = 30, monthly = true }) {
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

// Quanto já foi pago de uma parcela, somando as alocações dos pagamentos.
// Estorno é alocação negativa ligada ao pagamento original — nunca apagar.
export function paidCentsOf(scheduleId, payments) {
  return payments.reduce((sum, payment) => {
    const alloc = (payment.allocations || []).find(a => a.scheduleId === scheduleId);
    return sum + (alloc ? alloc.amountCents : 0);
  }, 0);
}

export function scheduleState(schedule, payments, today) {
  if (schedule.cancelled) return { status: 'cancelada', paidCents: 0, openCents: 0, overdue: false, daysOverdue: 0 };
  const paidCents = paidCentsOf(schedule.id, payments);
  const openCents = schedule.amountCents - paidCents;
  const status = openCents <= 0 ? 'paga' : paidCents > 0 ? 'parcial' : 'em_aberto';
  const overdue = openCents > 0 && schedule.dueDate < today;
  const daysOverdue = overdue
    ? Math.round((Date.parse(today) - Date.parse(schedule.dueDate)) / 86400000)
    : 0;
  return { status, paidCents, openCents: Math.max(0, openCents), overdue, daysOverdue };
}

// Registra UM pagamento e aloca às parcelas mais antigas primeiro
// (quitação em lote, parcial ou total). O valor existe uma vez só:
// a soma das alocações é o pagamento, sem duplicar em parcela irmã.
export function applyPayment({ id, amountCents, date, method = 'pix', clientId = null }, schedules, payments) {
  if (amountCents <= 0) throw new Error('Pagamento precisa ser maior que zero');
  const open = schedules
    .filter(s => !s.cancelled)
    .map(s => ({ schedule: s, ...scheduleState(s, payments, date) }))
    .filter(s => s.openCents > 0)
    .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate) || a.schedule.number - b.schedule.number);

  let remaining = amountCents;
  const allocations = [];
  for (const item of open) {
    if (remaining <= 0) break;
    const allocated = Math.min(remaining, item.openCents);
    allocations.push({ scheduleId: item.schedule.id, amountCents: allocated });
    remaining -= allocated;
  }
  return {
    payment: { id, amountCents, date, method, clientId, allocations, kind: 'recebimento' },
    // Sobrou dinheiro além das parcelas: vira crédito do cliente, visível,
    // nunca some dentro de uma parcela.
    creditCents: remaining,
  };
}

// Estorno: movimento novo, negativo, espelhando as alocações do original.
export function reversePayment(payment, { id, date }) {
  return {
    id,
    amountCents: -payment.amountCents,
    date,
    method: payment.method,
    clientId: payment.clientId,
    kind: 'estorno',
    reversesPaymentId: payment.id,
    allocations: (payment.allocations || []).map(a => ({ scheduleId: a.scheduleId, amountCents: -a.amountCents })),
  };
}

const inPeriod = (date, start, end) => (!start || date >= start) && (!end || date <= end);

// Relatório do período em TRÊS visões separadas. É proibido somar visões.
// - competencia: o que foi vendido/comprado no período (venda, custo, margem)
// - caixa: o que realmente entrou/saiu no período (recebido, pago, retirado)
// - aberto: o que ainda falta receber/pagar (vencido separado de a vencer)
export function periodReport({ sales = [], purchases = [], receivableSchedules = [], payableSchedules = [], payments = [], expensePayments = [], withdrawals = [], start, end, today }) {
  const salesIn = sales.filter(s => inPeriod(s.date, start, end) && !s.cancelled);
  const purchasesIn = purchases.filter(p => inPeriod(p.date, start, end) && !p.cancelled);
  const receivedIn = payments.filter(p => inPeriod(p.date, start, end));
  const paidOutIn = expensePayments.filter(p => inPeriod(p.date, start, end));
  const withdrawalsIn = withdrawals.filter(w => inPeriod(w.date, start, end));

  const openSummary = (schedules, pays) => {
    const items = schedules
      .map(s => ({ schedule: s, ...scheduleState(s, pays, today) }))
      .filter(s => s.openCents > 0);
    const overdueItems = items.filter(s => s.overdue);
    const upcomingItems = items.filter(s => !s.overdue);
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

// Conferência: saldo inicial + entrou - saiu = saldo final.
// Se o saldo informado (banco/dinheiro) divergir, a diferença aparece
// com a lista completa dos movimentos para achar o furo.
export function reconcile({ openingBalanceCents = 0, movements = [], reportedBalanceCents = null }) {
  const inCents = movements.filter(m => m.amountCents > 0).reduce((s, m) => s + m.amountCents, 0);
  const outCents = movements.filter(m => m.amountCents < 0).reduce((s, m) => s - m.amountCents, 0);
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

// Total pago por cliente vem dos PAGAMENTOS, nunca de campo guardado no
// cadastro. Cadastros duplicados (mesmo nome normalizado) são agrupados
// para conferência/junção, sem dividir o total.
export function normalizeName(name) {
  return String(name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

export function clientTotals({ clients = [], sales = [], payments = [], receivableSchedules = [], today }) {
  const byKey = new Map();
  for (const client of clients) {
    const key = normalizeName(client.name);
    if (!byKey.has(key)) byKey.set(key, { name: client.name, clientIds: [], soldCents: 0, paidCents: 0, openCents: 0, overdueCents: 0 });
    byKey.get(key).clientIds.push(client.id);
  }
  const keyOfClient = id => {
    const client = clients.find(c => c.id === id);
    return client ? normalizeName(client.name) : null;
  };
  for (const sale of sales.filter(s => !s.cancelled)) {
    const key = keyOfClient(sale.clientId);
    if (key && byKey.has(key)) byKey.get(key).soldCents += sale.totalCents;
  }
  for (const payment of payments) {
    const key = keyOfClient(payment.clientId);
    if (key && byKey.has(key)) byKey.get(key).paidCents += payment.amountCents;
  }
  const saleClient = new Map(sales.map(s => [s.id, s.clientId]));
  for (const schedule of receivableSchedules) {
    const state = scheduleState(schedule, payments, today);
    const key = keyOfClient(saleClient.get(schedule.saleId));
    if (key && byKey.has(key) && state.openCents > 0) {
      byKey.get(key).openCents += state.openCents;
      if (state.overdue) byKey.get(key).overdueCents += state.openCents;
    }
  }
  return [...byKey.values()].map(c => ({ ...c, duplicated: c.clientIds.length > 1 }));
}

// Pró-labore seguro: só dinheiro que ENTROU, menos reserva das contas a
// pagar vencidas e dos próximos dias, menos o que já foi retirado no mês.
// Venda não recebida nunca entra na conta (bug do rótulo "pago" antigo).
export function safeProlabore({ cashInCents, cashOutCents = 0, withdrawalsCents = 0, payableSchedules = [], expensePayments = [], today, reserveDays = 7, percent = 40 }) {
  const reserveLimit = addDays(today, reserveDays);
  const reserveCents = payableSchedules
    .map(s => ({ schedule: s, ...scheduleState(s, expensePayments, today) }))
    .filter(s => s.openCents > 0 && s.schedule.dueDate <= reserveLimit)
    .reduce((sum, s) => sum + s.openCents, 0);
  const availableCents = cashInCents - cashOutCents - withdrawalsCents - reserveCents;
  const suggestedCents = Math.max(0, Math.floor(availableCents * percent / 100));
  return { availableCents, reserveCents, suggestedCents, percent };
}

// Previsão de fechamento do mês, com a fórmula explícita:
// recebido + a receber que vence no mês - despesas pagas - a pagar no mês.
export function closingForecast({ receivedCents, receivableSchedules = [], payments = [], paidCents, payableSchedules = [], expensePayments = [], monthStart, monthEnd, today }) {
  const dueInMonth = (schedules, pays) => schedules
    .filter(s => inPeriod(s.dueDate, monthStart, monthEnd))
    .map(s => scheduleState(s, pays, today))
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
