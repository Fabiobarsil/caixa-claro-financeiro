// CaixaCertus — Cobranças adaptada à camada de dados nova (banco novo).
// Leitura: cobrancas do hook único (parcela aberta de venda, centavos,
// status único em_dia|atrasado|parcial, daysOverdue, clientPhone).
// Escrita: registrarPagamento/quitarParcela (quitar) e estornarPagamento
// (reverter). Crédito do cliente (creditCents) fica visível no cartão e
// no total — nunca some dentro de uma parcela.
// Layout e textos preservados da tela original.
import { useMemo, useState, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  MessageCircle,
  Loader2,
  HandCoins,
  Clock,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import AppLayout from '@/components/AppLayout';
import { useAuth } from '@/contexts/AuthContext';
import {
  useContaFinanceira,
  CONTA_FINANCEIRA_KEY,
} from '@/lib/financeiro/useContaFinanceira';
import {
  estornarPagamento,
  quitarParcela,
  registrarPagamento,
} from '@/lib/financeiro/mutacoes';
import { centsToReais, formatBRL, toCents } from '@/lib/financeiro/financeiro';
import QuitarParcelaModal, {
  ParcelaItem,
  QuitarPayload,
} from '@/components/QuitarParcelaModal';

// TODO(componente): QuitarParcelaModal ainda trabalha em reais
// (ParcelaItem.amount, QuitarPayload.amount_paid) e status
// 'pendente'|'pago'. Converter para centavos quando o modal migrar;
// aqui a conversão fica na borda (centsToReais/toCents).

type Cobranca = ReturnType<typeof useContaFinanceira>['cobrancas'][number];

// --- Helpers ---
/** WhatsApp: só dígitos; número brasileiro sem DDI ganha o 55. */
function whatsappLink(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, '');
  const withCountry =
    digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(text)}`;
}

// --- Components ---
function ReceivableCard({
  item,
  creditCents,
  onReceber,
}: {
  item: Cobranca;
  creditCents: number;
  onReceber: () => void;
}) {
  const dueDateFormatted = new Date(item.dueDate + 'T00:00:00').toLocaleDateString(
    'pt-BR',
    { day: '2-digit', month: '2-digit' }
  );
  const primeiroNome = item.clientName.split(' ')[0];
  // Valor cobrado é o saldo aberto da parcela (parcial cobra só o que
  // falta, não a parcela inteira de novo).
  const waText =
    item.daysOverdue > 0
      ? `Oi ${primeiroNome}, tudo bem? 😊 Passando só pra lembrar da sua parcela de ${formatBRL(item.openAmountCents)} que venceu em ${dueDateFormatted}. Qualquer dúvida me chama!`
      : `Oi ${primeiroNome}, tudo bem? 😊 Passando só pra lembrar da sua parcela de ${formatBRL(item.openAmountCents)} que vence hoje (${dueDateFormatted}). Qualquer dúvida me chama!`;

  // Um status só por parcela: atrasado vence parcial (o "já pago"
  // continua visível abaixo, sem virar um segundo grupo).
  const statusBadge =
    item.status === 'atrasado'
      ? {
          label: 'Atrasado',
          className: 'bg-destructive/10 text-destructive',
          Icon: AlertTriangle,
        }
      : item.status === 'parcial'
        ? {
            label: 'Parcial',
            className: 'bg-warning/10 text-warning',
            Icon: Clock,
          }
        : {
            label: 'Vence hoje',
            className: 'bg-warning/10 text-warning',
            Icon: Clock,
          };
  const StatusIcon = statusBadge.Icon;

  return (
    <Card className="p-4 space-y-3 border-destructive/30 bg-destructive/5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-foreground truncate">{item.clientName}</p>
          <p className="text-xs text-muted-foreground truncate">{item.productName}</p>
          {item.installmentsTotal > 1 && (
            <p className="text-xs text-muted-foreground mt-0.5">
              Parcela {item.installmentCurrent}/{item.installmentsTotal}
            </p>
          )}
          {item.paidAmountCents > 0 && (
            <p className="text-xs text-muted-foreground mt-0.5">
              Já pago: {formatBRL(item.paidAmountCents)} de{' '}
              {formatBRL(item.totalAmountCents)}
            </p>
          )}
          {creditCents > 0 && (
            <p className="text-xs text-success font-medium mt-0.5">
              Crédito do cliente: {formatBRL(creditCents)}
            </p>
          )}
        </div>
        <div className="text-right shrink-0">
          <p className="text-lg font-bold text-destructive leading-tight">
            {formatBRL(item.openAmountCents)}
          </p>
          {item.installmentsTotal > 1 && (
            <p className="text-xs text-muted-foreground">
              Parcela: {formatBRL(item.totalAmountCents)}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-destructive/20">
        <span
          className={cn(
            'inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full',
            statusBadge.className
          )}
        >
          <StatusIcon size={12} />
          {statusBadge.label}
        </span>
        <span className="text-xs text-destructive font-medium">
          {item.daysOverdue === 0
            ? 'Vence hoje'
            : `Atrasado há ${item.daysOverdue} ${item.daysOverdue === 1 ? 'dia' : 'dias'}`}
        </span>
      </div>

      <div className="flex justify-end items-center gap-2 pt-1">
        <Button onClick={onReceber} size="sm" variant="success">
          <HandCoins className="mr-1.5 h-4 w-4" />
          Receber
        </Button>
        {item.clientPhone && (
          <a
            href={whatsappLink(item.clientPhone, waText)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center h-9 w-9 rounded-md bg-[#25D366] text-white hover:bg-[#1da851] transition-colors shrink-0 shadow-sm"
            title="Cobrar via WhatsApp"
          >
            <MessageCircle size={16} />
          </a>
        )}
      </div>
    </Card>
  );
}

// --- Page ---
export default function Cobrancas() {
  const queryClient = useQueryClient();
  // TODO(admin): isAdmin vem dos papéis do banco antigo e só controla
  // quem vê "estornar" no modal. Redefinir no banco novo (dono da conta)
  // junto do desenho de assinatura/equipe — fora do MVP.
  const { isAdmin } = useAuth();
  const { cobrancas, parcelasReceber, raw, today, precisaCriarConta, isLoading } =
    useContaFinanceira();
  const accountId = raw.conta?.id ?? null;

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalItem, setModalItem] = useState<Cobranca | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const invalidateConta = useCallback(
    () => queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] }),
    [queryClient]
  );

  // Crédito por cliente: recebimento menos o que foi alocado às parcelas
  // (sobra de pagamento a maior). Estorno entra negativo e cancela.
  // TODO(hook): expor creditCents por cliente em useContaFinanceira para
  // esta conta não viver na tela; enquanto isso, derivado de raw.
  const creditByClientId = useMemo(() => {
    const allocatedByPayment = new Map<string, number>();
    for (const allocation of raw.alocacoes) {
      allocatedByPayment.set(
        allocation.payment_id,
        (allocatedByPayment.get(allocation.payment_id) ?? 0) +
          Number(allocation.amount_cents)
      );
    }
    const credit = new Map<string, number>();
    for (const payment of raw.pagamentos) {
      if (!payment.client_id) continue;
      if (payment.kind !== 'recebimento' && payment.kind !== 'estorno') continue;
      const leftover =
        Number(payment.amount_cents) - (allocatedByPayment.get(payment.id) ?? 0);
      credit.set(
        payment.client_id,
        (credit.get(payment.client_id) ?? 0) + leftover
      );
    }
    for (const [clientId, value] of credit) {
      if (value <= 0) credit.delete(clientId);
    }
    return credit;
  }, [raw.pagamentos, raw.alocacoes]);

  const totalCreditCents = useMemo(
    () => [...creditByClientId.values()].reduce((sum, value) => sum + value, 0),
    [creditByClientId]
  );

  const clientIdOfEntry = useCallback(
    (entryId: string) =>
      raw.lancamentos.find((entry) => entry.id === entryId)?.client_id ?? null,
    [raw.lancamentos]
  );

  // Parcelas do lançamento no formato do modal atual. amount = saldo
  // aberto (parcial quita só o que falta); paga mostra o valor da parcela.
  const modalParcelas = useMemo<ParcelaItem[]>(() => {
    if (!modalItem) return [];
    const paidAtBySchedule = new Map<string, string>();
    for (const allocation of raw.alocacoes) {
      const payment = raw.pagamentos.find((p) => p.id === allocation.payment_id);
      if (!payment || payment.kind !== 'recebimento') continue;
      const current = paidAtBySchedule.get(allocation.schedule_id);
      if (!current || payment.date > current) {
        paidAtBySchedule.set(allocation.schedule_id, payment.date);
      }
    }
    return parcelasReceber
      .filter((parcela) => parcela.schedule.saleId === modalItem.entryId)
      .sort((a, b) => a.schedule.number - b.schedule.number)
      .map((parcela) => ({
        id: parcela.schedule.id,
        entry_id: parcela.schedule.saleId,
        installment_number: parcela.schedule.number,
        installments_total: parcela.schedule.installmentsTotal,
        due_date: parcela.schedule.dueDate,
        amount: centsToReais(
          parcela.openCents > 0 ? parcela.openCents : parcela.schedule.amountCents
        ),
        status: parcela.openCents > 0 ? 'pendente' : 'pago',
        // TODO(schema): banco novo não guarda schedule_type; pacote
        // mensal e parcelado aparecem os dois como "Parcela" no modal.
        schedule_type: 'installment',
        paid_at: paidAtBySchedule.get(parcela.schedule.id) ?? null,
      }));
  }, [modalItem, parcelasReceber, raw.alocacoes, raw.pagamentos]);

  const handleReceber = useCallback((item: Cobranca) => {
    setModalItem(item);
    setModalOpen(true);
  }, []);

  const handleConfirmQuitar = useCallback(
    async (payload: QuitarPayload) => {
      if (!modalItem) return;
      if (!accountId) {
        toast.error('Crie sua conta antes de receber');
        return;
      }
      if (payload.scheduleIds.length === 0) {
        toast.error('Selecione ao menos uma parcela');
        return;
      }
      // TODO(schema): payment_notes não tem coluna no banco novo;
      // observação do modal é descartada até existir payments.notes.
      const amountCents = toCents(payload.amount_paid);
      if (amountCents <= 0) {
        toast.error('Informe um valor maior que zero');
        return;
      }

      // registrarPagamento/quitarParcela alocam nas parcelas abertas mais
      // antigas do lançamento (motor). Se a seleção não for exatamente as
      // mais antigas, o dinheiro cairia em outra parcela: barrar e
      // explicar, em vez de quitar a parcela errada em silêncio.
      // TODO(mutacoes): registrarPagamento aceitar scheduleIds para
      // quitar parcela específica fora de ordem.
      const abertasOrdenadas = parcelasReceber
        .filter(
          (parcela) =>
            parcela.schedule.saleId === modalItem.entryId && parcela.openCents > 0
        )
        .sort(
          (a, b) =>
            a.schedule.dueDate.localeCompare(b.schedule.dueDate) ||
            a.schedule.number - b.schedule.number
        );
      const selecionadas = new Set(payload.scheduleIds);
      const maisAntigas = abertasOrdenadas
        .slice(0, selecionadas.size)
        .map((parcela) => parcela.schedule.id);
      if (!maisAntigas.every((id) => selecionadas.has(id))) {
        toast.error(
          'O recebimento quita primeiro as parcelas mais antigas. Selecione a partir da parcela mais antiga em aberto.'
        );
        return;
      }

      setIsSubmitting(true);
      try {
        const clientId = clientIdOfEntry(modalItem.entryId);
        const abertoSelecionadoCents = abertasOrdenadas
          .filter((parcela) => selecionadas.has(parcela.schedule.id))
          .reduce((sum, parcela) => sum + parcela.openCents, 0);

        // Uma parcela pelo saldo exato = quitarParcela; valor diferente
        // (parcial ou a maior, gerando crédito) = registrarPagamento.
        const resultado =
          payload.scheduleIds.length === 1 &&
          amountCents === abertoSelecionadoCents
            ? await quitarParcela(accountId, {
                kind: 'recebimento',
                scheduleId: payload.scheduleIds[0],
                entryId: modalItem.entryId,
                date: payload.payment_date,
                method: payload.payment_method,
                clientId,
              })
            : await registrarPagamento(accountId, {
                kind: 'recebimento',
                entryIds: [modalItem.entryId],
                amountCents,
                date: payload.payment_date,
                method: payload.payment_method,
                clientId,
              });

        await invalidateConta();
        setModalOpen(false);
        if (resultado.creditCents > 0) {
          toast.success(
            `Recebido! Crédito de ${formatBRL(resultado.creditCents)} ficou para o cliente`
          );
        } else {
          toast.success('Recebimento registrado!');
        }
      } catch (error: any) {
        console.error('Erro ao registrar recebimento:', error);
        toast.error('Erro ao registrar recebimento: ' + error.message);
      } finally {
        setIsSubmitting(false);
      }
    },
    [modalItem, accountId, parcelasReceber, clientIdOfEntry, invalidateConta]
  );

  // Estorno é do PAGAMENTO, não da parcela: desfaz cada recebimento que
  // alocou valor nesta parcela e ainda não foi estornado, com linha
  // negativa espelhando as alocações (nada é apagado).
  // Atenção: pagamento em lote (várias parcelas) estorna o lote inteiro.
  const handleEstornar = useCallback(
    async (scheduleId: string) => {
      if (!accountId) {
        toast.error('Crie sua conta antes de estornar');
        return;
      }
      const jaEstornados = new Set(
        raw.pagamentos
          .filter((payment) => payment.kind === 'estorno')
          .map((payment) => payment.reverses_payment_id)
      );
      const paymentIds = [
        ...new Set(
          raw.alocacoes
            .filter(
              (allocation) =>
                allocation.schedule_id === scheduleId &&
                Number(allocation.amount_cents) > 0
            )
            .map((allocation) => allocation.payment_id)
        ),
      ].filter((paymentId) => {
        const payment = raw.pagamentos.find((p) => p.id === paymentId);
        return (
          payment?.kind === 'recebimento' && !jaEstornados.has(paymentId)
        );
      });

      if (paymentIds.length === 0) {
        toast.error('Nenhum recebimento ativo encontrado para esta parcela');
        return;
      }

      setIsSubmitting(true);
      try {
        for (const paymentId of paymentIds) {
          await estornarPagamento(accountId, paymentId, today);
        }
        await invalidateConta();
        toast.success('Estorno registrado. A parcela voltou a ficar em aberto.');
      } catch (error: any) {
        console.error('Erro ao estornar recebimento:', error);
        toast.error('Erro ao estornar: ' + error.message);
      } finally {
        setIsSubmitting(false);
      }
    },
    [accountId, raw.alocacoes, raw.pagamentos, today, invalidateConta]
  );

  // Só vencidas ou vencendo hoje (comportamento atual da tela);
  // cobrancas já traz apenas parcelas com saldo aberto.
  const overdueItems = useMemo(
    () => cobrancas.filter((item) => item.dueDate <= today),
    [cobrancas, today]
  );

  const totalOverdueCents = useMemo(
    () => overdueItems.reduce((sum, item) => sum + item.openAmountCents, 0),
    [overdueItems]
  );

  const sortedItems = useMemo(
    () =>
      [...overdueItems].sort(
        (a, b) =>
          a.dueDate.localeCompare(b.dueDate) ||
          a.installmentCurrent - b.installmentCurrent
      ),
    [overdueItems]
  );

  return (
    <AppLayout>
      <div className="max-w-2xl mx-auto px-4 pb-24 lg:pb-8">
        <h1 className="text-xl font-bold text-foreground pt-4 pb-3">
          Cobranças em Aberto
        </h1>

        <div className="sticky top-0 z-10 -mx-4 px-4 py-3 bg-background/95 backdrop-blur-sm border-b border-border mb-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-destructive font-medium">Total Vencido</p>
              <p className="text-lg font-bold text-destructive">
                {formatBRL(totalOverdueCents)}
              </p>
              {totalCreditCents > 0 && (
                <p className="text-xs text-success font-medium">
                  Crédito de clientes: {formatBRL(totalCreditCents)}
                </p>
              )}
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">
                {overdueItems.length}{' '}
                {overdueItems.length === 1 ? 'cobrança' : 'cobranças'}
              </p>
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="animate-spin text-muted-foreground" size={32} />
          </div>
        ) : precisaCriarConta ? (
          <div className="text-center py-16 text-muted-foreground animate-fade-in">
            <p className="font-medium text-foreground text-lg">
              Conta ainda não criada
            </p>
            <p className="text-sm mt-1">
              Conclua o primeiro acesso para ver suas cobranças.
            </p>
          </div>
        ) : sortedItems.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground animate-fade-in">
            <CheckCircle2 className="mx-auto mb-4 text-success" size={48} />
            <p className="font-medium text-foreground text-lg">Tudo em dia!</p>
            <p className="text-sm mt-1">
              Nenhuma cobrança vencida encontrada neste período.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {sortedItems.map((item) => (
              <ReceivableCard
                key={item.id}
                item={item}
                creditCents={
                  creditByClientId.get(clientIdOfEntry(item.entryId) ?? '') ?? 0
                }
                onReceber={() => handleReceber(item)}
              />
            ))}
          </div>
        )}
      </div>

      {modalItem && (
        <QuitarParcelaModal
          open={modalOpen}
          onOpenChange={setModalOpen}
          title={modalItem.clientName}
          subtitle={modalItem.productName}
          parcelas={modalParcelas}
          isLoadingParcelas={false}
          onConfirmQuitar={handleConfirmQuitar}
          onConfirmEstornar={handleEstornar}
          isSubmitting={isSubmitting}
          isAdmin={isAdmin}
        />
      )}
    </AppLayout>
  );
}
