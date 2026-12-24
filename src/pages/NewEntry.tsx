// CaixaCertus — Nova venda adaptada à camada de dados nova (banco novo).
// Leitura: useContaFinanceira (clientesComStats + raw.produtos).
// Escrita: criarLancamentoParcelado + registrarPagamento (venda à vista
// já recebida). Valores em centavos (toCents/formatBRL/splitInstallments
// do motor); reais só na borda dos componentes ainda não migrados.
// Layout e textos preservados da tela original.
import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useSubscriptionContext } from '@/contexts/SubscriptionContext';
import {
  useContaFinanceira,
  CONTA_FINANCEIRA_KEY,
} from '@/lib/financeiro/useContaFinanceira';
import {
  criarLancamentoParcelado,
  registrarPagamento,
} from '@/lib/financeiro/mutacoes';
import {
  addDays,
  centsToReais,
  formatBRL,
  splitInstallments,
  toCents,
} from '@/lib/financeiro/financeiro';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ArrowLeft, Check, Loader2, Calendar, AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import ServiceProductDrawer from '@/components/ServiceProductDrawer';
import BillingTypeSelector, { BillingType } from '@/components/entry/BillingTypeSelector';
import EntrySummary from '@/components/entry/EntrySummary';
import EntryItemsList, { EntryItem } from '@/components/entry/EntryItemsList';
import InstallmentOptions from '@/components/entry/InstallmentOptions';
import MonthlyPackageOptions from '@/components/entry/MonthlyPackageOptions';
import ClientSelector from '@/components/entry/ClientSelector';
import QuickClientDrawer from '@/components/entry/QuickClientDrawer';

// TODO(componentes): ClientSelector, QuickClientDrawer e
// ServiceProductDrawer ainda leem/gravam no banco antigo por dentro
// (useClients/useServicesProducts). Esta página já usa a camada nova;
// esses componentes precisam migrar para clientesComStats/raw.produtos +
// criarCliente/criarProdutoServico, senão cliente/produto criado no
// drawer não aparece aqui. EntryItemsList/EntrySummary/
// InstallmentOptions/MonthlyPackageOptions ainda recebem reais —
// converter para centavos quando forem migrados.

