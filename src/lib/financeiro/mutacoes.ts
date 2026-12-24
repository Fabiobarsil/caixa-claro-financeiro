// CaixaCertus — escritas do banco novo, sempre pelo motor único.
// Destino na branch: src/lib/financeiro/mutacoes.ts
//
// Regras que estas funções garantem:
// - Parcela nasce do motor (splitInstallments): soma exata, resto nas
//   primeiras. Nada de distributeAmount antigo (resto na última).
// - Pagamento é UMA linha em payments + alocações em payment_allocations.
//   Nunca gravar amount_paid em parcela (coluna nem existe no banco novo).
// - Estorno é linha nova negativa espelhando alocações; nada é apagado.
// - Retirada de pró-labore é movimento de caixa registrado (kind retirada).
// Depois de cada escrita, invalidar [CONTA_FINANCEIRA_KEY] no react-query.

import { supabase } from '@/integrations/supabase/client';
import {
  applyPayment,
  createSchedules,
  reversePayment,
  scheduleState,
  type Payment,
  type Schedule,
} from './financeiro';

// Tabelas novas fora de integrations/supabase/types.ts (banco antigo).
// Regerar tipos do projeto caixacertus-novo e remover o cast.
const db = supabase as any;

function fail(error: unknown): never {
  throw error instanceof Error ? error : new Error(String((error as any)?.message ?? error));
}

// ---------------- Conta ----------------
export async function criarConta(input: {
  ownerId: string;
  businessName: string;
  niche?: 'revendedora' | 'prestador' | 'outro';
  openingBalanceCents?: number;
  prolaborePercent?: number;
  monthlyGoalCents?: number | null;
}) {
  const { data, error } = await db.from('accounts').insert({
    owner_id: input.ownerId,
    business_name: input.businessName,
    niche: input.niche ?? 'revendedora',
    opening_balance_cents: input.openingBalanceCents ?? 0,
    prolabore_percent: input.prolaborePercent ?? 40,
    monthly_goal_cents: input.monthlyGoalCents ?? null,
  }).select().single();
  if (error) fail(error);
  return data;
}

// ---------------- Clientes / produtos ----------------
// Banco novo: clients.whatsapp (telas antigas leem phone — hook faz compat),
// sem coluna email. products_services: kind produto|servico, price_cents,
// cost_cents, resale_percent, active; sem stock_quantity/notes.
export async function criarCliente(accountId: string, input: {
  name: string; whatsapp?: string; birthday?: string; notes?: string;
}) {
  const { data, error } = await db.from('clients').insert({
    account_id: accountId, name: input.name,
    whatsapp: input.whatsapp ?? null, birthday: input.birthday ?? null,
    notes: input.notes ?? null,
  }).select().single();
  if (error) fail(error);
  return data;
}

export async function atualizarCliente(id: string, input: Partial<{
  name: string; whatsapp: string | null; birthday: string | null;
  notes: string | null; status: 'ativo' | 'inativo' | 'negociar';
}>) {
  const { data, error } = await db.from('clients').update(input).eq('id', id).select().single();
  if (error) fail(error);
  return data;
}

export async function criarProdutoServico(accountId: string, input: {
  name: string; kind?: 'produto' | 'servico';
  priceCents: number; costCents?: number; resalePercent?: number | null;
}) {
  const { data, error } = await db.from('products_services').insert({
    account_id: accountId, name: input.name, kind: input.kind ?? 'produto',
    price_cents: input.priceCents, cost_cents: input.costCents ?? 0,
    resale_percent: input.resalePercent ?? null,
  }).select().single();
  if (error) fail(error);
  return data;
}

export async function atualizarProdutoServico(id: string, input: Partial<{
  name: string; kind: 'produto' | 'servico'; price_cents: number;
  cost_cents: number; resale_percent: number | null; active: boolean;
}>) {
  const { data, error } = await db.from('products_services').update(input).eq('id', id).select().single();
  if (error) fail(error);
  return data;
}

// Excluir = desativar (histórico financeiro não some).
export async function desativarProdutoServico(id: string) {
  return atualizarProdutoServico(id, { active: false });
}

// ---------------- Lançamento parcelado ----------------
export interface CriarLancamentoInput {
  kind: 'venda' | 'compra' | 'despesa';
  clientId?: string | null;
  description?: string;
  totalCents: number;
  costCents?: number;
  // Comissão manual da venda (Fabio, 24/12/2026): varia por empresa/
  // venda, preenchida à mão. commissionCents (R$) vence o percentual;
  // só percentual -> app calcula; nenhum -> sem comissão. Só venda.
  commissionPercent?: number | null;
  commissionCents?: number | null;
  date: string; // yyyy-MM-dd (competência)
  installments?: number;
  firstDueDate: string;
  monthly?: boolean;
  intervalDays?: number;
}

