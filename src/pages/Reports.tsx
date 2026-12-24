// CaixaCertus — Relatórios adaptado à camada de dados nova.
//
// Fonte única: useContaFinanceira(mes) -> relatorio (motor financeiro.ts).
// Três visões SEPARADAS e rotuladas, nunca somadas entre si:
//   1. Competência: vendido / custo / margem do mês (não é dinheiro no bolso).
//   2. Caixa: recebido / pago / retirado / saldo do mês, com as listas
//      received/paid/withdrawals expansíveis até a origem (cliente/lançamento).
//   3. Aberto: receivable/payable vencido x a vencer (acumulado, sempre
//      visível, mesmo com o mês zerado).
// + Conferência: saldo inicial + entrou − saiu (conferencia do hook,
//   acumulado desde a abertura) x saldo real informado do banco/dinheiro,
//   diferença calculada com reconcile() do motor.
// Valores sempre em centavos (*Cents) formatados com formatBRL; reais só
// onde um componente de gráfico existente espera number (centsToReais).
//
// TODO(camada): useContaFinanceira só aceita um mês ('yyyy-MM'); não há
// "todos os períodos" nem intervalo livre. O filtro de período lista os
// meses com movimento + o mês atual. Para intervalo, o hook/motor precisa
// aceitar start/end.
// TODO(camada): conferencia é acumulada desde o saldo inicial (todos os
// movimentos), sem recorte "até o fim do mês selecionado". Conferir contra
// o saldo de hoje; recorte por data exigiria parâmetro novo no hook.
// TODO(camada): o saldo real informado não é persistido (sem tabela/API de
// conferência no banco novo); a diferença vale só nesta visita à tela.
// TODO(camada): method de pagamento é texto livre no schema; os rótulos
// abaixo cobrem os valores conhecidos e o resto aparece como gravado.
// ReportSummaryCards/BillingStatusCards antigos não são reusados: o saldo
// deles era recebido − despesas (ignorava retiradas) e os status misturavam
// caixa do mês com aberto acumulado. Os cartões abaixo usam o mesmo visual
// (Card) com a semântica separada.

import { useMemo, useState } from 'react';
import AppLayout from '@/components/AppLayout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clock,
  DollarSign, Download, FileText, Filter, Loader2, Search,
  TrendingDown, TrendingUp, Wallet,
} from 'lucide-react';
import { useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { centsToReais, formatBRL, reconcile, toCents, type Payment } from '@/lib/financeiro/financeiro';
import CashFlowChart from '@/components/reports/CashFlowChart';
import PaymentOriginChart from '@/components/reports/PaymentOriginChart';
import ClientRanking from '@/components/reports/ClientRanking';

const PAYMENT_LABELS: Record<string, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao_credito: 'Cartão de Crédito',
  cartao_debito: 'Cartão de Débito',
  transferencia: 'Transferência',
};

const PER_PAGE = 10;

interface ReportRow {
  id: string;
  cliente: string;
  descricao: string;
  /** Centavos com sinal: entrada positiva, saída negativa. */
  valorCents: number;
  forma_pagamento: string;
  data: string;
  status: 'Pago' | 'Pendente' | 'Atrasado';
  tipo: 'receita' | 'despesa' | 'retirada';
}

function formatDateBR(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('pt-BR');
}

