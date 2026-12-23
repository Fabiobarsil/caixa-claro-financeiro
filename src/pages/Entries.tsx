// CaixaCertus — Lançamentos adaptado à camada de dados nova
// (src/lib/financeiro/useContaFinanceira + mutacoes + financeiro).
//
// Fonte única: lancamentosConsolidados + relatorio do mesmo hook —
// cartões do mês e lista nunca divergem. status_geral é um só por
// lançamento (PAGO | ATRASADO | PARCIAL | PENDENTE, derivado no motor):
// parcial atrasado aparece em Atrasados, não também em Parcialmente
// pagos. Valores em centavos (*_cents) formatados com formatBRL.
//
// TODO(migração): TransactionDetailModal ainda lê/grava a tabela
// `transactions` antiga por dentro e espera o LancamentoConsolidado
// antigo (valores em reais, item_name/item_type/quantity/
// payment_method). Aqui ele recebe um adaptador; editar/salvar dentro
// dele NÃO funciona no banco novo até o modal migrar. Idem
// QuitarParcelaModal: props adaptadas (amount em reais = saldo aberto
// da parcela), mas o payload continua no formato antigo.

import { useMemo, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { toast } from 'sonner';
import AppLayout from '@/components/AppLayout';
import MonthSelector, { type MonthPeriod } from '@/components/dashboard/TimeWindowSelector';
import { cn } from '@/lib/utils';
import {
  Search, Loader2, Receipt, Package,
  ChevronDown, ChevronUp, Plus, DollarSign, TrendingUp,
  TrendingDown, Clock, AlertTriangle, Pencil, RotateCcw, AlertCircle, CircleDashed, CheckCircle
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import TransactionDetailModal from '@/components/TransactionDetailModal';
import QuitarParcelaModal, { type QuitarPayload, type ParcelaItem } from '@/components/QuitarParcelaModal';
import { useAuth } from '@/contexts/AuthContext';
import { useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { addDays, centsToReais, formatBRL, toCents } from '@/lib/financeiro/financeiro';
import { estornarPagamento, registrarPagamento } from '@/lib/financeiro/mutacoes';
// Só o tipo antigo, para o adaptador do TransactionDetailModal (ver TODO acima).
import type { LancamentoConsolidado as LancamentoConsolidadoAntigo } from '@/hooks/useLancamentos';

type Lancamento = ReturnType<typeof useContaFinanceira>['lancamentosConsolidados'][number];

export default function Entries() {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const [search, setSearch] = useState('');
  const [pagosExpanded, setPagosExpanded] = useState(true);
  const [editingEntry, setEditingEntry] = useState<Lancamento | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Quitar modal state
  const [quitarModalOpen, setQuitarModalOpen] = useState(false);
  const [quitarTarget, setQuitarTarget] = useState<Lancamento | null>(null);
  const [parcelas, setParcelas] = useState<ParcelaItem[]>([]);

  // Month period for financial KPIs
  const [monthPeriod, setMonthPeriod] = useState<MonthPeriod>(() => {
    try {
      const saved = localStorage.getItem('entries_month_period');
      if (saved) return JSON.parse(saved);
    } catch {}
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const handleMonthChange = (mp: MonthPeriod) => {
    setMonthPeriod(mp);
    localStorage.setItem('entries_month_period', JSON.stringify(mp));
  };

  // Fonte única: o hook recebe o mês como 'yyyy-MM' (contrato real dele).
  const month = `${monthPeriod.year}-${String(monthPeriod.month + 1).padStart(2, '0')}`;
  const {
    raw,
    today,
    relatorio,
    lancamentosConsolidados,
    isLoading,
    refetch,
  } = useContaFinanceira(month);

  const accountId = raw.conta?.id ?? null;

  // Esta tela é "Vendas e atendimentos": compras/despesas do consolidado
  // ficam na tela de Despesas. Os cartões abaixo usam o relatorio inteiro
  // (caixa/aberto), como antes.
  const lancamentos = useMemo(
    () => lancamentosConsolidados.filter((l) => l.kind === 'venda'),
    [lancamentosConsolidados],
  );

  // Inconsistência derivada: total ≠ pago + pendente (ex.: lançamento sem
  // parcelas ou com parcela cancelada). No motor, parcela nasce somando
  // o total exato, então divergência é dado para conferir, não rotina.
  const inconsistentes = useMemo(
    () =>
      lancamentos.filter(
        (l) => l.total_original_cents !== l.total_pago_cents + l.total_pendente_cents,
      ),
    [lancamentos],
  );

  // Grupos derivados de status_geral/proximo_vencimento (sem duplicar
  // atrasado em parcialmente pagos: PARCIAL só existe sem atraso).
  const em7Dias = addDays(today, 7);
  const atrasados = lancamentos.filter((l) => l.status_geral === 'ATRASADO');
  const vencemEm7Dias = lancamentos.filter(
    (l) =>
      (l.status_geral === 'PENDENTE' || l.status_geral === 'PARCIAL') &&
      l.proximo_vencimento !== null &&
      l.proximo_vencimento >= today &&
      l.proximo_vencimento <= em7Dias,
  );
  const futuros = lancamentos.filter(
    (l) =>
      (l.status_geral === 'PENDENTE' || l.status_geral === 'PARCIAL') &&
      (l.proximo_vencimento === null || l.proximo_vencimento > em7Dias),
  );
  const parcialmentePagos = lancamentos.filter((l) => l.status_geral === 'PARCIAL');
  const pagos = lancamentos.filter((l) => l.status_geral === 'PAGO');

  // Search filter (item_name não existe no banco novo; descrição livre)
  const filterBySearch = (items: Lancamento[]) => {
    if (!search) return items;
    const s = search.toLowerCase();
    return items.filter(
      (l) =>
        l.nome_cliente.toLowerCase().includes(s) ||
        (l.description || '').toLowerCase().includes(s),
    );
  };

  const filteredAtrasados = filterBySearch(atrasados);
  const filteredVence7 = filterBySearch(vencemEm7Dias);
  const filteredFuturos = filterBySearch(futuros);
  const filteredParciais = filterBySearch(parcialmentePagos);
  const filteredPagos = filterBySearch(pagos);

  // Data do último pagamento alocado a cada parcela (para o "Pago em:"
  // do modal). Vem de raw.pagamentos + raw.alocacoes, mesma fonte.
  const paidAtBySchedule = useMemo(() => {
    const paymentById = new Map(raw.pagamentos.map((p) => [p.id, p]));
    const map = new Map<string, string>();
    for (const a of raw.alocacoes) {
      const payment = paymentById.get(a.payment_id);
      if (!payment || payment.kind === 'estorno' || a.amount_cents <= 0) continue;
      const current = map.get(a.schedule_id);
      if (!current || payment.date > current) map.set(a.schedule_id, payment.date);
    }
    return map;
  }, [raw.pagamentos, raw.alocacoes]);

  // Adaptador para o QuitarParcelaModal/TransactionDetailModal:
  // parcela pendente mostra o SALDO ABERTO (parcial não cobra o cheio),
  // parcela paga mostra o que foi pago nela.
  const toParcelaItems = (lanc: Lancamento): ParcelaItem[] =>
    [...lanc.parcelas]
      .sort((a, b) => a.schedule.number - b.schedule.number)
      .map((p) => ({
        id: p.schedule.id,
        entry_id: lanc.id_master,
        installment_number: p.schedule.number,
        installments_total: p.schedule.installmentsTotal,
        due_date: p.schedule.dueDate,
        amount: centsToReais(p.openCents > 0 ? p.openCents : p.paidCents),
        status: p.openCents > 0 ? 'pendente' : 'pago',
        schedule_type: 'installment',
        paid_at: paidAtBySchedule.get(p.schedule.id) ?? null,
      }));

  // Open quitar modal (parcelas já vêm no consolidado; sem nova busca)
  const openQuitarModal = (lanc: Lancamento) => {
    setQuitarTarget(lanc);
    setParcelas(toParcelaItems(lanc));
    setQuitarModalOpen(true);
  };

  const handleConfirmQuitar = async (payload: QuitarPayload) => {
    if (!quitarTarget) return;
    if (!accountId) {
      toast.error('Conta não encontrada');
      return;
    }
    // No banco novo todo lançamento nasce com parcelas (à vista = 1).
    // Sem parcela não há onde alocar: não registrar crédito fantasma.
    if (quitarTarget.qtd_parcelas_total === 0) {
      toast.error('Lançamento sem parcelas — conferir o cadastro antes de quitar');
      return;
    }

    const entry = raw.lancamentos.find((e) => e.id === quitarTarget.id_master);
    setIsSubmitting(true);
    try {
      // UM pagamento alocado às parcelas abertas mais antigas do
      // lançamento (registrarPagamento/applyPayment do motor).
      // TODO(migração): payload.payment_notes não tem coluna no banco
      // novo e é ignorado; e selecionar uma parcela mais nova pulando
      // uma antiga em aberto aloca na antiga primeiro — o modal
      // deveria deixar isso explícito ou a alocação virar por parcela
      // escolhida (quitarParcela tem a mesma limitação hoje).
      const { creditCents } = await registrarPagamento(accountId, {
        kind: quitarTarget.kind === 'venda' ? 'recebimento' : 'pagamento',
        entryIds: [quitarTarget.id_master],
        amountCents: toCents(payload.amount_paid),
        date: payload.payment_date || today,
        method: payload.payment_method || 'pix',
        clientId: entry?.client_id ?? null,
      });
      await refetch();
      setQuitarModalOpen(false);
      setQuitarTarget(null);
      toast.success('Pagamento registrado!');
      if (creditCents > 0) {
        toast.info(`Sobra de ${formatBRL(creditCents)} ficou como crédito do cliente`);
      }
    } catch (error) {
      console.error('Erro ao registrar pagamento:', error);
      toast.error('Erro ao registrar pagamento');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Pagamentos (não estornos, ainda não estornados) alocados às
  // parcelas informadas, do mais recente para o mais antigo.
  const pagamentosAlocados = (scheduleIds: string[]) => {
    const ids = new Set(scheduleIds);
    const paymentById = new Map(raw.pagamentos.map((p) => [p.id, p]));
    const jaEstornados = new Set(
      raw.pagamentos
        .filter((p) => p.kind === 'estorno' && p.reverses_payment_id)
        .map((p) => p.reverses_payment_id as string),
    );
    const encontrados = new Map<string, (typeof raw.pagamentos)[number]>();
    for (const a of raw.alocacoes) {
      if (!ids.has(a.schedule_id) || a.amount_cents <= 0) continue;
      const payment = paymentById.get(a.payment_id);
      if (!payment || payment.kind === 'estorno' || jaEstornados.has(payment.id)) continue;
      encontrados.set(payment.id, payment);
    }
    return [...encontrados.values()].sort((a, b) => b.date.localeCompare(a.date));
  };

  // Reverter = estornarPagamento (linha nova negativa espelhando as
  // alocações; nunca voltar status na mão).
  // TODO(migração): o modal pede estorno por parcela, mas o estorno é
  // do PAGAMENTO inteiro — se ele foi alocado a mais de uma parcela
  // (quitação em lote), todas voltam. E parcela paga em mais de um
  // pagamento estorna só o mais recente por clique. O modal deveria
  // listar pagamentos, não parcelas, para essa ação.
  const handleEstornar = async (scheduleId: string) => {
    if (!accountId) {
      toast.error('Conta não encontrada');
      return;
    }
    const [ultimo] = pagamentosAlocados([scheduleId]);
    if (!ultimo) {
      toast.error('Nenhum pagamento encontrado para estornar');
      return;
    }
    setIsSubmitting(true);
    try {
      await estornarPagamento(accountId, ultimo.id, today);
      await refetch();
      toast.success('Pagamento estornado');
      // Atualiza as parcelas do modal com a fonte já recarregada na
      // próxima abertura; fecha para não mostrar estado velho.
      setQuitarModalOpen(false);
      setQuitarTarget(null);
    } catch (error) {
      console.error('Erro ao estornar pagamento:', error);
      toast.error('Erro ao estornar pagamento');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Desfazer pagamento de lançamento pago (antes revertTransaction):
  // estorna todos os pagamentos alocados às parcelas dele.
  const handleRevertTransaction = async (lanc: Lancamento) => {
    if (!accountId) {
      toast.error('Conta não encontrada');
      return;
    }
    const pagamentos = pagamentosAlocados(lanc.parcelas.map((p) => p.schedule.id));
    if (pagamentos.length === 0) {
      toast.error('Nenhum pagamento encontrado para desfazer');
      return;
    }
    setIsSubmitting(true);
    try {
      for (const payment of pagamentos) {
        await estornarPagamento(accountId, payment.id, today);
      }
      await refetch();
      toast.success('Pagamento revertido para pendente');
    } catch (error) {
      console.error('Erro ao reverter pagamento:', error);
      toast.error('Erro ao reverter pagamento');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Adaptador do TransactionDetailModal (formato antigo, em reais).
  const editingEntryAntigo: LancamentoConsolidadoAntigo | null = editingEntry
    ? {
        id_master: editingEntry.id_master,
        account_id: editingEntry.account_id,
        nome_cliente: editingEntry.nome_cliente,
        description: editingEntry.description,
        item_name: editingEntry.description,
        item_type: null,
        data_venda: editingEntry.data_venda,
        payment_method: null,
        quantity: 1,
        total_original: centsToReais(editingEntry.total_original_cents),
        total_pago: centsToReais(editingEntry.total_pago_cents),
        total_pendente: centsToReais(editingEntry.total_pendente_cents),
        total_atrasado: centsToReais(editingEntry.total_atrasado_cents),
        proximo_vencimento: editingEntry.proximo_vencimento,
        qtd_parcelas_total: editingEntry.qtd_parcelas_total,
        qtd_parcelas_pagas: editingEntry.qtd_parcelas_pagas,
        qtd_parcelas_pendentes: editingEntry.qtd_parcelas_pendentes,
        status_geral: editingEntry.status_geral,
        inconsistente:
          editingEntry.total_original_cents !==
          editingEntry.total_pago_cents + editingEntry.total_pendente_cents,
      }
    : null;

  return (
    <AppLayout>
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="flex items-start justify-between mb-4">
          <div>
            <h1 className="text-xl font-bold text-foreground">Lançamentos</h1>
            <p className="text-sm text-muted-foreground">Vendas e atendimentos</p>
          </div>
          <div className="flex items-center gap-2">
            <MonthSelector value={monthPeriod} onChange={handleMonthChange} />
            <Button variant="success" onClick={() => navigate('/lancamentos/novo')} className="hidden lg:flex">
              <Plus className="mr-2 h-4 w-4" />
              Novo Lançamento
            </Button>
          </div>
        </div>

        {/* Financial KPI Cards — mesma fonte da lista (relatorio):
            recebido/despesas/lucro = caixa do mês; a receber = aberto
            acumulado (mês zerado continua mostrando o vencido). */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          <div className="bg-success/10 rounded-xl p-3">
            <div className="flex items-center gap-2 mb-1">
              <TrendingUp className="h-4 w-4 text-success" />
              <p className="text-xs text-muted-foreground">Recebido</p>
            </div>
            <p className="text-lg font-bold text-success">
              {isLoading ? '...' : formatBRL(relatorio.caixa.receivedCents)}
            </p>
          </div>
          <div className="bg-warning/10 rounded-xl p-3">
            <div className="flex items-center gap-2 mb-1">
              <Clock className="h-4 w-4 text-warning" />
              <p className="text-xs text-muted-foreground">A Receber</p>
            </div>
            <p className="text-lg font-bold text-warning">
              {isLoading ? '...' : formatBRL(relatorio.aberto.receivable.totalCents)}
            </p>
            {!isLoading && relatorio.aberto.receivable.overdueCents > 0 && (
              <p className="text-xs text-destructive mt-0.5">
                inclui {formatBRL(relatorio.aberto.receivable.overdueCents)} em atraso
              </p>
            )}
          </div>
          <div className="bg-destructive/10 rounded-xl p-3">
            <div className="flex items-center gap-2 mb-1">
              <TrendingDown className="h-4 w-4 text-destructive" />
              <p className="text-xs text-muted-foreground">Despesas</p>
            </div>
            <p className="text-lg font-bold text-destructive">
              {isLoading ? '...' : formatBRL(relatorio.caixa.paidCents)}
            </p>
          </div>
          <div className="bg-primary/10 rounded-xl p-3">
            <div className="flex items-center gap-2 mb-1">
              <DollarSign className="h-4 w-4 text-primary" />
              <p className="text-xs text-muted-foreground">Lucro</p>
            </div>
            <p className={cn("text-lg font-bold", relatorio.caixa.balanceCents >= 0 ? "text-success" : "text-destructive")}>
              {isLoading ? '...' : formatBRL(relatorio.caixa.balanceCents)}
            </p>
          </div>
        </div>

        {/* Search */}
        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={18} />
          <Input
            type="text"
            placeholder="Buscar cliente ou serviço..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10 h-11 bg-card"
          />
        </div>

        {/* Cobranças Link */}
        <div className="flex gap-2 mb-4">
          <Link
            to="/cobrancas"
            className="px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors bg-destructive/10 text-destructive hover:bg-destructive/20 flex items-center gap-1.5"
          >
            <AlertTriangle size={14} />
            Cobranças
          </Link>
        </div>

        {/* Inconsistency alert */}
        {inconsistentes.length > 0 && isAdmin && (
          <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-3 mb-4 flex items-start gap-2">
            <AlertCircle className="h-5 w-5 text-destructive mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium text-destructive">Inconsistência detectada</p>
              <p className="text-xs text-muted-foreground">
                {inconsistentes.length} lançamento(s) com divergência entre total original e soma de parcelas.
              </p>
            </div>
          </div>
        )}

        {/* Entries grouped */}
        <div className="flex-1 overflow-auto -mx-4 px-4 pb-36 space-y-6">
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : lancamentos.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground animate-fade-in">
              <Receipt size={48} className="mb-4 opacity-40" />
              <p className="text-center font-medium text-foreground text-lg">Nenhum lançamento encontrado</p>
              <p className="text-sm text-center mt-1 max-w-xs">
                Registre serviços prestados, produtos vendidos ou parcelas a receber.
              </p>
              <Button variant="success" className="mt-5" onClick={() => navigate('/lancamentos/novo')}>
                <Plus className="mr-2 h-4 w-4" />
                Criar primeiro lançamento
              </Button>
            </div>
          ) : (
            <>
              {/* ATRASADOS */}
              <LancamentoGroup
                title="Atrasados"
                icon={<AlertTriangle className="h-4 w-4 text-destructive" />}
                items={filteredAtrasados}
                variant="destructive"
                onPayment={openQuitarModal}
                onEdit={setEditingEntry}
                onRevert={handleRevertTransaction}
                isAdmin={isAdmin}
                defaultOpen
              />

              {/* VENCEM EM 7 DIAS */}
              <LancamentoGroup
                title="Vencem em 7 dias"
                icon={<Clock className="h-4 w-4 text-warning" />}
                items={filteredVence7}
                variant="warning"
                onPayment={openQuitarModal}
                onEdit={setEditingEntry}
                onRevert={handleRevertTransaction}
                isAdmin={isAdmin}
                defaultOpen
              />

              {/* FUTUROS */}
              <LancamentoGroup
                title="Futuros"
                icon={<TrendingUp className="h-4 w-4 text-primary" />}
                items={filteredFuturos}
                variant="primary"
                onPayment={openQuitarModal}
                onEdit={setEditingEntry}
                onRevert={handleRevertTransaction}
                isAdmin={isAdmin}
                defaultOpen
              />

              {/* PARCIALMENTE PAGOS (só PARCIAL: parcial atrasado já
                  está em Atrasados, sem duplicar) */}
              <LancamentoGroup
                title="Parcialmente pagos"
                icon={<CircleDashed className="h-4 w-4 text-warning" />}
                items={filteredParciais}
                variant="warning"
                onPayment={openQuitarModal}
                onEdit={setEditingEntry}
                onRevert={handleRevertTransaction}
                isAdmin={isAdmin}
                defaultOpen
              />

              {/* PAGOS (collapsed by default) */}
              {filteredPagos.length > 0 && (
                <div>
                  <button
                    onClick={() => setPagosExpanded(!pagosExpanded)}
                    className="flex items-center gap-2 w-full mb-2"
                  >
                    <CheckCircle className="h-4 w-4 text-success" />
                    <span className="text-sm font-semibold text-foreground">
                      Pagos ({filteredPagos.length})
                    </span>
                    {pagosExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                  {pagosExpanded && (
                    <div className="space-y-2">
                      {filteredPagos.map(lanc => (
                        <LancamentoCard
                          key={lanc.id_master}
                          lanc={lanc}
                          onPayment={openQuitarModal}
                          onEdit={setEditingEntry}
                          onRevert={handleRevertTransaction}
                          isAdmin={isAdmin}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Transaction Detail Modal */}
        <TransactionDetailModal
          open={!!editingEntry}
          onOpenChange={(open) => !open && setEditingEntry(null)}
          lancamento={editingEntryAntigo}
          fetchParcelas={async (entryId) => {
            const lanc = lancamentos.find((l) => l.id_master === entryId);
            return lanc ? toParcelaItems(lanc) : [];
          }}
          onEstornar={async (scheduleId) => { await handleEstornar(scheduleId); }}
          isAdmin={isAdmin}
        />

        {/* Quitar Modal */}
        <QuitarParcelaModal
          open={quitarModalOpen}
          onOpenChange={setQuitarModalOpen}
          title={quitarTarget?.nome_cliente || ''}
          subtitle={quitarTarget?.description || undefined}
          parcelas={parcelas}
          isLoadingParcelas={false}
          singleTransactionId={
            quitarTarget && quitarTarget.qtd_parcelas_total === 0
              ? quitarTarget.id_master
              : undefined
          }
          singleTransactionAmount={
            quitarTarget && quitarTarget.qtd_parcelas_total === 0
              ? centsToReais(quitarTarget.total_pendente_cents)
              : undefined
          }
          onConfirmQuitar={handleConfirmQuitar}
          onConfirmEstornar={isAdmin ? handleEstornar : undefined}
          isSubmitting={isSubmitting}
          isAdmin={isAdmin}
        />
      </div>
    </AppLayout>
  );
}

// Group component
interface LancamentoGroupProps {
  title: string;
  icon: React.ReactNode;
  items: Lancamento[];
  variant: 'destructive' | 'warning' | 'primary';
  onPayment: (lanc: Lancamento) => void;
  onEdit: (lanc: Lancamento) => void;
  onRevert: (lanc: Lancamento) => void;
  isAdmin: boolean;
  defaultOpen?: boolean;
}

function LancamentoGroup({ title, icon, items, onPayment, onEdit, onRevert, isAdmin, defaultOpen }: LancamentoGroupProps) {
  const [open, setOpen] = useState(defaultOpen ?? true);

  if (items.length === 0) return null;

  return (
    <div>
      <button onClick={() => setOpen(!open)} className="flex items-center gap-2 w-full mb-2">
        {icon}
        <span className="text-sm font-semibold text-foreground">
          {title} ({items.length})
        </span>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {open && (
        <div className="space-y-2">
          {items.map(lanc => (
            <LancamentoCard
              key={lanc.id_master}
              lanc={lanc}
              onPayment={onPayment}
              onEdit={onEdit}
              onRevert={onRevert}
              isAdmin={isAdmin}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Card component
interface LancamentoCardProps {
  lanc: Lancamento;
  onPayment: (lanc: Lancamento) => void;
  onEdit: (lanc: Lancamento) => void;
  onRevert: (lanc: Lancamento) => void;
  isAdmin: boolean;
}

function LancamentoCard({ lanc, onPayment, onEdit, onRevert, isAdmin }: LancamentoCardProps) {
  // Botão Quitar some somente quando tudo estiver pago (status único
  // do motor + nenhum saldo/parcela em aberto).
  const isPago = lanc.status_geral === 'PAGO'
    && lanc.total_pendente_cents === 0
    && lanc.qtd_parcelas_pendentes === 0;
  const isAtrasado = lanc.status_geral === 'ATRASADO';
  const inconsistente =
    lanc.total_original_cents !== lanc.total_pago_cents + lanc.total_pendente_cents;

  const statusBadge = (() => {
    if (isPago) return { label: 'Pago', className: 'text-success bg-success/10' };
    if (isAtrasado) return { label: 'Atrasado', className: 'text-destructive bg-destructive/10' };
    if (lanc.status_geral === 'PARCIAL') return { label: 'Parcial', className: 'text-warning bg-warning/10' };
    return { label: 'Pendente', className: 'text-warning bg-warning/10' };
  })();

  return (
    <div className={cn(
      "bg-card rounded-xl p-4 flex flex-col gap-3 border border-transparent",
      isAtrasado && "border-l-4 border-l-destructive",
      inconsistente && "border-destructive/50"
    )}>
      <div className="flex items-center gap-3">
        {/* TODO(migração): item_type (serviço/produto) não existe no
            lançamento novo; ícone fixo até a descrição/kind cobrir. */}
        <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-accent text-accent-foreground">
          <Package size={20} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium text-foreground truncate">{lanc.nome_cliente}</p>
          <p className="text-sm text-muted-foreground truncate">
            {lanc.description || 'Item não informado'}
          </p>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <span className="text-xs text-muted-foreground">
              {format(parseISO(lanc.data_venda), 'dd MMM', { locale: ptBR })}
            </span>
            {/* TODO(migração): payment_method/quantity não existem no
                lançamento novo (método fica no pagamento); removidos
                do card até derivar do último pagamento. */}
            {lanc.qtd_parcelas_total > 1 && (
              <>
                <span className="text-xs text-muted-foreground">•</span>
                <span className="text-xs text-muted-foreground">
                  {lanc.qtd_parcelas_pagas}/{lanc.qtd_parcelas_total} pagas
                </span>
              </>
            )}
          </div>
        </div>
        <div className="text-right flex flex-col items-end gap-1 shrink-0">
          {/* Main value: saldo pendente em centavos */}
          <p className={cn("font-bold text-lg", isAtrasado ? "text-destructive" : "text-foreground")}>
            {formatBRL(isPago ? lanc.total_original_cents : lanc.total_pendente_cents)}
          </p>
          {/* Details */}
          {!isPago && lanc.total_pago_cents > 0 && (
            <p className="text-xs text-muted-foreground">
              Pago: {formatBRL(lanc.total_pago_cents)}
            </p>
          )}
          {!isPago && (
            <p className="text-xs text-muted-foreground">
              Total: {formatBRL(lanc.total_original_cents)}
            </p>
          )}
          <span className={cn('text-xs font-medium px-2 py-0.5 rounded-full', statusBadge.className)}>
            {statusBadge.label}
          </span>
        </div>
      </div>

      {/* Next due date for pending */}
      {!isPago && lanc.proximo_vencimento && (
        <div className="text-xs text-muted-foreground flex items-center gap-1">
          <Clock size={12} />
          Próx. vencimento: {format(parseISO(lanc.proximo_vencimento), 'dd/MM/yyyy')}
          {lanc.total_atrasado_cents > 0 && (
            <span className="text-destructive font-medium ml-2">
              ({formatBRL(lanc.total_atrasado_cents)} em atraso)
            </span>
          )}
        </div>
      )}

      {/* Inconsistency warning */}
      {inconsistente && isAdmin && (
        <div className="text-xs text-destructive flex items-center gap-1">
          <AlertCircle size={12} />
          Inconsistência: total ≠ pago + pendente
        </div>
      )}

      {/* Actions */}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => onEdit(lanc)} className="text-muted-foreground hover:text-foreground">
          <Pencil className="mr-1.5 h-3.5 w-3.5" />
          Editar
        </Button>
        {!isPago ? (
          <Button
            variant="success"
            size="sm"
            onClick={() => onPayment(lanc)}
          >
            <DollarSign className="mr-1.5 h-3.5 w-3.5" />
            Quitar
          </Button>
        ) : isAdmin && (
          lanc.qtd_parcelas_total > 1 ? (
            // Parceled: open modal to pick which installment to revert
            <Button
              variant="outline"
              size="sm"
              onClick={() => onPayment(lanc)}
              className="text-muted-foreground hover:text-destructive hover:border-destructive/30"
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              Estornar
            </Button>
          ) : (
            // Standalone: revert directly
            <Button
              variant="outline"
              size="sm"
              onClick={() => onRevert(lanc)}
              className="text-muted-foreground hover:text-destructive hover:border-destructive/30"
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              Desfazer Pagamento
            </Button>
          )
        )}
      </div>
    </div>
  );
}