/** Cria entries + entry_schedules geradas pelo motor. À vista = 1 parcela. */
export async function criarLancamentoParcelado(accountId: string, input: CriarLancamentoInput) {
  const { data: entry, error } = await db.from('entries').insert({
    account_id: accountId, kind: input.kind, client_id: input.clientId ?? null,
    description: input.description ?? null, total_cents: input.totalCents,
    cost_cents: input.costCents ?? 0, date: input.date,
    commission_percent: input.kind === 'venda' ? input.commissionPercent ?? null : null,
    commission_cents: input.kind === 'venda' ? input.commissionCents ?? null : null,
  }).select().single();
  if (error) fail(error);

  const schedules = createSchedules({
    saleId: entry.id, totalCents: input.totalCents,
    installments: input.installments ?? 1, firstDueDate: input.firstDueDate,
    monthly: input.monthly ?? true, intervalDays: input.intervalDays ?? 30,
  });
  const { data: inserted, error: schedError } = await db.from('entry_schedules').insert(
    schedules.map((s) => ({
      account_id: accountId, entry_id: entry.id, number: s.number,
      installments_total: s.installmentsTotal, due_date: s.dueDate,
      amount_cents: s.amountCents,
    })),
  ).select();
  if (schedError) {
    // Sem transação no client: desfaz o lançamento para não ficar órfão.
    await db.from('entries').delete().eq('id', entry.id);
    fail(schedError);
  }
  return { entry, schedules: inserted };
}

/** Editar a comissão manual de uma venda já lançada (R$ vence %). */
export async function atualizarComissaoLancamento(entryId: string, input: {
  commissionPercent?: number | null;
  commissionCents?: number | null;
}) {
  const { data, error } = await db.from('entries').update({
    commission_percent: input.commissionPercent ?? null,
    commission_cents: input.commissionCents ?? null,
  }).eq('id', entryId).eq('kind', 'venda').select().single();
  if (error) fail(error);
  return data;
}

/** Cancelar lançamento: marca cancelled (entry + parcelas), não apaga. */
export async function cancelarLancamento(entryId: string) {
  const { error } = await db.from('entries').update({ cancelled: true }).eq('id', entryId);
  if (error) fail(error);
  const { error: schedError } = await db.from('entry_schedules')
    .update({ cancelled: true }).eq('entry_id', entryId);
  if (schedError) fail(schedError);
}

// ---------------- Pagamentos ----------------
async function fetchSchedulesAndPayments(accountId: string, entryIds: string[]) {
  const { data: scheduleRows, error } = await db.from('entry_schedules')
    .select('*').eq('account_id', accountId).in('entry_id', entryIds).order('due_date');
  if (error) fail(error);
  const scheduleIds = (scheduleRows ?? []).map((s: any) => s.id);
  const { data: allocRows, error: allocError } = scheduleIds.length
    ? await db.from('payment_allocations').select('*').in('schedule_id', scheduleIds)
    : { data: [], error: null };
  if (allocError) fail(allocError);
  const schedules: Schedule[] = (scheduleRows ?? []).map((s: any) => ({
    id: s.id, saleId: s.entry_id, number: s.number,
    installmentsTotal: s.installments_total, dueDate: s.due_date,
    amountCents: Number(s.amount_cents), cancelled: s.cancelled,
  }));
  // Pagamentos anteriores resumidos pelas alocações (estado da parcela
  // só depende da soma alocada; applyPayment/scheduleState bastam).
  const byPayment = new Map<string, Payment>();
  for (const a of allocRows ?? []) {
    const p = byPayment.get(a.payment_id) ?? {
      id: a.payment_id, amountCents: 0, date: '', method: 'pix',
      clientId: null, kind: 'recebimento' as const, allocations: [],
    };
    p.allocations.push({ scheduleId: a.schedule_id, amountCents: Number(a.amount_cents) });
    p.amountCents += Number(a.amount_cents);
    byPayment.set(a.payment_id, p);
  }
  return { schedules, payments: [...byPayment.values()] };
}

export interface RegistrarPagamentoInput {
  kind: 'recebimento' | 'pagamento';
  entryIds: string[]; // parcelas-alvo (quitação em lote = vários entries)
  amountCents: number;
  date: string;
  method?: string;
  clientId?: string | null;
}