function todayLocalISO(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

/** Vencimento padrão: 30 dias após a data do lançamento (regra atual). */
function getDefaultDueDate(entryDate: string): string {
  return addDays(entryDate, 30);
}

type PaymentMethod = 'pix' | 'cartao_credito' | 'cartao_debito' | 'dinheiro';
type PaymentStatus = 'pago' | 'pendente';

export default function NewEntry() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  // TODO(assinatura): SubscriptionContext lê o banco antigo (profiles/
  // assinatura). Manter o gate até o desenho de assinatura do banco novo
  // (ver MAPA-ADAPTACAO.md); não bloquear a venda por conta nova sem perfil.
  const { requireSubscriptionForCreate } = useSubscriptionContext();
  const queryClient = useQueryClient();
  const {
    clientesComStats: clients,
    raw,
    precisaCriarConta,
    isLoading: contaLoading,
    refetch: refetchConta,
  } = useContaFinanceira();
  const clientsLoading = contaLoading;
  const itemsLoading = contaLoading;
  // Conta do banco novo, resolvida por owner_id no hook (sem profiles).
  const accountId = raw.conta?.id ?? null;

  // raw.produtos (price_cents/cost_cents, kind) no formato que o
  // EntryItemsList atual espera (base_price/cost em reais, type).
  // stock_quantity/notes não existem no banco novo: valores neutros.
  const servicesProducts = useMemo(
    () =>
      raw.produtos
        .filter((produto) => produto.active)
        .map((produto) => ({
          id: produto.id,
          user_id: '',
          type: produto.kind,
          name: produto.name,
          base_price: centsToReais(produto.price_cents),
          cost: centsToReais(produto.cost_cents),
          stock_quantity: 0,
          notes: null,
          created_at: produto.created_at,
          updated_at: produto.created_at,
        })),
    [raw.produtos]
  );
  
  // Pre-select client from URL if provided
  const urlClientId = searchParams.get('clientId');
  
  // Form state
  const [clientId, setClientId] = useState(urlClientId || '');
  const [entryItems, setEntryItems] = useState<EntryItem[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  // Comissão manual da venda (Fabio, 24/12/2026): varia por empresa/
  // venda, preenchida à mão em % OU em R$, sincronizados. Quem manda é
  // o último campo editado: editou R$ -> valor manual vence o %;
  // editou % -> app calcula o R$ (commissionCents vai null).
  const [commissionPercent, setCommissionPercent] = useState('');
  const [commissionValue, setCommissionValue] = useState('');
  const [commissionManualCents, setCommissionManualCents] = useState<number | null>(null);
  const [status, setStatus] = useState<PaymentStatus>('pendente');
  const [date, setDate] = useState(todayLocalISO);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Billing type state (unified)
  const [billingType, setBillingType] = useState<BillingType>('single');
  const [dueDate, setDueDate] = useState(() => getDefaultDueDate(todayLocalISO()));
  const [installmentsTotal, setInstallmentsTotal] = useState('3');
  const [intervalDays, setIntervalDays] = useState('30');
  const [firstDueDate, setFirstDueDate] = useState(() => getDefaultDueDate(todayLocalISO()));
  const [monthsTotal, setMonthsTotal] = useState('3');

  // Service/Product drawer state
  const [isServiceProductDrawerOpen, setIsServiceProductDrawerOpen] = useState(false);
  const [pendingItemSelection, setPendingItemSelection] = useState<string | null>(null);
  
  // Quick client drawer state
  const [isQuickClientDrawerOpen, setIsQuickClientDrawerOpen] = useState(false);

  // Validation state
  const [showValidation, setShowValidation] = useState(false);
  
  // Update clientId from URL when it changes
  useEffect(() => {
    if (urlClientId && !clientId) {
      setClientId(urlClientId);
    }
  }, [urlClientId]);

  // Update default due date when entry date changes
  useEffect(() => {
    const newDueDate = getDefaultDueDate(date);
    setDueDate(newDueDate);
    setFirstDueDate(newDueDate);
  }, [date]);

  // Get selected client name
  const selectedClient = useMemo(() => {
    return clients.find(c => c.id === clientId);
  }, [clients, clientId]);

  // Total em centavos inteiros: preço unitário convertido uma vez
  // (toCents) e multiplicado pela quantidade — sem decimal solto.
  const totalCents = useMemo(() => {
    return entryItems.reduce(
      (sum, item) => sum + toCents(item.unitValue) * item.quantity,
      0
    );
  }, [entryItems]);
  // Reais só para os componentes ainda não migrados (resumo/lista).
  const totalValue = centsToReais(totalCents);

  const parsePercent = (v: string): number | null => {
    if (!v.trim()) return null;
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };
  const commissionPercentNumber = parsePercent(commissionPercent);
  // Comissão efetiva da prévia: R$ manual vence; senão % sobre o total.
  const commissionPreviewCents =
    commissionManualCents ??
    (commissionPercentNumber != null
      ? Math.round((totalCents * commissionPercentNumber) / 100)
      : null);

  const handleCommissionPercent = (v: string) => {
    setCommissionPercent(v);
    setCommissionManualCents(null); // % manda: app calcula o R$
    const pct = parsePercent(v);
    setCommissionValue(
      pct != null && totalCents > 0
        ? (Math.round((totalCents * pct) / 100) / 100).toLocaleString('pt-BR', {
            minimumFractionDigits: 2, maximumFractionDigits: 2,
          })
        : '',
    );
  };
  const handleCommissionValue = (v: string) => {
    const digits = v.replace(/\D/g, '');
    if (!digits) {
      setCommissionValue('');
      setCommissionManualCents(null);
      setCommissionPercent('');
      return;
    }
    const cents = parseInt(digits, 10);
    setCommissionManualCents(cents); // R$ manual vence o %
    setCommissionValue(
      (cents / 100).toLocaleString('pt-BR', {
        minimumFractionDigits: 2, maximumFractionDigits: 2,
      }),
    );
    setCommissionPercent(
      totalCents > 0 ? String(Math.round((cents / totalCents) * 10000) / 100).replace('.', ',') : '',
    );
  };

  // Prévia de parcelas do motor: soma exata, resto de centavos nas
  // primeiras (ex.: R$ 189,90/4 = 47,48 + 47,48 + 47,47 + 47,47).
  // É a mesma divisão que criarLancamentoParcelado grava.
  const previewParcelasCents = useMemo(() => {
    if (totalCents <= 0) return [];
    const count =
      billingType === 'installment'
        ? parseInt(installmentsTotal) || 1
        : billingType === 'monthly_package'
          ? parseInt(monthsTotal) || 1
          : 1;
    try {
      return splitInstallments(totalCents, count);
    } catch {
      return [];
    }
  }, [totalCents, billingType, installmentsTotal, monthsTotal]);

  const previewParcelasTexto = useMemo(() => {
    if (previewParcelasCents.length <= 1) return null;
    const todasIguais = previewParcelasCents.every(
      (valor) => valor === previewParcelasCents[0]
    );
    return todasIguais
      ? `${previewParcelasCents.length}x de ${formatBRL(previewParcelasCents[0])}`
      : previewParcelasCents.map((valor) => formatBRL(valor)).join(' + ');
  }, [previewParcelasCents]);

  // Valor da 1ª parcela/mensalidade (componentes atuais mostram "Nx de R$").
  // Quando o resto faz as primeiras valerem 1 centavo a mais, a prévia
  // exata abaixo das opções mostra parcela a parcela.
  const installmentValue = centsToReais(previewParcelasCents[0] ?? 0);
  const monthlyValue = centsToReais(previewParcelasCents[0] ?? 0);

  // Handle new service/product created from drawer
  const handleServiceProductDrawerClose = () => {
    setIsServiceProductDrawerOpen(false);
    // Produto criado no drawer entra em raw.produtos após o refetch;
    // o efeito abaixo adiciona o item pendente à venda.
    void refetchConta();
  };

  // Watch for new items to auto-add after creation
  useEffect(() => {
    if (pendingItemSelection && servicesProducts.length > 0) {
      const newItem = servicesProducts.find(item => item.name === pendingItemSelection);
      if (newItem) {
        // Auto-add the newly created item to the entry
        const entryItem: EntryItem = {
          id: crypto.randomUUID(),
          serviceProductId: newItem.id,
          name: newItem.name,
          type: newItem.type,
          quantity: 1,
          unitValue: newItem.base_price,
        };
        setEntryItems(prev => [...prev, entryItem]);
        setPendingItemSelection(null);
      }
    }
  }, [servicesProducts, pendingItemSelection]);

  // Validation
  const validationErrors = useMemo(() => {
    const errors: string[] = [];
    if (!clientId) errors.push('Selecione um cliente');
    if (entryItems.length === 0) errors.push('Adicione ao menos um item');
    if (totalValue <= 0) errors.push('Informe o valor');
    if (status === 'pendente' && billingType === 'single' && !dueDate) {
      errors.push('Vencimento obrigatório para pendente');
    }
    if (status === 'pendente' && billingType !== 'single' && !firstDueDate) {
      errors.push('Informe o vencimento da primeira parcela');
    }
    if (commissionPercentNumber != null && (commissionPercentNumber < 0 || commissionPercentNumber > 100)) {
      errors.push('Comissão precisa estar entre 0% e 100%');
    }
    return errors;
  }, [clientId, entryItems.length, totalValue, status, billingType, dueDate, firstDueDate, commissionPercentNumber]);

  const isFormValid = validationErrors.length === 0;

  // Get effective due date for display
  const effectiveDueDate = useMemo(() => {
    if (billingType === 'single') {
      return dueDate;
    }
    return firstDueDate;
  }, [billingType, dueDate, firstDueDate]);

  // Get number of installments/months for summary
  const effectiveInstallments = useMemo(() => {
    if (billingType === 'installment') {
      return parseInt(installmentsTotal) || 1;
    }
    if (billingType === 'monthly_package') {
      return parseInt(monthsTotal) || 1;
    }
    return 1;
  }, [billingType, installmentsTotal, monthsTotal]);

  // Get value per period for summary
  const effectiveMonthlyValue = useMemo(() => {
    if (billingType === 'installment') {
      return installmentValue;
    }
    if (billingType === 'monthly_package') {
      return monthlyValue;
    }
    return undefined;
  }, [billingType, installmentValue, monthlyValue]);

  const handleSubmit = async (markAsPaid: boolean = false) => {
    setShowValidation(true);

    // Check subscription before allowing creation
    if (requireSubscriptionForCreate()) {
      return; // Modal will be shown by context
    }

    if (!user) {
      toast.error('Você precisa estar logado');
      return;
    }
    if (!accountId) {
      // TODO(primeiro acesso): tela que chama criarConta() com nome do
      // negócio, nicho e saldo inicial conferido (MAPA-ADAPTACAO.md).
      toast.error('Crie sua conta antes de registrar uma venda');
      return;
    }

    if (!isFormValid) {
      toast.error(validationErrors[0]);
      return;
    }

    setIsSubmitting(true);

    try {
      const finalStatus = markAsPaid ? 'pago' : status;
      const today = todayLocalISO();
      const jaRecebido = finalStatus === 'pago';

      // UM lançamento para a venda inteira (antes: uma transaction por
      // item, cada uma com suas parcelas — a prévia era do total, mas a
      // divisão era por item). Agora as parcelas nascem do total, iguais
      // à prévia. O banco novo não tem item/quantidade/service_product_id
      // em entries: os itens vão na descrição.
      // TODO(schema): tabela entry_items (produto, qtd, preço) se a tela
      // precisar de item a item no relatório.
      const description = entryItems
        .map((item) =>
          item.quantity > 1 ? `${item.quantity}x ${item.name}` : item.name
        )
        .join(' + ');
      const costCents = entryItems.reduce((sum, item) => {
        const produto = raw.produtos.find((p) => p.id === item.serviceProductId);
        return sum + (produto?.cost_cents ?? 0) * item.quantity;
      }, 0);

      // À vista já recebida = 1 parcela vencendo na data do lançamento,
      // quitada logo abaixo no mesmo fluxo. Parcelado/pacote pendente =
      // parcelas do motor (soma exata, resto nas primeiras).
      const installments = jaRecebido
        ? 1
        : billingType === 'installment'
          ? parseInt(installmentsTotal) || 1
          : billingType === 'monthly_package'
            ? parseInt(monthsTotal) || 1
            : 1;
      const firstDue = jaRecebido
        ? date
        : billingType === 'single'
          ? dueDate
          : firstDueDate;

      const { entry } = await criarLancamentoParcelado(accountId, {
        kind: 'venda',
        clientId,
        description,
        totalCents,
        costCents,
        commissionPercent: commissionPercentNumber,
        commissionCents: commissionManualCents,
        date,
        installments,
        firstDueDate: firstDue,
        monthly: billingType === 'monthly_package',
        intervalDays: parseInt(intervalDays) || 30,
      });

      if (jaRecebido) {
        try {
          const { creditCents } = await registrarPagamento(accountId, {
            kind: 'recebimento',
            entryIds: [entry.id],
            amountCents: totalCents,
            date: today,
            method: paymentMethod,
            clientId,
          });
          if (creditCents > 0) {
            toast.info(
              `Crédito de ${formatBRL(creditCents)} ficou para o cliente`
            );
          }
        } catch (paymentError: any) {
          // Lançamento já criado: não deixar salvar de novo (duplicaria a
          // venda). A parcela fica em aberto para receber em Cobranças.
          console.error('Erro ao registrar recebimento:', paymentError);
          await queryClient.invalidateQueries({
            queryKey: [CONTA_FINANCEIRA_KEY],
          });
          toast.error(
            'Venda criada, mas o recebimento não foi registrado. Receba em Cobranças.'
          );
          navigate('/lancamentos?status=a_vencer');
          return;
        }
      }

      await queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });
      toast.success('Lançamento criado com sucesso!');

      // Navigate with appropriate filter
      const targetFilter = finalStatus === 'pago' ? 'pago' : 'a_vencer';
      navigate(`/lancamentos?status=${targetFilter}`);
    } catch (error: any) {
      console.error('Erro ao criar lançamento:', error);
      toast.error('Erro ao criar lançamento: ' + error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isLoading = clientsLoading || itemsLoading;

  return (
    <div className="min-h-screen bg-background">
      <div className="flex justify-center pb-8">
        {/* Form Container */}
        <div className="w-full max-w-[720px] bg-card rounded-xl border border-border shadow-sm mx-4 my-4">
          {/* Header */}
          <div className="p-5 border-b border-border">
            <button
              onClick={() => navigate(-1)}
              className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
            >
              <ArrowLeft size={16} />
              Voltar
            </button>
            <h1 className="text-xl font-bold text-foreground">Novo Lançamento</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Registre um atendimento, venda ou cobrança.
            </p>
          </div>

          {/* Form Body */}
          <div className="p-5 space-y-5">
            {!contaLoading && precisaCriarConta && (
              <div className="bg-warning/10 border border-warning/30 rounded-lg p-3 flex items-start gap-2">
                <AlertCircle size={16} className="text-warning flex-shrink-0 mt-0.5" />
                <p className="text-sm text-foreground">
                  Sua conta ainda não foi criada. Conclua o primeiro acesso
                  antes de registrar uma venda.
                </p>
              </div>
            )}

            {/* Cliente */}
            <div className="space-y-1.5">
              <Label className="text-sm">Cliente *</Label>
              <div className="max-w-md">
                <ClientSelector
                  value={clientId}
                  onChange={setClientId}
                  onCreateNew={() => setIsQuickClientDrawerOpen(true)}
                  showValidation={showValidation}
                  disabled={isLoading}
                />
              </div>
              {clients.length === 0 && !clientsLoading && (
                <p className="text-xs text-muted-foreground">
                  Nenhum cliente cadastrado. Clique em "Criar novo cliente" acima.
                </p>
              )}
            </div>

            {/* Items Section */}
            <EntryItemsList
              items={entryItems}
              onItemsChange={setEntryItems}
              servicesProducts={servicesProducts}
              isLoading={itemsLoading}
              onCreateNew={() => setIsServiceProductDrawerOpen(true)}
              showValidation={showValidation}
            />

            {/* Comissão manual (varia por empresa/venda) */}
            <div className="space-y-1.5">
              <Label className="text-sm">Comissão (opcional)</Label>
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Percentual</Label>
                  <div className="relative">
                    <Input
                      value={commissionPercent}
                      onChange={(e) => handleCommissionPercent(e.target.value)}
                      placeholder="Ex.: 30"
                      inputMode="decimal"
                      className="h-11 bg-background w-[120px] pr-7"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">%</span>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Valor</Label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">R$</span>
                    <Input
                      value={commissionValue}
                      onChange={(e) => handleCommissionValue(e.target.value)}
                      placeholder="0,00"
                      inputMode="numeric"
                      className="h-11 bg-background w-[160px] pl-9"
                    />
                  </div>
                </div>
                {commissionPreviewCents != null && totalCents > 0 && (
                  <p className="text-xs text-muted-foreground pb-3">
                    Comissão desta venda: {formatBRL(commissionPreviewCents)}
                    {commissionManualCents != null ? ' (valor manual)' : ''}
                  </p>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Preencha em % ou em R$ — o outro campo acompanha. Nos relatórios a
                comissão conta proporcional ao que o cliente já pagou.
              </p>
            </div>

            {/* Forma de pagamento */}
            <div className="space-y-1.5">
              <Label className="text-sm">Forma de pagamento</Label>
              <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as PaymentMethod)}>
                <SelectTrigger className="h-11 bg-background max-w-[240px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pix">Pix</SelectItem>
                  <SelectItem value="cartao_credito">Cartão de Crédito</SelectItem>
                  <SelectItem value="cartao_debito">Cartão de Débito</SelectItem>
                  <SelectItem value="dinheiro">Dinheiro</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Status */}
            <div className="space-y-1.5">
              <Label className="text-sm">Status</Label>
              <div className="inline-flex bg-secondary rounded-lg p-1">
                <button
                  type="button"
                  onClick={() => setStatus('pendente')}
                  className={cn(
                    'px-4 py-2 rounded-md text-sm font-medium transition-all',
                    status === 'pendente'
                      ? 'bg-warning text-warning-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  Pendente
                </button>
                <button
                  type="button"
                  onClick={() => setStatus('pago')}
                  className={cn(
                    'px-4 py-2 rounded-md text-sm font-medium transition-all',
                    status === 'pago'
                      ? 'bg-success text-success-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  Pago
                </button>
              </div>
            </div>

            {/* Data do Lançamento */}
            <div className="space-y-1.5">
              <Label className="text-sm">Data do lançamento</Label>
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="h-11 bg-background max-w-[200px]"
              />
            </div>

            {/* Billing Type Section - Only for pending status */}
            {status === 'pendente' && (
              <div className="bg-muted/30 rounded-lg p-4 space-y-3 max-w-md">
                <h3 className="text-sm font-semibold text-foreground">Tipo de cobrança</h3>
                
                <BillingTypeSelector
                  value={billingType}
                  onChange={setBillingType}
                />
                
                {/* Single payment due date */}
                {billingType === 'single' && (
                  <div className="space-y-1.5 animate-fade-in">
                    <div className="flex items-center gap-2">
                      <Calendar size={14} className="text-muted-foreground" />
                      <Label className="text-xs text-muted-foreground">Vencimento</Label>
                    </div>
                    <Input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="h-11 bg-background"
                    />
                    <p className="text-xs text-muted-foreground">
                      Padrão: 30 dias após a data do lançamento
                    </p>
                  </div>
                )}
                
                {/* Installment options */}
                {billingType === 'installment' && (
                  <InstallmentOptions
                    installmentsTotal={installmentsTotal}
                    setInstallmentsTotal={setInstallmentsTotal}
                    intervalDays={intervalDays}
                    setIntervalDays={setIntervalDays}
                    firstDueDate={firstDueDate}
                    setFirstDueDate={setFirstDueDate}
                    installmentValue={installmentValue}
                  />
                )}
                
                {/* Monthly package options */}
                {billingType === 'monthly_package' && (
                  <MonthlyPackageOptions
                    monthsTotal={monthsTotal}
                    setMonthsTotal={setMonthsTotal}
                    firstDueDate={firstDueDate}
                    setFirstDueDate={setFirstDueDate}
                    monthlyValue={monthlyValue}
                  />
                )}

                {/* Prévia exata do motor (soma = total, resto nas primeiras) */}
                {previewParcelasTexto && (
                  <p className="text-xs text-muted-foreground text-center">
                    Parcelas exatas: {previewParcelasTexto} ={' '}
                    {formatBRL(totalCents)}
                  </p>
                )}
              </div>
            )}

            {/* Summary - Show when form has minimum data */}
            {(clientId || entryItems.length > 0) && totalValue > 0 && (
              <EntrySummary
                clientName={selectedClient?.name}
                itemName={entryItems.length === 1 ? entryItems[0].name : `${entryItems.length} itens`}
                itemType={entryItems.length === 1 ? entryItems[0].type : undefined}
                totalValue={totalValue}
                billingType={billingType}
                installments={effectiveInstallments}
                monthlyValue={effectiveMonthlyValue}
                firstDueDate={effectiveDueDate}
                status={status}
              />
            )}

            {/* Validation Errors */}
            {showValidation && validationErrors.length > 0 && (
              <div className="bg-destructive/10 border border-destructive/20 rounded-lg p-3 flex items-start gap-2">
                <AlertCircle size={16} className="text-destructive flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  {validationErrors.map((error, index) => (
                    <p key={index} className="text-sm text-destructive">{error}</p>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="p-5 border-t border-border flex items-center justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => navigate(-1)}
              disabled={isSubmitting}
            >
              Cancelar
            </Button>
            
            {status === 'pendente' && billingType === 'single' && (
              <Button
                variant="success"
                onClick={() => handleSubmit(true)}
                disabled={isSubmitting}
              >
                <Check className="mr-2 h-4 w-4" />
                Salvar como pago
              </Button>
            )}
            
            <Button
              variant="success"
              onClick={() => handleSubmit(false)}
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Salvando...
                </>
              ) : (
                'Salvar'
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Service/Product Creation Drawer */}
      <ServiceProductDrawer
        open={isServiceProductDrawerOpen}
        onClose={handleServiceProductDrawerClose}
        editingItem={null}
        onItemCreated={(itemName) => setPendingItemSelection(itemName)}
      />
      
      {/* Quick Client Creation Drawer */}
      <QuickClientDrawer
        open={isQuickClientDrawerOpen}
        onOpenChange={setIsQuickClientDrawerOpen}
        onClientCreated={async (newClientId) => {
          await refetchConta();
          setClientId(newClientId);
        }}
      />
    </div>
  );
}
