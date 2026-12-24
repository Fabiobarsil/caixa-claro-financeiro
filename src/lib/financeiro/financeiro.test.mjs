import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCents, formatBRL, splitInstallments, createSchedules, applyPayment,
  reversePayment, scheduleState, periodReport, reconcile, clientTotals,
  safeProlabore, closingForecast,
} from './financeiro.motor.mjs';

test('dinheiro em centavos, sem decimal solto', () => {
  assert.equal(toCents('R$ 1.234,56'), 123456);
  assert.equal(toCents(47.48), 4748);
  assert.equal(formatBRL(541922), 'R$ 5.419,22');
  assert.equal(formatBRL(-150), '-R$ 1,50');
});

test('parcela soma exata: 189,90 em 4x fecha no centavo', () => {
  const parts = splitInstallments(18990, 4);
  assert.deepEqual(parts, [4748, 4748, 4747, 4747]);
  assert.equal(parts.reduce((a, b) => a + b, 0), 18990);
  assert.deepEqual(splitInstallments(10000, 3), [3334, 3333, 3333]);
});

test('caso Raquel: compra 300 em 3x, vende 400 em 3x — três visões separadas', () => {
  const sale = { id: 'v1', clientId: 'c1', date: '2026-12-01', totalCents: 40000, costCents: 30000 };
  const purchase = { id: 'compra1', date: '2026-12-01', totalCents: 30000 };
  const receivable = createSchedules({ saleId: 'v1', totalCents: 40000, installments: 3, firstDueDate: '2026-12-10' });
  const payable = createSchedules({ saleId: 'compra1', totalCents: 30000, installments: 3, firstDueDate: '2026-12-10' });

  // Antes de qualquer pagamento: caixa é zero, mesmo com venda feita.
  let report = periodReport({
    sales: [sale], purchases: [purchase], receivableSchedules: receivable,
    payableSchedules: payable, start: '2026-12-01', end: '2026-12-31', today: '2026-12-05',
  });
  assert.equal(report.competencia.soldCents, 40000);
  assert.equal(report.competencia.marginCents, 10000);
  assert.equal(report.caixa.receivedCents, 0);
  assert.equal(report.caixa.balanceCents, 0);
  assert.equal(report.aberto.receivable.totalCents, 40000);
  assert.equal(report.aberto.payable.totalCents, 30000);

  // Cliente paga a 1ª parcela; Raquel paga a 1ª da compra.
  const { payment } = applyPayment(
    { id: 'pg1', amountCents: receivable[0].amountCents, date: '2026-12-10', clientId: 'c1' },
    receivable, [],
  );
  const expensePayment = { id: 'dp1', amountCents: payable[0].amountCents, date: '2026-12-10', allocations: [{ scheduleId: payable[0].id, amountCents: payable[0].amountCents }] };
  report = periodReport({
    sales: [sale], purchases: [purchase], receivableSchedules: receivable,
    payableSchedules: payable, payments: [payment], expensePayments: [expensePayment],
    start: '2026-12-01', end: '2026-12-31', today: '2026-12-15',
  });
  assert.equal(report.caixa.receivedCents, 13334);
  assert.equal(report.caixa.paidCents, 10000);
  assert.equal(report.caixa.balanceCents, 3334);
  assert.equal(report.aberto.receivable.totalCents, 40000 - 13334);
  assert.equal(report.aberto.payable.totalCents, 20000);
});

test('quitação em lote: pagamento existe uma vez, sem duplicar nas parcelas', () => {
  const schedules = createSchedules({ saleId: 'v2', totalCents: 30000, installments: 3, firstDueDate: '2026-10-10' });
  // Cliente quita as 3 parcelas juntas: R$ 300,00 uma vez só.
  const { payment, creditCents } = applyPayment(
    { id: 'lote1', amountCents: 30000, date: '2026-12-22', clientId: 'c2' },
    schedules, [],
  );
  assert.equal(creditCents, 0);
  assert.equal(payment.allocations.reduce((s, a) => s + a.amountCents, 0), 30000);
  for (const s of schedules) {
    assert.equal(scheduleState(s, [payment], '2026-12-22').status, 'paga');
  }
  const report = periodReport({
    receivableSchedules: schedules, payments: [payment],
    start: '2026-12-01', end: '2026-12-31', today: '2026-12-22',
  });
  // Recebido é 300, não 900 (bug antigo de amount_paid duplicado).
  assert.equal(report.caixa.receivedCents, 30000);
  assert.equal(report.aberto.receivable.totalCents, 0);
});

test('pagamento parcial: status único, restante em aberto e atraso só do vencido', () => {
  const schedules = createSchedules({ saleId: 'v3', totalCents: 18190, installments: 4, firstDueDate: '2026-05-12' });
  const { payment } = applyPayment(
    { id: 'p1', amountCents: 4548, date: '2026-05-12', clientId: 'c3' },
    schedules, [],
  );
  const states = schedules.map(s => scheduleState(s, [payment], '2026-12-22'));
  assert.equal(states[0].status, 'paga');
  assert.equal(states[1].status, 'em_aberto');
  assert.equal(states[1].overdue, true);
  // Uma parcela, um estado: nada aparece em dois grupos ao mesmo tempo.
  const openTotal = states.reduce((s, x) => s + x.openCents, 0);
  assert.equal(openTotal, 18190 - 4548);
});

test('pagamento maior que o aberto vira crédito visível, não some', () => {
  const schedules = createSchedules({ saleId: 'v4', totalCents: 10000, installments: 1, firstDueDate: '2026-12-10' });
  const { payment, creditCents } = applyPayment(
    { id: 'p2', amountCents: 12000, date: '2026-12-10', clientId: 'c4' },
    schedules, [],
  );
  assert.equal(creditCents, 2000);
  assert.equal(payment.allocations[0].amountCents, 10000);
});