export default function Reports() {
  const currentMonth = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);
  const [periodFilter, setPeriodFilter] = useState(currentMonth);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [saldoReal, setSaldoReal] = useState('');

  const {
    raw, relatorio, conferencia, comissao, precisaCriarConta,
    isLoading, error, refetch,
  } = useContaFinanceira(periodFilter);

  const toggle = (key: string) =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  // Origem de cada movimento: pagamento -> alocações -> parcelas -> lançamento.
  const entryById = useMemo(
    () => new Map(raw.lancamentos.map((e) => [e.id, e])),
    [raw.lancamentos],
  );
  const clientById = useMemo(
    () => new Map(raw.clientes.map((c) => [c.id, c])),
    [raw.clientes],
  );
  const scheduleById = useMemo(
    () => new Map(raw.parcelas.map((p) => [p.id, p])),
    [raw.parcelas],
  );

  const clientName = (clientId: string | null | undefined): string =>
    (clientId ? clientById.get(clientId)?.name : undefined) ?? 'Sem cliente';

  /** Descrição/cliente de origem de um pagamento, via alocações. */
  const paymentOrigin = (payment: Payment): { cliente: string; descricao: string } => {
    const entryIds = Array.from(new Set(
      payment.allocations
        .map((a) => scheduleById.get(a.scheduleId)?.entry_id)
        .filter((id): id is string => !!id),
    ));
    const firstEntry = entryIds.length ? entryById.get(entryIds[0]) : undefined;
    const baseDescricao = firstEntry?.description || 'Lançamento sem descrição';
    const descricao = entryIds.length > 1
      ? `${baseDescricao} (+${entryIds.length - 1} lançamento${entryIds.length > 2 ? 's' : ''})`
      : baseDescricao;
    return {
      cliente: payment.clientId
        ? clientName(payment.clientId)
        : firstEntry
          ? clientName(firstEntry.client_id)
          : 'Sem cliente',
      descricao: entryIds.length ? descricao : 'Sem lançamento de origem',
    };
  };

  // Meses disponíveis: meses com lançamento/pagamento + mês atual + selecionado.
  const periods = useMemo(() => {
    const set = new Set<string>([currentMonth, periodFilter]);
    raw.lancamentos.forEach((e) => set.add(e.date.substring(0, 7)));
    raw.pagamentos.forEach((p) => set.add(p.date.substring(0, 7)));
    return Array.from(set).sort().reverse();
  }, [raw.lancamentos, raw.pagamentos, currentMonth, periodFilter]);

  const { competencia, caixa, aberto } = relatorio;

  // Gráficos existentes, alimentados SÓ pelo caixa do mês (em reais, como
  // os componentes esperam). Saídas = pago + retirado; estorno (valor
  // negativo) reduz o dia/origem correspondente.
  const cashFlowData = useMemo(() => {
    const dayMap: Record<string, { entradas: number; saidas: number }> = {};
    const add = (date: string, field: 'entradas' | 'saidas', cents: number) => {
      const day = date.substring(8, 10).replace(/^0/, '');
      if (!dayMap[day]) dayMap[day] = { entradas: 0, saidas: 0 };
      dayMap[day][field] += centsToReais(cents);
    };
    caixa.received.forEach((p) => add(p.date, 'entradas', p.amountCents));
    caixa.paid.forEach((p) => add(p.date, 'saidas', p.amountCents));
    caixa.withdrawals.forEach((p) => add(p.date, 'saidas', p.amountCents));
    return Object.entries(dayMap)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([day, vals]) => ({ day, ...vals }));
  }, [caixa]);

  const paymentOrigins = useMemo(() => {
    const map: Record<string, number> = {};
    caixa.received.forEach((p) => {
      const key = PAYMENT_LABELS[p.method] || p.method;
      map[key] = (map[key] || 0) + centsToReais(p.amountCents);
    });
    const colors = ['hsl(var(--primary))', 'hsl(var(--success))', 'hsl(var(--warning))', 'hsl(var(--destructive))', 'hsl(var(--profit))'];
    return Object.entries(map)
      .filter(([, value]) => value > 0)
      .map(([name, value], i) => ({ name, value, color: colors[i % colors.length] }));
  }, [caixa]);

  const clientRanking = useMemo(() => {
    const map: Record<string, number> = {};
    caixa.received.forEach((p) => {
      const name = paymentOrigin(p).cliente;
      map[name] = (map[name] || 0) + centsToReais(p.amountCents);
    });
    return Object.entries(map)
      .map(([name, total]) => ({ name, total }))
      .filter((c) => c.total > 0)
      .sort((a, b) => b.total - a.total);
    // paymentOrigin lê mapas memoizados de raw; caixa muda junto com raw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caixa, entryById, clientById, scheduleById]);

  // Tabela detalhada: caixa do mês (Pago) + tudo que está em aberto
  // (Pendente/Atrasado, acumulado). Busca/status filtram só esta tabela;
  // os totais das visões acima são sempre os do relatorio, sem filtro.
  const rows: ReportRow[] = useMemo(() => {
    const caixaRows: ReportRow[] = [
      ...caixa.received.map((p) => {
        const origin = paymentOrigin(p);
        return {
          id: `caixa-${p.id}`,
          cliente: origin.cliente,
          descricao: p.kind === 'estorno' ? `Estorno de recebimento — ${origin.descricao}` : origin.descricao,
          valorCents: p.amountCents,
          forma_pagamento: PAYMENT_LABELS[p.method] || p.method,
          data: p.date,
          status: 'Pago' as const,
          tipo: 'receita' as const,
        };
      }),
      ...caixa.paid.map((p) => {
        const origin = paymentOrigin(p);
        return {
          id: `caixa-${p.id}`,
          cliente: origin.cliente === 'Sem cliente' ? 'Despesa' : origin.cliente,
          descricao: p.kind === 'estorno' ? `Estorno de pagamento — ${origin.descricao}` : origin.descricao,
          valorCents: -p.amountCents,
          forma_pagamento: PAYMENT_LABELS[p.method] || p.method,
          data: p.date,
          status: 'Pago' as const,
          tipo: 'despesa' as const,
        };
      }),
      ...caixa.withdrawals.map((p) => ({
        id: `caixa-${p.id}`,
        cliente: 'Pró-labore',
        descricao: 'Retirada de pró-labore',
        valorCents: -p.amountCents,
        forma_pagamento: PAYMENT_LABELS[p.method] || p.method,
        data: p.date,
        status: 'Pago' as const,
        tipo: 'retirada' as const,
      })),
    ];

    const abertoRows: ReportRow[] = [
      ...aberto.receivable.items.map((item) => {
        const entry = entryById.get(item.schedule.saleId);
        return {
          id: `aberto-${item.schedule.id}`,
          cliente: clientName(entry?.client_id),
          descricao: `${entry?.description || 'Venda'} (${item.schedule.number}/${item.schedule.installmentsTotal})`,
          valorCents: item.openCents,
          forma_pagamento: '-',
          data: item.schedule.dueDate,
          status: item.overdue ? 'Atrasado' as const : 'Pendente' as const,
          tipo: 'receita' as const,
        };
      }),
      ...aberto.payable.items.map((item) => {
        const entry = entryById.get(item.schedule.saleId);
        return {
          id: `aberto-${item.schedule.id}`,
          cliente: entry?.client_id ? clientName(entry.client_id) : 'Despesa',
          descricao: `${entry?.description || 'Despesa'} (${item.schedule.number}/${item.schedule.installmentsTotal})`,
          valorCents: -item.openCents,
          forma_pagamento: '-',
          data: item.schedule.dueDate,
          status: item.overdue ? 'Atrasado' as const : 'Pendente' as const,
          tipo: 'despesa' as const,
        };
      }),
    ];

    return [...caixaRows, ...abertoRows]
      .sort((a, b) => b.data.localeCompare(a.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caixa, aberto, entryById, clientById, scheduleById]);

  const filtered = useMemo(() => rows.filter((r) => {
    const matchSearch = search === '' ||
      r.cliente.toLowerCase().includes(search.toLowerCase()) ||
      r.descricao.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === 'all' || r.status === statusFilter;
    return matchSearch && matchStatus;
  }), [rows, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const paginatedRows = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  const exportCSV = () => {
    const header = 'Cliente,Descrição,Valor,Pagamento,Data,Status,Tipo\n';
    const csvRows = filtered.map((r) =>
      `"${r.cliente.replace(/"/g, '""')}","${r.descricao.replace(/"/g, '""')}",${centsToReais(r.valorCents)},"${r.forma_pagamento}",${r.data},${r.status},${r.tipo}`,
    ).join('\n');
    const blob = new Blob([header + csvRows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'relatorio-financeiro.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPDF = () => window.print();

  const formatMonth = (ym: string) => {
    const [y, m] = ym.split('-');
    const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    return `${months[parseInt(m) - 1]} ${y}`;
  };

  // Conferência: saldo real informado x esperado do motor (reconcile).
  const saldoRealCents = useMemo(() => {
    if (saldoReal.trim() === '') return null;
    try {
      return toCents(saldoReal);
    } catch {
      return null;
    }
  }, [saldoReal]);
  const saldoRealInvalido = saldoReal.trim() !== '' && saldoRealCents === null;
  const conferenciaComSaldoReal = useMemo(() => reconcile({
    openingBalanceCents: conferencia.openingBalanceCents,
    movements: conferencia.movements.map((m) => ({ amountCents: m.amountCents })),
    reportedBalanceCents: saldoRealCents,
  }), [conferencia, saldoRealCents]);
  const diferencaCents = conferenciaComSaldoReal.differenceCents;

  const margemPercent = competencia.soldCents > 0
    ? ((competencia.marginCents / competencia.soldCents) * 100).toFixed(1)
    : null;

  // Cartão de total expansível (clique abre a lista que compõe o total).
  const totalCard = (opts: {
    key: string;
    label: string;
    cents: number;
    icon: typeof DollarSign;
    color: string;
    bg: string;
    border: string;
    hint?: string;
    children?: React.ReactNode;
  }) => {
    const isOpen = !!expanded[opts.key];
    const expandable = !!opts.children;
    return (
      <Card key={opts.key} className={`border ${opts.border}`}>
        <CardContent className="pt-4 pb-4">
          <button
            type="button"
            className="w-full text-left"
            aria-expanded={expandable ? isOpen : undefined}
            onClick={expandable ? () => toggle(opts.key) : undefined}
          >
            <div className="flex items-center gap-2 mb-2">
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${opts.bg}`}>
                <opts.icon size={16} className={opts.color} />
              </div>
              <p className="text-xs text-muted-foreground font-medium flex-1">{opts.label}</p>
              {expandable && (isOpen ? <ChevronUp size={16} className="text-muted-foreground" /> : <ChevronDown size={16} className="text-muted-foreground" />)}
            </div>
            <p className={`text-xl font-bold ${opts.color}`}>{formatBRL(opts.cents)}</p>
            {opts.hint && <p className="text-xs text-muted-foreground mt-1">{opts.hint}</p>}
            {expandable && (
              <p className="text-xs text-muted-foreground mt-1">{isOpen ? 'Ocultar itens' : 'Ver itens'}</p>
            )}
          </button>
          {expandable && isOpen && <div className="mt-3 border-t border-border pt-3">{opts.children}</div>}
        </CardContent>
      </Card>
    );
  };

  // Lista de movimentos de caixa até a origem (cliente + lançamento).
  const paymentList = (payments: Payment[], emptyText: string) => (
    payments.length === 0 ? (
      <p className="text-sm text-muted-foreground">{emptyText}</p>
    ) : (
      <ul className="space-y-2">
        {payments.map((p) => {
          const origin = paymentOrigin(p);
          const allocatedCents = p.allocations.reduce((s, a) => s + a.amountCents, 0);
          const creditCents = p.amountCents - allocatedCents;
          return (
            <li key={p.id} className="flex items-start justify-between gap-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium truncate">
                  {p.kind === 'retirada' ? 'Retirada de pró-labore' : origin.cliente}
                  {p.kind === 'estorno' && (
                    <Badge variant="secondary" className="ml-2 bg-destructive/15 text-destructive border-destructive/30">Estorno</Badge>
                  )}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {p.kind === 'retirada' ? PAYMENT_LABELS[p.method] || p.method : origin.descricao}
                  {' · '}{formatDateBR(p.date)}
                  {' · '}{PAYMENT_LABELS[p.method] || p.method}
                </p>
                {creditCents !== 0 && p.kind !== 'retirada' && (
                  <p className="text-xs text-muted-foreground">
                    Inclui {formatBRL(creditCents)} sem parcela alocada (crédito a abater)
                  </p>
                )}
              </div>
              <span className={`font-semibold whitespace-nowrap ${p.amountCents < 0 ? 'text-destructive' : ''}`}>
                {formatBRL(p.amountCents)}
              </span>
            </li>
          );
        })}
      </ul>
    )
  );

  // Lista de parcelas em aberto (vencidas primeiro, como o motor ordena por
  // vencimento nos itens; aqui só exibimos com o atraso explícito).
  const openList = (
    summary: typeof aberto.receivable,
    emptyText: string,
  ) => (
    summary.items.length === 0 ? (
      <p className="text-sm text-muted-foreground">{emptyText}</p>
    ) : (
      <ul className="space-y-2">
        {[...summary.items]
          .sort((a, b) => a.schedule.dueDate.localeCompare(b.schedule.dueDate))
          .map((item) => {
            const entry = entryById.get(item.schedule.saleId);
            return (
              <li key={item.schedule.id} className="flex items-start justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium truncate">
                    {entry?.client_id ? clientName(entry.client_id) : (entry?.description || 'Sem cliente')}
                    {item.overdue && (
                      <Badge variant="secondary" className="ml-2 bg-destructive/15 text-destructive border-destructive/30">
                        {item.daysOverdue} dia{item.daysOverdue !== 1 ? 's' : ''} de atraso
                      </Badge>
                    )}
                    {item.status === 'parcial' && (
                      <Badge variant="secondary" className="ml-2 bg-warning/15 text-warning border-warning/30">Parcial</Badge>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {entry?.description || 'Lançamento sem descrição'}
                    {' '}({item.schedule.number}/{item.schedule.installmentsTotal})
                    {' · vence '}{formatDateBR(item.schedule.dueDate)}
                    {item.paidCents > 0 && <> · já pago {formatBRL(item.paidCents)} de {formatBRL(item.schedule.amountCents)}</>}
                  </p>
                </div>
                <span className="font-semibold whitespace-nowrap">{formatBRL(item.openCents)}</span>
              </li>
            );
          })}
      </ul>
    )
  );

  const sectionTitle = (title: string, subtitle: string) => (
    <div>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <p className="text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );

  return (
    <AppLayout showFab={false}>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Relatórios Financeiros</h1>
            <p className="text-sm text-muted-foreground">Análise completa de receitas, despesas e cobranças</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={exportPDF}>
              <FileText size={16} className="mr-1.5" />
              Exportar PDF
            </Button>
            <Button size="sm" onClick={exportCSV}>
              <Download size={16} className="mr-1.5" />
              Exportar CSV
            </Button>
          </div>
        </div>

        {/* Filters: período vale para competência/caixa; aberto e
            conferência são acumulados. Busca/status valem para a tabela. */}
        <Card>
          <CardContent className="pt-4 pb-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative sm:col-span-2 lg:col-span-1">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Pesquisar cliente ou descrição"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                  className="pl-9"
                />
              </div>
              <Select value={periodFilter} onValueChange={(v) => { setPeriodFilter(v); setPage(1); }}>
                <SelectTrigger>
                  <SelectValue placeholder="Período" />
                </SelectTrigger>
                <SelectContent>
                  {periods.map((p) => (
                    <SelectItem key={p} value={p}>{formatMonth(p)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
                <SelectTrigger>
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os status</SelectItem>
                  <SelectItem value="Pago">Pago</SelectItem>
                  <SelectItem value="Pendente">Pendente</SelectItem>
                  <SelectItem value="Atrasado">Atrasado</SelectItem>
                </SelectContent>
              </Select>
              <Button onClick={() => setPage(1)} className="w-full">
                <Filter size={16} className="mr-1.5" />
                Aplicar
              </Button>
            </div>
          </CardContent>
        </Card>

        {precisaCriarConta && !isLoading && (
          <Alert className="border-warning/50 bg-warning/10 text-warning-foreground">
            <AlertTriangle className="h-4 w-4 !text-warning" />
            <AlertDescription className="text-sm text-foreground/80">
              Conta financeira ainda não criada. Conclua o primeiro acesso para os relatórios mostrarem os seus números.
            </AlertDescription>
          </Alert>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <Card>
            <CardContent className="py-12 text-center space-y-3">
              <p className="text-sm text-muted-foreground">
                Não foi possível carregar os relatórios. Confira a conexão e tente de novo.
              </p>
              <Button variant="outline" size="sm" onClick={() => refetch()}>Tentar novamente</Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* 1) Competência */}
            <div className="space-y-3">
              {sectionTitle(
                `1 · Competência — ${formatMonth(periodFilter)}`,
                'O que foi vendido e lançado no mês, pago ou não. Ainda não é dinheiro no bolso.',
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {totalCard({
                  key: 'vendido',
                  label: 'Vendido no mês',
                  cents: competencia.soldCents,
                  icon: TrendingUp,
                  color: 'text-primary',
                  bg: 'bg-primary/10',
                  border: 'border-primary/20',
                  hint: `${competencia.sales.length} venda${competencia.sales.length !== 1 ? 's' : ''} lançada${competencia.sales.length !== 1 ? 's' : ''}`,
                  children: competencia.sales.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nenhuma venda lançada neste mês.</p>
                  ) : (
                    <ul className="space-y-2">
                      {competencia.sales.map((sale) => {
                        const entry = entryById.get(sale.id);
                        return (
                          <li key={sale.id} className="flex items-start justify-between gap-3 text-sm">
                            <div className="min-w-0">
                              <p className="font-medium truncate">{clientName(sale.clientId)}</p>
                              <p className="text-xs text-muted-foreground truncate">
                                {entry?.description || 'Venda sem descrição'} · {formatDateBR(sale.date)}
                                {' · custo '}{formatBRL(sale.costCents ?? 0)}
                              </p>
                            </div>
                            <span className="font-semibold whitespace-nowrap">{formatBRL(sale.totalCents)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  ),
                })}
                {totalCard({
                  key: 'custo',
                  label: 'Custo das vendas',
                  cents: competencia.costCents,
                  icon: TrendingDown,
                  color: 'text-destructive',
                  bg: 'bg-destructive/10',
                  border: 'border-destructive/20',
                  hint: 'Custo do que foi vendido no mês',
                })}
                {totalCard({
                  key: 'margem',
                  label: 'Margem do mês',
                  cents: competencia.marginCents,
                  icon: Wallet,
                  color: competencia.marginCents >= 0 ? 'text-success' : 'text-destructive',
                  bg: competencia.marginCents >= 0 ? 'bg-success/10' : 'bg-destructive/10',
                  border: competencia.marginCents >= 0 ? 'border-success/20' : 'border-destructive/20',
                  hint: margemPercent ? `Vendido − custo (${margemPercent}% do vendido)` : 'Vendido − custo',
                })}
                {totalCard({
                  key: 'lancado',
                  label: 'Compras e despesas lançadas',
                  cents: competencia.purchasedCents,
                  icon: TrendingDown,
                  color: 'text-destructive',
                  bg: 'bg-destructive/10',
                  border: 'border-destructive/20',
                  hint: 'Lançado no mês, pago ou não — não somar com o caixa',
                })}
              </div>
            </div>

            {/* 2) Caixa */}
            <div className="space-y-3">
              {sectionTitle(
                `2 · Caixa — ${formatMonth(periodFilter)}`,
                'Dinheiro que entrou e saiu de verdade no mês. Toque num total para ver os itens até a origem.',
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                {totalCard({
                  key: 'recebido',
                  label: 'Recebido',
                  cents: caixa.receivedCents,
                  icon: DollarSign,
                  color: 'text-success',
                  bg: 'bg-success/10',
                  border: 'border-success/20',
                  hint: `${caixa.received.length} recebimento${caixa.received.length !== 1 ? 's' : ''} no mês`,
                  children: paymentList(caixa.received, 'Nenhum recebimento neste mês.'),
                })}
                {totalCard({
                  key: 'pago',
                  label: 'Pago',
                  cents: caixa.paidCents,
                  icon: TrendingDown,
                  color: 'text-destructive',
                  bg: 'bg-destructive/10',
                  border: 'border-destructive/20',
                  hint: `${caixa.paid.length} pagamento${caixa.paid.length !== 1 ? 's' : ''} no mês`,
                  children: paymentList(caixa.paid, 'Nenhum pagamento neste mês.'),
                })}
                {totalCard({
                  key: 'retirado',
                  label: 'Retirado (pró-labore)',
                  cents: caixa.withdrawnCents,
                  icon: Wallet,
                  color: 'text-primary',
                  bg: 'bg-primary/10',
                  border: 'border-primary/20',
                  hint: `${caixa.withdrawals.length} retirada${caixa.withdrawals.length !== 1 ? 's' : ''} no mês`,
                  children: paymentList(caixa.withdrawals, 'Nenhuma retirada neste mês.'),
                })}
                {totalCard({
                  key: 'comissao-recebida',
                  label: 'Comissão recebida',
                  cents: comissao.receivedCents,
                  icon: Wallet,
                  color: 'text-success',
                  bg: 'bg-success/10',
                  border: 'border-success/20',
                  hint: comissao.hasCommission
                    ? `Proporcional ao pago · a receber ${formatBRL(comissao.openCents)} · sobra prevista do mês ${formatBRL(comissao.forecastLeftoverCents)}`
                    : 'Informe a comissão na venda para acompanhar',
                  children: comissao.items.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Nenhuma comissão recebida neste mês. A comissão conta proporcional
                      ao que o cliente já pagou, não sobre o vendido.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {comissao.items.map((item) => {
                        const entry = entryById.get(item.saleId);
                        return (
                          <li key={item.saleId} className="flex items-start justify-between gap-3 text-sm">
                            <div className="min-w-0">
                              <p className="font-medium truncate">{clientName(item.clientId)}</p>
                              <p className="text-xs text-muted-foreground truncate">
                                {entry?.description || 'Venda sem descrição'} · comissão total{' '}
                                {formatBRL(item.commissionCents)} · a receber {formatBRL(item.openCents)}
                              </p>
                            </div>
                            <span className="font-semibold whitespace-nowrap">
                              {formatBRL(item.receivedInPeriodCents)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ),
                })}
                {totalCard({
                  key: 'saldo-caixa',
                  label: 'Saldo do mês',
                  cents: caixa.balanceCents,
                  icon: Wallet,
                  color: caixa.balanceCents >= 0 ? 'text-success' : 'text-destructive',
                  bg: caixa.balanceCents >= 0 ? 'bg-success/10' : 'bg-destructive/10',
                  border: caixa.balanceCents >= 0 ? 'border-success/20' : 'border-destructive/20',
                  hint: 'Recebido − pago − retirado',
                })}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <CashFlowChart data={cashFlowData} />
                <PaymentOriginChart data={paymentOrigins} />
              </div>

              <ClientRanking clients={clientRanking} />
            </div>

            {/* 3) Aberto — acumulado, sempre visível */}
            <div className="space-y-3">
              {sectionTitle(
                '3 · Em aberto — acumulado',
                'Tudo que falta receber e pagar, de qualquer mês. Não some quando o mês está zerado.',
              )}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base font-semibold">A receber</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-3 gap-4 text-center">
                      <div>
                        <div className="w-10 h-10 rounded-full flex items-center justify-center mx-auto mb-2 bg-destructive/10">
                          <AlertTriangle size={20} className="text-destructive" />
                        </div>
                        <p className="text-xs text-muted-foreground">Vencido</p>
                        <p className="text-lg font-bold">{aberto.receivable.overdueCount}</p>
                        <p className="text-sm font-semibold text-destructive">{formatBRL(aberto.receivable.overdueCents)}</p>
                      </div>
                      <div>
                        <div className="w-10 h-10 rounded-full flex items-center justify-center mx-auto mb-2 bg-warning/10">
                          <Clock size={20} className="text-warning" />
                        </div>
                        <p className="text-xs text-muted-foreground">A vencer</p>
                        <p className="text-lg font-bold">{aberto.receivable.count - aberto.receivable.overdueCount}</p>
                        <p className="text-sm font-semibold text-warning">{formatBRL(aberto.receivable.upcomingCents)}</p>
                      </div>
                      <div>
                        <div className="w-10 h-10 rounded-full flex items-center justify-center mx-auto mb-2 bg-primary/10">
                          <TrendingUp size={20} className="text-primary" />
                        </div>
                        <p className="text-xs text-muted-foreground">Total em aberto</p>
                        <p className="text-lg font-bold">{aberto.receivable.count}</p>
                        <p className="text-sm font-semibold text-primary">{formatBRL(aberto.receivable.totalCents)}</p>
                      </div>
                    </div>
                    <Button
                      variant="outline" size="sm" className="w-full"
                      aria-expanded={!!expanded['aberto-receber']}
                      onClick={() => toggle('aberto-receber')}
                    >
                      {expanded['aberto-receber'] ? 'Ocultar parcelas' : 'Ver parcelas a receber'}
                      {expanded['aberto-receber'] ? <ChevronUp size={16} className="ml-1.5" /> : <ChevronDown size={16} className="ml-1.5" />}
                    </Button>
                    {expanded['aberto-receber'] && openList(aberto.receivable, 'Nada a receber em aberto.')}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base font-semibold">A pagar</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-3 gap-4 text-center">
                      <div>
                        <div className="w-10 h-10 rounded-full flex items-center justify-center mx-auto mb-2 bg-destructive/10">
                          <AlertTriangle size={20} className="text-destructive" />
                        </div>
                        <p className="text-xs text-muted-foreground">Vencido</p>
                        <p className="text-lg font-bold">{aberto.payable.overdueCount}</p>
                        <p className="text-sm font-semibold text-destructive">{formatBRL(aberto.payable.overdueCents)}</p>
                      </div>
                      <div>
                        <div className="w-10 h-10 rounded-full flex items-center justify-center mx-auto mb-2 bg-warning/10">
                          <Clock size={20} className="text-warning" />
                        </div>
                        <p className="text-xs text-muted-foreground">A vencer</p>
                        <p className="text-lg font-bold">{aberto.payable.count - aberto.payable.overdueCount}</p>
                        <p className="text-sm font-semibold text-warning">{formatBRL(aberto.payable.upcomingCents)}</p>
                      </div>
                      <div>
                        <div className="w-10 h-10 rounded-full flex items-center justify-center mx-auto mb-2 bg-primary/10">
                          <TrendingDown size={20} className="text-primary" />
                        </div>
                        <p className="text-xs text-muted-foreground">Total em aberto</p>
                        <p className="text-lg font-bold">{aberto.payable.count}</p>
                        <p className="text-sm font-semibold text-primary">{formatBRL(aberto.payable.totalCents)}</p>
                      </div>
                    </div>
                    <Button
                      variant="outline" size="sm" className="w-full"
                      aria-expanded={!!expanded['aberto-pagar']}
                      onClick={() => toggle('aberto-pagar')}
                    >
                      {expanded['aberto-pagar'] ? 'Ocultar parcelas' : 'Ver parcelas a pagar'}
                      {expanded['aberto-pagar'] ? <ChevronUp size={16} className="ml-1.5" /> : <ChevronDown size={16} className="ml-1.5" />}
                    </Button>
                    {expanded['aberto-pagar'] && openList(aberto.payable, 'Nada a pagar em aberto.')}
                  </CardContent>
                </Card>
              </div>
            </div>

            {/* 4) Conferência */}
            <div className="space-y-3">
              {sectionTitle(
                '4 · Conferência de saldo',
                'Saldo inicial + tudo que entrou − tudo que saiu, desde a abertura da conta (não só o mês selecionado).',
              )}
              <Card>
                <CardContent className="pt-4 pb-4 space-y-4">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-center">
                    <div>
                      <p className="text-xs text-muted-foreground">Saldo inicial</p>
                      <p className="text-lg font-bold">{formatBRL(conferencia.openingBalanceCents)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Entrou</p>
                      <p className="text-lg font-bold text-success">+ {formatBRL(conferencia.inCents)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Saiu</p>
                      <p className="text-lg font-bold text-destructive">− {formatBRL(conferencia.outCents)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Saldo esperado</p>
                      <p className={`text-lg font-bold ${conferencia.expectedBalanceCents >= 0 ? 'text-success' : 'text-destructive'}`}>
                        {formatBRL(conferencia.expectedBalanceCents)}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="saldo-real" className="text-sm font-medium text-foreground">
                      Saldo real agora (banco + dinheiro)
                    </label>
                    <div className="relative max-w-xs">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">R$</span>
                      <Input
                        id="saldo-real"
                        value={saldoReal}
                        onChange={(e) => setSaldoReal(e.target.value)}
                        placeholder="0,00"
                        className="pl-9"
                        inputMode="decimal"
                      />
                    </div>
                    {saldoRealInvalido && (
                      <p className="text-sm text-destructive">Valor inválido. Use o formato 1.234,56.</p>
                    )}
                    {diferencaCents === null && !saldoRealInvalido && (
                      <p className="text-sm text-muted-foreground">
                        Informe o saldo real para ver se bate com o esperado.
                      </p>
                    )}
                    {diferencaCents === 0 && (
                      <p className="text-sm font-semibold text-success flex items-center gap-1.5">
                        <CheckCircle2 size={16} />
                        Bateu: diferença de {formatBRL(0)}.
                      </p>
                    )}
                    {diferencaCents !== null && diferencaCents !== 0 && (
                      <p className="text-sm font-semibold text-destructive flex items-center gap-1.5">
                        <AlertTriangle size={16} />
                        Diferença de {formatBRL(Math.abs(diferencaCents))}: o saldo real está{' '}
                        {diferencaCents > 0 ? 'maior' : 'menor'} que o esperado.
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Tabela detalhada */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-semibold">Lançamentos Detalhados</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Caixa do mês (Pago) + tudo que está em aberto (Pendente/Atrasado). A busca e o status filtram só esta tabela.
                </p>
              </CardHeader>
              <CardContent className="p-0">
                {paginatedRows.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground text-sm">
                    Nenhum lançamento encontrado para os filtros selecionados.
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Cliente</TableHead>
                        <TableHead className="hidden sm:table-cell">Descrição</TableHead>
                        <TableHead>Valor</TableHead>
                        <TableHead className="hidden md:table-cell">Pagamento</TableHead>
                        <TableHead className="hidden sm:table-cell">Data</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedRows.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="font-medium">{row.cliente}</TableCell>
                          <TableCell className="hidden sm:table-cell text-muted-foreground">{row.descricao}</TableCell>
                          <TableCell className={row.valorCents < 0 ? 'text-destructive' : ''}>
                            {formatBRL(row.valorCents)}
                          </TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground">{row.forma_pagamento}</TableCell>
                          <TableCell className="hidden sm:table-cell text-muted-foreground">
                            {formatDateBR(row.data)}
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary"
                              className={
                                row.status === 'Pago'
                                  ? 'bg-success/15 text-success border-success/30 hover:bg-success/20'
                                  : row.status === 'Atrasado'
                                    ? 'bg-destructive/15 text-destructive border-destructive/30 hover:bg-destructive/20'
                                    : 'bg-warning/15 text-warning border-warning/30 hover:bg-warning/20'
                              }
                            >
                              {row.status}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}

                {totalPages > 1 && (
                  <div className="flex items-center justify-between px-4 py-3 border-t border-border">
                    <p className="text-xs text-muted-foreground">
                      {filtered.length} resultado{filtered.length !== 1 ? 's' : ''}
                    </p>
                    <div className="flex gap-1">
                      {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                        <Button
                          key={p}
                          variant={p === page ? 'default' : 'outline'}
                          size="sm"
                          className="h-8 w-8 p-0"
                          onClick={() => setPage(p)}
                        >
                          {p}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AppLayout>
  );
}
