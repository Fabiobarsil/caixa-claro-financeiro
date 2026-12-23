// CaixaCertus — Despesas adaptada à camada de dados nova (banco novo).
// Leitura: useContaFinanceira — despesas são lançamentos kind='despesa'
// (lancamentosConsolidados) e a lista do mês mostra as parcelas que
// vencem no mês (parcelasPagar), uma linha por parcela: despesa à vista
// continua uma linha só, como na tela original.
// Escrita: criarLancamentoParcelado (à vista ou parcelada, parcelas do
// motor), registrarPagamento({ kind: 'pagamento' }) para pagar e
// estornarPagamento para desfazer. Status é DERIVADO dos pagamentos —
// não existe mais toggleStatus nem status digitado na mão.
// Totais: "Já Pago" = relatorio.caixa.paidCents (caixa do mês) e
// "A Pagar" = relatorio.aberto.payable.totalCents (aberto acumulado,
// vencido de mês anterior nunca some). "Total" = despesas lançadas no
// mês (competência). São visões diferentes de propósito — ver legenda
// embaixo do cartão. Layout e textos preservados da tela original.
//
// ESCOLHA categoria/type (banco novo não tem essas colunas em entries):
// - category vai em entries.description ("Categoria — observações"),
//   porque é o rótulo que a Raquel reconhece na lista e no ícone.
// - type (fixa/variável) SAIU do formulário e da lista: "fixa" antiga
//   não gerava recorrência nenhuma, era só um rótulo.
// TODO(schema): se categoria/tipo voltarem a importar (relatório por
// categoria, despesa fixa recorrente de verdade), criar colunas
// category/type em entries e migrar o prefixo da description.
import { useState, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import AppLayout from '@/components/AppLayout';
import { useAuth } from '@/contexts/AuthContext';
import {
  useContaFinanceira,
  CONTA_FINANCEIRA_KEY,
} from '@/lib/financeiro/useContaFinanceira';
import {
  cancelarLancamento,
  criarLancamentoParcelado,
  estornarPagamento,
  registrarPagamento,
} from '@/lib/financeiro/mutacoes';
import { formatBRL, splitInstallments, toCents } from '@/lib/financeiro/financeiro';
import { formatShortDate } from '@/lib/formatters';
import MonthSelector, { type MonthPeriod } from '@/components/dashboard/TimeWindowSelector';
import {
  Home,
  Megaphone,
  Package,
  Car,
  MoreHorizontal,
  Plus,
  Loader2,
  CheckCircle2,
  Circle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import SmartValueInput from '@/components/ui/smart-value-input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';

// ── Tipos derivados do hook único (sem inventar interface paralela) ──

type ContaFinanceira = ReturnType<typeof useContaFinanceira>;
type DespesaConsolidada = ContaFinanceira['lancamentosConsolidados'][number];
type ParcelaPagar = ContaFinanceira['parcelasPagar'][number];

// ── Helpers ──────────────────────────────────────────────

const categoryIcons: Record<string, typeof Home> = {
  aluguel: Home,
  anuncios: Megaphone,
  materiais: Package,
  transporte: Car,
  outros: MoreHorizontal,
};

function getCategoryIcon(category: string): typeof Home {
  const lc = category.toLowerCase();
  for (const [key, icon] of Object.entries(categoryIcons)) {
    if (lc.includes(key)) return icon;
  }
  return MoreHorizontal;
}

// description guarda "Categoria — observações" (ver escolha no topo).
function categoriaDe(description: string | null): string {
  return (description ?? '').split(' — ')[0].trim() || 'Despesa';
}

function observacoesDe(description: string | null): string {
  const partes = (description ?? '').split(' — ');
  return partes.slice(1).join(' — ').trim();
}

function getDaysUntil(dateStr: string, today: string): number {
  const target = new Date(dateStr + 'T00:00:00');
  const base = new Date(today + 'T00:00:00');
  return Math.ceil((target.getTime() - base.getTime()) / (1000 * 60 * 60 * 24));
}

// ── Filter type ──────────────────────────────────────────

type FilterTab = 'todas' | 'a_pagar' | 'pagas';

// ── Form types ───────────────────────────────────────────

interface ExpenseFormData {
  category: string;
  value: string;
  date: string;
  // 'pago' = já paguei (quita o total ao salvar); 'pendente' = ainda
  // vou pagar (fica em aberto nas parcelas). Não é status gravado:
  // vira pagamento registrado ou ausência dele.
  status: 'pago' | 'pendente';
  installments: string;
  notes: string;
}

const initialFormData: ExpenseFormData = {
  category: '',
  value: '',
  date: new Date().toISOString().split('T')[0],
  status: 'pago',
  installments: '1',
  notes: '',
};

// ── Status Badge Component (status derivado da parcela) ──

function ExpenseStatusBadge({ parcela, today }: { parcela: ParcelaPagar; today: string }) {
  if (parcela.status === 'paga') {
    return (
      <Badge className="bg-success/15 text-success border-success/25 hover:bg-success/15 text-[11px] px-2 py-0.5">
        Pago
      </Badge>
    );
  }

  if (parcela.overdue) {
    return (
      <Badge className="bg-destructive/15 text-destructive border-destructive/25 hover:bg-destructive/15 text-[11px] px-2 py-0.5">
        Atrasado
      </Badge>
    );
  }

  if (parcela.status === 'parcial') {
    return (
      <Badge className="bg-warning/15 text-warning border-warning/25 hover:bg-warning/15 text-[11px] px-2 py-0.5">
        Parcial
      </Badge>
    );
  }

  const days = getDaysUntil(parcela.schedule.dueDate, today);
  const label = days === 0 ? 'Vence hoje' : days === 1 ? 'Vence amanhã' : `Vence em ${days}d`;

  return (
    <Badge className="bg-warning/15 text-warning border-warning/25 hover:bg-warning/15 text-[11px] px-2 py-0.5">
      {label}
    </Badge>
  );
}

// ── Main Page ────────────────────────────────────────────

export default function Expenses() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const now = new Date();
  const [monthPeriod, setMonthPeriod] = useState<MonthPeriod>({
    year: Number(searchParams.get('y')) || now.getFullYear(),
    month: searchParams.has('m') ? Number(searchParams.get('m')) : now.getMonth(),
  });

  const handleMonthChange = (mp: MonthPeriod) => {
    setMonthPeriod(mp);
    setSearchParams({ y: String(mp.year), m: String(mp.month) });
  };

  const month = `${monthPeriod.year}-${String(monthPeriod.month + 1).padStart(2, '0')}`;
  const {
    lancamentosConsolidados,
    parcelasPagar,
    relatorio,
    raw,
    today,
    monthStart,
    monthEnd,
    precisaCriarConta,
    isLoading,
    error,
    refetch,
  } = useContaFinanceira(month);

  const accountId = raw.conta?.id ?? null;

  const [activeTab, setActiveTab] = useState<FilterTab>('todas');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isCancelDialogOpen, setIsCancelDialogOpen] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState<DespesaConsolidada | null>(null);
  const [formData, setFormData] = useState<ExpenseFormData>(initialFormData);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // TODO(auth): isAdmin vem do AuthContext atual (profiles/user_roles do
  // banco antigo) e só controla quem pode cancelar despesa. O banco novo
  // não tem papel admin/assinatura (fora do MVP, ver MAPA-ADAPTACAO):
  // revisar este gate quando auth/assinatura forem desenhados — hoje a
  // dona pode estar como 'operador' e ficar sem o botão.
  const isAdmin = user?.role === 'admin';

  const invalidateConta = () =>
    queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });

  // ── Despesas (consolidado) e parcelas do mês ──
  const despesas = useMemo(
    () => lancamentosConsolidados.filter((l) => l.kind === 'despesa'),
    [lancamentosConsolidados]
  );

  // Total do cartão: despesas lançadas no mês (competência).
  const totalExpensesCents = useMemo(
    () =>
      despesas
        .filter((d) => d.data_venda >= monthStart && d.data_venda <= monthEnd)
        .reduce((sum, d) => sum + d.total_original_cents, 0),
    [despesas, monthStart, monthEnd]
  );
  // Já Pago: caixa do mês. A Pagar: aberto acumulado (com vencidos).
  // TODO(relatorio): paidCents/payable somam despesa E compra
  // (kind != 'venda'); se compras entrarem na tela de lançamentos, estes
  // cartões passam a incluir compra junto — separar no hook se precisar
  // de total só de despesa.
  const totalPaidCents = relatorio.caixa.paidCents;
  const totalPendingCents = relatorio.aberto.payable.totalCents;

  // Uma linha por parcela que vence no mês selecionado.
  const parcelasDoMes = useMemo(
    () =>
      parcelasPagar
        .filter(
          (p) =>
            p.entry?.kind === 'despesa' &&
            p.schedule.dueDate >= monthStart &&
            p.schedule.dueDate <= monthEnd
        )
        .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate)),
    [parcelasPagar, monthStart, monthEnd]
  );

  const filteredParcelas = useMemo(() => {
    if (activeTab === 'todas') return parcelasDoMes;
    if (activeTab === 'pagas') return parcelasDoMes.filter((p) => p.status === 'paga');
    // a_pagar = em aberto (atrasadas + a vencer + parciais)
    return parcelasDoMes.filter((p) => p.openCents > 0);
  }, [parcelasDoMes, activeTab]);

  // Mantém o detalhe aberto sincronizado depois de pagar/estornar.
  const selectedAtual = selectedExpense
    ? despesas.find((d) => d.id_master === selectedExpense.id_master) ?? selectedExpense
    : null;

  // ── Pagamento / estorno ──

  // Pagamentos ativos (kind='pagamento', ainda não estornados) que
  // alocaram valor nas parcelas informadas.
  const pagamentosAtivosDe = (scheduleIds: string[]): string[] => {
    const jaEstornados = new Set(
      raw.pagamentos
        .filter((payment) => payment.kind === 'estorno')
        .map((payment) => payment.reverses_payment_id)
    );
    return [
      ...new Set(
        raw.alocacoes
          .filter(
            (allocation) =>
              scheduleIds.includes(allocation.schedule_id) &&
              Number(allocation.amount_cents) > 0
          )
          .map((allocation) => allocation.payment_id)
      ),
    ].filter((paymentId) => {
      const payment = raw.pagamentos.find((p) => p.id === paymentId);
      return payment?.kind === 'pagamento' && !jaEstornados.has(paymentId);
    });
  };

  // Desfazer = estorno (linha negativa espelhando o pagamento; nada é
  // apagado). Atenção: pagamento que quitou várias parcelas de uma vez
  // estorna o lote inteiro — é o comportamento do motor.
  const estornarPagamentos = async (paymentIds: string[], busy: string) => {
    if (!accountId) {
      toast.error('Crie sua conta antes de desfazer o pagamento');
      return;
    }
    if (paymentIds.length === 0) {
      toast.error('Nenhum pagamento ativo encontrado para desfazer');
      return;
    }
    setBusyKey(busy);
    try {
      for (const paymentId of paymentIds) {
        await estornarPagamento(accountId, paymentId, today);
      }
      await invalidateConta();
      toast.success('Pagamento desfeito. A despesa voltou a ficar em aberto.');
    } catch (err: any) {
      console.error('Erro ao estornar pagamento:', err);
      toast.error('Erro ao desfazer pagamento: ' + err.message);
    } finally {
      setBusyKey(null);
    }
  };

  // Pagar uma parcela pelo saldo aberto dela. registrarPagamento aloca
  // nas parcelas abertas mais antigas primeiro, então só pagamos a
  // parcela mais antiga em aberto da despesa — pagar uma posterior com
  // anterior aberta alocaria na anterior e a linha clicada não mudaria.
  const pagarParcela = async (parcela: ParcelaPagar) => {
    if (!accountId || !parcela.entry) {
      toast.error('Crie sua conta antes de pagar');
      return;
    }
    const maisAntigaAberta = parcelasPagar
      .filter((p) => p.schedule.saleId === parcela.schedule.saleId && p.openCents > 0)
      .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate))[0];
    if (maisAntigaAberta && maisAntigaAberta.schedule.id !== parcela.schedule.id) {
      toast.error(
        `Pague primeiro a parcela anterior, que vence em ${formatShortDate(
          new Date(maisAntigaAberta.schedule.dueDate + 'T00:00:00')
        )}`
      );
      return;
    }
    setBusyKey(parcela.schedule.id);
    try {
      await registrarPagamento(accountId, {
        kind: 'pagamento',
        entryIds: [parcela.schedule.saleId],
        amountCents: parcela.openCents,
        date: today,
      });
      await invalidateConta();
      toast.success('Despesa marcada como paga');
    } catch (err: any) {
      console.error('Erro ao pagar despesa:', err);
      toast.error('Erro ao pagar despesa: ' + err.message);
    } finally {
      setBusyKey(null);
    }
  };

  // Botão redondo da linha: em aberto paga a parcela; paga desfaz
  // (estorno). Sem toggleStatus — o estado muda porque o dinheiro muda.
  const handleToggleParcela = (e: React.MouseEvent, parcela: ParcelaPagar) => {
    e.stopPropagation();
    if (busyKey) return;
    if (parcela.openCents > 0) {
      void pagarParcela(parcela);
    } else {
      void estornarPagamentos(pagamentosAtivosDe([parcela.schedule.id]), parcela.schedule.id);
    }
  };

  // ── Handlers ──
  const handleOpenCreateModal = () => {
    if (!user) { toast.error('Faça login novamente'); return; }
    if (!accountId) { toast.error('Conclua o primeiro acesso para registrar despesas'); return; }
    setFormData({ ...initialFormData, date: today });
    setIsCreateModalOpen(true);
  };

  const handleOpenDetailModal = (parcela: ParcelaPagar) => {
    if (!user) { toast.error('Faça login novamente'); return; }
    const despesa = despesas.find((d) => d.id_master === parcela.schedule.saleId);
    if (!despesa) return;
    setSelectedExpense(despesa);
    setIsDetailModalOpen(true);
  };

  const handleCloseModals = () => {
    setIsCreateModalOpen(false);
    setIsDetailModalOpen(false);
    setSelectedExpense(null);
    setFormData(initialFormData);
  };

  const handleCreate = async () => {
    if (!accountId) {
      toast.error('Conclua o primeiro acesso para registrar despesas');
      return;
    }
    if (!formData.category.trim() || !formData.value) {
      toast.error('Preencha todos os campos obrigatórios'); return;
    }
    let totalCents: number;
    try {
      totalCents = toCents(formData.value);
    } catch {
      toast.error('Valor inválido'); return;
    }
    if (totalCents <= 0) { toast.error('Valor inválido'); return; }

    const installments = Number(formData.installments);
    if (!Number.isInteger(installments) || installments < 1 || installments > 60) {
      toast.error('Quantidade de parcelas inválida'); return;
    }
    if (!formData.date) { toast.error('Informe a data'); return; }

    const description = formData.notes.trim()
      ? `${formData.category.trim()} — ${formData.notes.trim()}`
      : formData.category.trim();

    setBusyKey('create');
    try {
      // TODO(data): o formulário tem uma data só (como o original), que
      // vira competência do lançamento E vencimento da 1ª parcela. Se um
      // dia precisar separar "comprei dia X, vence dia Y", abrir os dois
      // campos — criarLancamentoParcelado já aceita date/firstDueDate.
      const { entry } = await criarLancamentoParcelado(accountId, {
        kind: 'despesa',
        description,
        totalCents,
        date: formData.date,
        installments,
        firstDueDate: formData.date,
      });
      if (formData.status === 'pago') {
        // "Pago" quita o total na data informada (todas as parcelas).
        // Se o pagamento falhar, a despesa fica lançada em aberto e dá
        // para pagar pelo botão da linha — nada some.
        await registrarPagamento(accountId, {
          kind: 'pagamento',
          entryIds: [entry.id],
          amountCents: totalCents,
          date: formData.date,
        });
      }
      await invalidateConta();
      toast.success('Despesa criada com sucesso!');
      handleCloseModals();
    } catch (err: any) {
      console.error('Erro ao criar despesa:', err);
      toast.error(`Erro ao salvar despesa: ${err.message}`);
      await invalidateConta();
    } finally {
      setBusyKey(null);
    }
  };

  // Cancelar substitui o "Excluir" antigo: marca cancelled no lançamento
  // e nas parcelas, histórico fica guardado (cancelarLancamento).
  // TODO(mutacoes): não existe atualizarLancamento — corrigir valor/data
  // de despesa lançada hoje é cancelar e lançar de novo. Criar a mutação
  // (com regra para despesa já paga) se a edição voltar a ser necessária.
  const handleCancelExpense = async () => {
    if (!selectedAtual) return;
    setBusyKey('cancel');
    try {
      await cancelarLancamento(selectedAtual.id_master);
      await invalidateConta();
      toast.success('Despesa cancelada');
      setIsCancelDialogOpen(false);
      handleCloseModals();
    } catch (err: any) {
      console.error('Erro ao cancelar despesa:', err);
      toast.error('Erro ao cancelar despesa: ' + err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleInputChange = (field: keyof ExpenseFormData, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const tabs: { key: FilterTab; label: string }[] = [
    { key: 'todas', label: 'Todas' },
    { key: 'a_pagar', label: 'A Pagar' },
    { key: 'pagas', label: 'Pagas' },
  ];

  return (
    <AppLayout showFab={false}>
      <div className="px-4 pt-4 pb-24">
        {/* Header */}
        <div className="flex items-center justify-between mb-2">
          <div>
            <h1 className="text-xl font-bold text-foreground">Despesas</h1>
            <p className="text-sm text-muted-foreground">Controle de gastos</p>
          </div>
          <Button
            variant="success"
            size="icon"
            className="rounded-full"
            onClick={handleOpenCreateModal}
          >
            <Plus size={20} />
          </Button>
        </div>

        {/* Month Selector */}
        <div className="flex justify-center mb-4">
          <MonthSelector value={monthPeriod} onChange={handleMonthChange} />
        </div>

        {/* Summary Card */}
        <div className="bg-card rounded-xl border border-border mb-1">
          <div className="grid grid-cols-3 divide-x divide-border">
            <div className="p-3 text-center">
              <p className="text-[11px] text-muted-foreground mb-0.5">Total</p>
              <p className="text-sm font-bold text-foreground money-display">
                {formatBRL(totalExpensesCents)}
              </p>
            </div>
            <div className="p-3 text-center">
              <p className="text-[11px] text-muted-foreground mb-0.5">Já Pago</p>
              <p className="text-sm font-bold text-success money-display">
                {formatBRL(totalPaidCents)}
              </p>
            </div>
            <div className="p-3 text-center">
              <p className="text-[11px] text-muted-foreground mb-0.5">A Pagar</p>
              <p className="text-sm font-bold text-expense money-display">
                {formatBRL(totalPendingCents)}
              </p>
            </div>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground text-center mb-4">
          Total lançado no mês • Já pago no mês • A pagar inclui vencidos de meses anteriores
        </p>

        {/* Filter Tabs */}
        <div className="flex gap-1 mb-4 bg-secondary rounded-lg p-1">
          {tabs.map(tab => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'flex-1 py-2 text-sm font-medium rounded-md transition-all',
                activeTab === tab.key
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Expenses List */}
        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <div className="text-center py-16 animate-fade-in">
            <h3 className="text-lg font-medium text-foreground mb-2">
              Não consegui carregar suas despesas
            </h3>
            <p className="text-sm text-muted-foreground mb-5 max-w-xs mx-auto">
              Confira sua internet e tente de novo.
            </p>
            <Button variant="outline" onClick={() => refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : precisaCriarConta ? (
          <div className="text-center py-16 animate-fade-in">
            <MoreHorizontal className="mx-auto h-12 w-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">
              Conta ainda não criada
            </h3>
            <p className="text-sm text-muted-foreground mb-5 max-w-xs mx-auto">
              Conclua o primeiro acesso para registrar suas despesas.
            </p>
            {/* TODO(rotas): /primeiro-acesso hoje é bloqueada no App.tsx
                pelo useAdminExists do banco antigo; liberar a rota para
                usuário logado sem conta quando o auth novo for ligado. */}
            <Link to="/primeiro-acesso">
              <Button variant="success">Concluir primeiro acesso</Button>
            </Link>
          </div>
        ) : filteredParcelas.length === 0 ? (
          <div className="text-center py-16 animate-fade-in">
            <MoreHorizontal className="mx-auto h-12 w-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">
              {activeTab === 'todas' ? 'Nenhuma despesa registrada' : 'Nenhuma despesa neste filtro'}
            </h3>
            <p className="text-sm text-muted-foreground mb-5 max-w-xs mx-auto">
              Registrar despesas ajuda a entender seu lucro real.
            </p>
            {activeTab === 'todas' && (
              <Button variant="success" onClick={handleOpenCreateModal}>
                <Plus className="mr-2 h-4 w-4" />
                Registrar despesa
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredParcelas.map((parcela) => {
              const categoria = categoriaDe(parcela.entry?.description ?? null);
              const Icon = getCategoryIcon(categoria);
              const isPago = parcela.status === 'paga';
              const isBusy = busyKey === parcela.schedule.id;

              return (
                <div
                  key={parcela.schedule.id}
                  onClick={() => handleOpenDetailModal(parcela)}
                  className="flex items-center gap-3 p-3 bg-card rounded-xl border border-border cursor-pointer hover:bg-accent/50 transition-colors"
                >
                  {/* Pagar / desfazer (estorno) */}
                  <button
                    onClick={(e) => handleToggleParcela(e, parcela)}
                    disabled={busyKey !== null}
                    className={cn(
                      'flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center transition-colors',
                      isPago
                        ? 'text-success hover:text-success/70'
                        : 'text-muted-foreground/40 hover:text-muted-foreground'
                    )}
                    title={isPago ? 'Desfazer pagamento' : 'Marcar como pago'}
                  >
                    {isBusy
                      ? <Loader2 size={20} className="animate-spin" />
                      : isPago ? <CheckCircle2 size={20} /> : <Circle size={20} />}
                  </button>

                  {/* Icon */}
                  <div className="w-9 h-9 rounded-full bg-expense/10 flex items-center justify-center text-expense flex-shrink-0">
                    <Icon size={18} />
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-foreground text-sm truncate">
                      {categoria}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {parcela.schedule.installmentsTotal > 1
                        ? `Parcela ${parcela.schedule.number}/${parcela.schedule.installmentsTotal} • `
                        : ''}
                      {formatShortDate(new Date(parcela.schedule.dueDate + 'T00:00:00'))}
                      {parcela.status === 'parcial'
                        ? ` • falta ${formatBRL(parcela.openCents)}`
                        : ''}
                    </p>
                  </div>

                  {/* Value + Badge */}
                  <div className="flex flex-col items-end gap-1 flex-shrink-0">
                    <p className="font-semibold text-sm text-expense money-display">
                      -{formatBRL(parcela.schedule.amountCents)}
                    </p>
                    <ExpenseStatusBadge parcela={parcela} today={today} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Create Modal ── */}
      <Dialog open={isCreateModalOpen} onOpenChange={setIsCreateModalOpen}>
        <DialogContent className="sm:max-w-[480px] p-0">
          <ExpenseForm
            title="Nova Despesa"
            subtitle="Registre uma despesa à vista ou parcelada."
            formData={formData}
            onChange={handleInputChange}
            onSubmit={handleCreate}
            onCancel={handleCloseModals}
            isPending={busyKey === 'create'}
          />
        </DialogContent>
      </Dialog>

      {/* ── Detail Modal (substitui o editar: sem mutação de edição) ── */}
      <Dialog open={isDetailModalOpen} onOpenChange={setIsDetailModalOpen}>
        <DialogContent className="sm:max-w-[480px] p-0">
          {selectedAtual && (
            <ExpenseDetail
              despesa={selectedAtual}
              today={today}
              isAdmin={isAdmin}
              isBusy={busyKey !== null}
              onPagarProxima={() => {
                const proxima = selectedAtual.parcelas
                  .filter((p) => p.openCents > 0)
                  .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate))[0];
                if (proxima) void pagarParcela(proxima);
              }}
              // Desfazer no detalhe estorna TODOS os pagamentos ativos
              // da despesa (todas as parcelas pagas), não só o último.
              onDesfazerPagamento={() =>
                void estornarPagamentos(
                  pagamentosAtivosDe(selectedAtual.parcelas.map((p) => p.schedule.id)),
                  'detail'
                )
              }
              onCancel={handleCloseModals}
              onCancelarDespesa={() => setIsCancelDialogOpen(true)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* ── Cancel Confirmation ── */}
      <AlertDialog open={isCancelDialogOpen} onOpenChange={setIsCancelDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar Despesa</AlertDialogTitle>
            <AlertDialogDescription>
              Deseja realmente cancelar esta despesa? Ela sai das listas e dos
              totais, mas o histórico fica guardado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleCancelExpense}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {busyKey === 'cancel' && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Cancelar despesa
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}

// ── Extracted Form Component ─────────────────────────────

interface ExpenseFormProps {
  title: string;
  subtitle: string;
  formData: ExpenseFormData;
  onChange: (field: keyof ExpenseFormData, value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  isPending: boolean;
}

function ExpenseForm({
  title, subtitle, formData, onChange, onSubmit, onCancel, isPending,
}: ExpenseFormProps) {
  // Prévia das parcelas pelo motor (soma exata, resto nas primeiras).
  const installments = Number(formData.installments);
  let preview: string | null = null;
  if (Number.isInteger(installments) && installments > 1 && formData.value) {
    try {
      const totalCents = toCents(formData.value);
      if (totalCents > 0) {
        const valores = splitInstallments(totalCents, installments);
        preview = valores.every((v) => v === valores[0])
          ? `${installments}x de ${formatBRL(valores[0])}`
          : valores.map((v) => formatBRL(v)).join(' + ');
      }
    } catch {
      preview = null;
    }
  }

  return (
    <>
      <div className="p-5 border-b border-border">
        <h2 className="text-lg font-bold text-foreground">{title}</h2>
        <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>
      </div>

      <div className="p-5 space-y-4">
        {/* Status */}
        <div className="space-y-1.5">
          <Label className="text-sm">Status *</Label>
          <div className="inline-flex bg-secondary rounded-lg p-1">
            {([
              { value: 'pago', label: 'Pago' },
              { value: 'pendente', label: 'Pendente' },
            ] as const).map(s => (
              <button
                key={s.value}
                type="button"
                onClick={() => onChange('status', s.value)}
                className={cn(
                  'px-4 py-2 rounded-md text-sm font-medium transition-all',
                  formData.status === s.value
                    ? s.value === 'pago'
                      ? 'bg-success text-success-foreground shadow-sm'
                      : 'bg-warning text-warning-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
          {formData.status === 'pago' && installments > 1 && (
            <p className="text-xs text-muted-foreground">
              Pago quita todas as parcelas de uma vez. Para pagar só a
              primeira, salve como Pendente e pague pela lista.
            </p>
          )}
        </div>

        {/* Category */}
        <div className="space-y-1.5">
          <Label className="text-sm">Categoria *</Label>
          <Input
            value={formData.category}
            onChange={(e) => onChange('category', e.target.value)}
            placeholder="Ex: Aluguel, Material, etc."
            className="h-11"
          />
        </div>

        {/* Value + Installments */}
        <div className="flex gap-4">
          <div className="space-y-1.5">
            <Label className="text-sm">Valor (R$) *</Label>
            <SmartValueInput
              value={formData.value}
              onChange={(val) => onChange('value', val)}
              placeholder="0,00"
              className="max-w-[180px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm">Parcelas</Label>
            <Input
              type="number"
              min={1}
              max={60}
              value={formData.installments}
              onChange={(e) => onChange('installments', e.target.value)}
              className="h-11 max-w-[90px]"
            />
          </div>
        </div>
        {preview && (
          <p className="text-xs text-muted-foreground -mt-2">{preview}</p>
        )}

        {/* Date */}
        <div className="space-y-1.5">
          <Label className="text-sm">Data</Label>
          <Input
            type="date"
            value={formData.date}
            onChange={(e) => onChange('date', e.target.value)}
            className="h-11 max-w-[180px]"
          />
          <p className="text-xs text-muted-foreground">
            {installments > 1
              ? 'Vencimento da primeira parcela; as outras vencem mês a mês.'
              : 'Data do vencimento.'}
          </p>
        </div>

        {/* Notes */}
        <div className="space-y-1.5">
          <Label className="text-sm">Observações</Label>
          <Textarea
            value={formData.notes}
            onChange={(e) => onChange('notes', e.target.value)}
            placeholder="Observações opcionais..."
            rows={2}
            className="resize-none min-h-[64px]"
          />
        </div>
      </div>

      <div className="p-5 border-t border-border flex items-center justify-between">
        <div />
        <div className="flex gap-3">
          <Button variant="outline" onClick={onCancel}>Cancelar</Button>
          <Button variant="success" onClick={onSubmit} disabled={isPending}>
            {isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
            Salvar
          </Button>
        </div>
      </div>
    </>
  );
}

// ── Detail Component ─────────────────────────────────────

interface ExpenseDetailProps {
  despesa: DespesaConsolidada;
  today: string;
  isAdmin: boolean;
  isBusy: boolean;
  onPagarProxima: () => void;
  onDesfazerPagamento: () => void;
  onCancel: () => void;
  onCancelarDespesa: () => void;
}

function ExpenseDetail({
  despesa, today, isAdmin, isBusy,
  onPagarProxima, onDesfazerPagamento, onCancel, onCancelarDespesa,
}: ExpenseDetailProps) {
  const categoria = categoriaDe(despesa.description);
  const observacoes = observacoesDe(despesa.description);
  const proximaAberta = despesa.parcelas
    .filter((p) => p.openCents > 0)
    .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate))[0];

  return (
    <>
      <div className="p-5 border-b border-border">
        <h2 className="text-lg font-bold text-foreground">{categoria}</h2>
        <p className="text-sm text-muted-foreground mt-1">
          {formatBRL(despesa.total_original_cents)}
          {despesa.qtd_parcelas_total > 1
            ? ` em ${despesa.qtd_parcelas_total} parcelas • ${despesa.qtd_parcelas_pagas} paga${despesa.qtd_parcelas_pagas === 1 ? '' : 's'}`
            : ''}
          {despesa.total_pendente_cents > 0
            ? ` • falta ${formatBRL(despesa.total_pendente_cents)}`
            : ' • tudo pago'}
        </p>
        {observacoes && (
          <p className="text-sm text-muted-foreground mt-1">{observacoes}</p>
        )}
      </div>

      <div className="p-5 space-y-2">
        {despesa.parcelas
          .slice()
          .sort((a, b) => a.schedule.number - b.schedule.number)
          .map((parcela) => (
            <div
              key={parcela.schedule.id}
              className="flex items-center justify-between gap-3 text-sm"
            >
              <span className="text-muted-foreground">
                {despesa.qtd_parcelas_total > 1
                  ? `Parcela ${parcela.schedule.number}/${parcela.schedule.installmentsTotal} • `
                  : ''}
                {formatShortDate(new Date(parcela.schedule.dueDate + 'T00:00:00'))}
                {parcela.status === 'parcial'
                  ? ` • falta ${formatBRL(parcela.openCents)}`
                  : ''}
              </span>
              <span className="flex items-center gap-2">
                <span className="font-semibold text-expense money-display">
                  -{formatBRL(parcela.schedule.amountCents)}
                </span>
                <ExpenseStatusBadge parcela={parcela} today={today} />
              </span>
            </div>
          ))}
        <p className="text-xs text-muted-foreground pt-2">
          Lançou errado? Cancele a despesa e lance de novo — o histórico
          fica guardado.
        </p>
      </div>

      <div className="p-5 border-t border-border flex items-center justify-between">
        <div>
          {isAdmin && (
            <Button
              variant="ghost" size="sm"
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
              onClick={onCancelarDespesa}
              disabled={isBusy}
            >
              Cancelar despesa
            </Button>
          )}
        </div>
        <div className="flex gap-3">
          <Button variant="outline" onClick={onCancel}>Fechar</Button>
          {despesa.total_pago_cents > 0 && (
            <Button variant="outline" onClick={onDesfazerPagamento} disabled={isBusy}>
              {isBusy && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Desfazer pagamento
            </Button>
          )}
          {proximaAberta && (
            <Button variant="success" onClick={onPagarProxima} disabled={isBusy}>
              {isBusy && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Pagar {formatBRL(proximaAberta.openCents)}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