test('estorno devolve a parcela ao aberto sem apagar o pagamento', () => {
  const schedules = createSchedules({ saleId: 'v5', totalCents: 10000, installments: 1, firstDueDate: '2026-12-10' });
  const { payment } = applyPayment({ id: 'p3', amountCents: 10000, date: '2026-12-10', clientId: 'c5' }, schedules, []);
  const reversal = reversePayment(payment, { id: 'e1', date: '2026-12-11' });
  const state = scheduleState(schedules[0], [payment, reversal], '2026-12-12');
  assert.equal(state.status, 'em_aberto');
  assert.equal(state.openCents, 10000);
});

test('virada de mês: vendeu em dezembro, recebe em janeiro', () => {
  const sale = { id: 'v6', clientId: 'c6', date: '2026-12-20', totalCents: 20000, costCents: 12000 };
  const schedules = createSchedules({ saleId: 'v6', totalCents: 20000, installments: 1, firstDueDate: '2027-01-10' });
  const { payment } = applyPayment({ id: 'p4', amountCents: 20000, date: '2027-01-10', clientId: 'c6' }, schedules, []);
  const dec = periodReport({ sales: [sale], receivableSchedules: schedules, payments: [payment], start: '2026-12-01', end: '2026-12-31', today: '2026-12-31' });
  const jan = periodReport({ sales: [sale], receivableSchedules: schedules, payments: [payment], start: '2027-01-01', end: '2027-01-31', today: '2027-01-31' });
  assert.equal(dec.competencia.soldCents, 20000);
  assert.equal(dec.caixa.receivedCents, 0);
  assert.equal(jan.competencia.soldCents, 0);
  assert.equal(jan.caixa.receivedCents, 20000);
});

test('relatório de mês zerado não esconde o vencido acumulado', () => {
  const schedules = createSchedules({ saleId: 'v7', totalCents: 541922, installments: 1, firstDueDate: '2026-07-10' });
  const report = periodReport({
    receivableSchedules: schedules, start: '2026-12-01', end: '2026-12-31', today: '2026-12-22',
  });
  assert.equal(report.caixa.receivedCents, 0);
  assert.equal(report.aberto.receivable.overdueCents, 541922);
  assert.equal(report.aberto.receivable.overdueCount, 1);
});

test('conferência: saldo inicial + entrou - saiu, diferença explícita', () => {
  const result = reconcile({
    openingBalanceCents: 10000,
    movements: [
      { id: 'm1', amountCents: 13334 },
      { id: 'm2', amountCents: -10000 },
      { id: 'm3', amountCents: -2000 },
    ],
    reportedBalanceCents: 11334,
  });
  assert.equal(result.expectedBalanceCents, 11334);
  assert.equal(result.differenceCents, 0);
  const withDiff = reconcile({ openingBalanceCents: 0, movements: [{ id: 'm1', amountCents: 5000 }], reportedBalanceCents: 4500 });
  assert.equal(withDiff.differenceCents, -500);
});

test('cliente duplicado não divide o total pago', () => {
  const clients = [{ id: 'a', name: 'Marluce' }, { id: 'b', name: 'Marluce ' }, { id: 'c', name: 'Elisa' }];
  const sales = [
    { id: 's1', clientId: 'a', date: '2026-03-01', totalCents: 58828 },
    { id: 's2', clientId: 'b', date: '2026-03-02', totalCents: 63338 },
    { id: 's3', clientId: 'c', date: '2026-02-10', totalCents: 19500 },
  ];
  const payments = [
    { id: 'p1', clientId: 'a', amountCents: 58828, date: '2026-03-05', allocations: [] },
    { id: 'p2', clientId: 'b', amountCents: 63338, date: '2026-03-06', allocations: [] },
    { id: 'p3', clientId: 'c', amountCents: 13000, date: '2026-02-15', allocations: [] },
  ];
  const totals = clientTotals({ clients, sales, payments, today: '2026-12-22' });
  const marluce = totals.find(t => t.name === 'Marluce');
  assert.equal(marluce.duplicated, true);
  assert.equal(marluce.paidCents, 58828 + 63338);
  const elisa = totals.find(t => t.name === 'Elisa');
  assert.equal(elisa.paidCents, 13000); // nunca zero se houve pagamento
});

test('pró-labore seguro ignora venda não recebida e reserva o a pagar', () => {
  const payable = createSchedules({ saleId: 'compra9', totalCents: 30000, installments: 3, firstDueDate: '2026-12-20' });
  const result = safeProlabore({
    cashInCents: 13334, // só a 1ª parcela recebida
    cashOutCents: 0,
    withdrawalsCents: 0,
    payableSchedules: payable,
    today: '2026-12-22',
    reserveDays: 7,
    percent: 40,
  });
  // Reserva a parcela da compra vencida em 20/12 (R$ 100,00).
  assert.equal(result.reserveCents, 10000);
  assert.equal(result.availableCents, 3334);
  assert.equal(result.suggestedCents, 1333);
});

test('previsão de fechamento inclui o a receber do mês', () => {
  const receivable = createSchedules({ saleId: 'v8', totalCents: 61713, installments: 1, firstDueDate: '2026-07-15' });
  const forecast = closingForecast({
    receivedCents: 0, receivableSchedules: receivable,
    paidCents: 0, monthStart: '2026-07-01', monthEnd: '2026-07-31', today: '2026-07-05',
  });
  assert.equal(forecast.receivableDueCents, 61713);
  assert.equal(forecast.forecastCents, 61713); // nunca zero com 617,13 a receber
});