/**
 * Registra UM pagamento e aloca às parcelas abertas mais antigas.
 * Retorna creditCents > 0 quando pagou além do aberto (crédito do cliente,
 * visível — o valor fica no payment, sem alocação forçada).
 */
export async function registrarPagamento(accountId: string, input: RegistrarPagamentoInput) {
  const { schedules, payments } = await fetchSchedulesAndPayments(accountId, input.entryIds);
  const { payment, creditCents } = applyPayment(
    {
      id: crypto.randomUUID(), amountCents: input.amountCents, date: input.date,
      method: input.method ?? 'pix', clientId: input.clientId ?? null, kind: input.kind,
    },
    schedules, payments,
  );
  const { data: inserted, error } = await db.from('payments').insert({
    account_id: accountId, client_id: payment.clientId, kind: payment.kind,
    amount_cents: payment.amountCents, date: payment.date, method: payment.method,
  }).select().single();
  if (error) fail(error);
  if (payment.allocations.length) {
    const { error: allocError } = await db.from('payment_allocations').insert(
      payment.allocations.map((a) => ({
        payment_id: inserted.id, schedule_id: a.scheduleId, amount_cents: a.amountCents,
      })),
    );
    if (allocError) {
      await db.from('payments').delete().eq('id', inserted.id);
      fail(allocError);
    }
  }
  return { payment: inserted, allocations: payment.allocations, creditCents };
}

/** Quitar parcela específica pelo saldo aberto exato dela. */
export async function quitarParcela(accountId: string, input: {
  kind: 'recebimento' | 'pagamento';
  scheduleId: string; entryId: string; date: string;
  method?: string; clientId?: string | null;
}) {
  const { schedules, payments } = await fetchSchedulesAndPayments(accountId, [input.entryId]);
  const schedule = schedules.find((s) => s.id === input.scheduleId);
  if (!schedule) throw new Error('Parcela não encontrada');
  const state = scheduleState(schedule, payments, input.date);
  if (state.openCents <= 0) return { payment: null, allocations: [], creditCents: 0 };
  return registrarPagamento(accountId, {
    kind: input.kind, entryIds: [input.entryId], amountCents: state.openCents,
    date: input.date, method: input.method, clientId: input.clientId,
  });
}

/** Estorno: linha nova negativa espelhando as alocações do original. */
export async function estornarPagamento(accountId: string, paymentId: string, date: string) {
  const { data: original, error } = await db.from('payments')
    .select('*').eq('id', paymentId).eq('account_id', accountId).single();
  if (error) fail(error);
  if (original.kind === 'estorno') throw new Error('Estorno não pode ser estornado');
  const { data: allocRows, error: allocError } = await db.from('payment_allocations')
    .select('*').eq('payment_id', paymentId);
  if (allocError) fail(allocError);

  const reversal = reversePayment(
    {
      id: original.id, amountCents: Number(original.amount_cents), date: original.date,
      method: original.method ?? 'pix', clientId: original.client_id,
      kind: original.kind,
      allocations: (allocRows ?? []).map((a: any) => ({
        scheduleId: a.schedule_id, amountCents: Number(a.amount_cents),
      })),
    },
    { id: crypto.randomUUID(), date },
  );
  const { data: inserted, error: insertError } = await db.from('payments').insert({
    account_id: accountId, client_id: reversal.clientId, kind: 'estorno',
    amount_cents: reversal.amountCents, date: reversal.date,
    method: reversal.method, reverses_payment_id: original.id,
  }).select().single();
  if (insertError) fail(insertError);
  if (reversal.allocations.length) {
    const { error: revAllocError } = await db.from('payment_allocations').insert(
      reversal.allocations.map((a) => ({
        payment_id: inserted.id, schedule_id: a.scheduleId, amount_cents: a.amountCents,
      })),
    );
    if (revAllocError) {
      await db.from('payments').delete().eq('id', inserted.id);
      fail(revAllocError);
    }
  }
  return inserted;
}

/** Retirada de pró-labore: movimento de caixa, com histórico. */
export async function registrarRetirada(accountId: string, input: {
  amountCents: number; date: string; method?: string;
}) {
  if (input.amountCents <= 0) throw new Error('Retirada precisa ser maior que zero');
  const { data, error } = await db.from('payments').insert({
    account_id: accountId, client_id: null, kind: 'retirada',
    amount_cents: input.amountCents, date: input.date, method: input.method ?? 'pix',
  }).select().single();
  if (error) fail(error);
  return data;
}
