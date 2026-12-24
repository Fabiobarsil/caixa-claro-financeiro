// CaixaCertus — Meu Pró-Labore adaptado à camada de dados nova.
//
// Fonte única: useContaFinanceira() (mês atual) -> prolabore seguro do motor
// (safeProlabore via hook), tudo em centavos:
//   availableCents = recebido no mês − pago no mês − já retirado no mês
//                    − reserva (a pagar vencidas + que vencem em até 7 dias)
//   suggestedCents = percent% do disponível, com percent vindo de
//                    accounts.prolabore_percent (configurável na conta,
//                    NÃO mais fixo em 40%).
// "Quanto quero tirar" grava de verdade com registrarRetirada (mutacoes.ts):
// vira movimento de caixa kind='retirada', baixa o disponível, entra no
// histórico abaixo e na conferência dos Relatórios. Validação contra
// availableCents antes de gravar + refresh da query ao concluir.
//
// TODO(camada): o disponível é calculado sobre o caixa do MÊS ATUAL
// (relatorio.caixa do hook). Saldo acumulado de meses anteriores / saldo
// inicial (conferencia.expectedBalanceCents) NÃO entra na conta: se sobrou
// caixa do mês passado, o disponível pode ficar menor que o dinheiro real.
// Fechar a regra com o Fabio (mês x acumulado) antes de mudar o motor.
// TODO(camada): não há mutação para editar accounts.prolabore_percent
// depois da criação da conta (mutacoes.ts só tem criarConta). A tela mostra
// o percentual vigente; editar exige API/tela de configuração nova.
// TODO(camada): a validação contra availableCents é só no cliente;
// registrarRetirada não confere saldo no servidor. Dois aparelhos tirando
// ao mesmo tempo podem passar do disponível (ver riscos do mapa: RPC).
// TODO(camada): sem botão de estornar retirada nesta tela. estornarPagamento
// existe, mas o hook classifica o estorno sem alocações como pagamento
// (pagamentosDespesa), não como redução de retiradas — o caixa fecha, mas
// os rótulos Pago/Retirado dos Relatórios ficam estranhos. Ajustar o hook
// antes de expor o botão. Retirada já estornada aparece marcada no histórico.
// TODO(camada): method é texto livre no schema; as opções abaixo
// (pix/dinheiro/transferencia) são o vocabulário usado nos Relatórios.

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import AppLayout from '@/components/AppLayout';
import { CONTA_FINANCEIRA_KEY, useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { formatBRL } from '@/lib/financeiro/financeiro';
import { registrarRetirada } from '@/lib/financeiro/mutacoes';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';

const METHOD_LABELS: Record<string, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  transferencia: 'Transferência',
  cartao_credito: 'Cartão de Crédito',
  cartao_debito: 'Cartão de Débito',
};

function formatDateBR(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('pt-BR');
}

export default function Prolabore() {
  const queryClient = useQueryClient();
  const {
    raw, relatorio, prolabore, comissao, precisaCriarConta, today,
    isLoading, error, refetch,
  } = useContaFinanceira();
  const [desired, setDesired] = useState('');
  const [method, setMethod] = useState('pix');
  const [submitting, setSubmitting] = useState(false);

  const { availableCents, reserveCents, suggestedCents } = prolabore;
  // Percentual da conta (accounts.prolabore_percent); prolabore.percent já
  // vem do hook com esse valor. Sem conta, o hook usa o padrão da criação.
  const percent = raw.conta?.prolabore_percent ?? prolabore.percent;
  const hasAvailable = availableCents > 0;

  // Reserva detalhada: vencidas (aberto.payable) + a vencer em até 7 dias
  // (o resto da reserva do motor, que inclui vencimento de hoje até +7 dias).
  const reserveOverdueCents = relatorio.aberto.payable.overdueCents;
  const reserveNext7DaysCents = Math.max(0, reserveCents - reserveOverdueCents);

  // Campo mascarado em centavos: dígitos digitados = centavos.
  const desiredCents = parseInt(desired.replace(/\D/g, ''), 10) || 0;
  const percentage = hasAvailable && desiredCents > 0
    ? ((desiredCents / availableCents) * 100).toFixed(1)
    : null;
  const exceedsAvailable = desiredCents > Math.max(0, availableCents);
  const canSubmit = !isLoading && !submitting && !!raw.conta
    && desiredCents > 0 && !exceedsAvailable;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawDigits = e.target.value.replace(/\D/g, '');
    if (!rawDigits) { setDesired(''); return; }
    const num = parseInt(rawDigits, 10) / 100;
    setDesired(num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  };

  const handleRegistrarRetirada = async () => {
    if (!raw.conta) {
      toast.error('Conta financeira ainda não criada. Conclua o primeiro acesso.');
      return;
    }
    if (desiredCents <= 0) {
      toast.error('Informe quanto você quer tirar.');
      return;
    }
    if (desiredCents > availableCents) {
      toast.error(`Valor acima do disponível seguro (${formatBRL(Math.max(0, availableCents))}).`);
      return;
    }
    setSubmitting(true);
    try {
      await registrarRetirada(raw.conta.id, {
        amountCents: desiredCents,
        date: today,
        method,
      });
      // Refresh: invalida a fonte única; disponível, histórico e as outras
      // telas (Relatórios/conferência) recalculam do mesmo motor.
      await queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });
      toast.success(`Retirada de ${formatBRL(desiredCents)} registrada.`);
      setDesired('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível registrar a retirada.');
    } finally {
      setSubmitting(false);
    }
  };

  // Histórico: retiradas gravadas (payments kind='retirada'), mais recentes
  // primeiro (raw.pagamentos já vem ordenado por data desc do hook).
  const historico = useMemo(() => {
    const reversedIds = new Set(
      raw.pagamentos
        .filter((p) => p.kind === 'estorno' && p.reverses_payment_id)
        .map((p) => p.reverses_payment_id as string),
    );
    return raw.pagamentos
      .filter((p) => p.kind === 'retirada')
      .map((p) => ({ ...p, estornada: reversedIds.has(p.id) }));
  }, [raw.pagamentos]);

  return (
    <AppLayout showFab={false}>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
            <Wallet size={22} className="text-primary" />
            Meu Pró-Labore
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Quanto você pode tirar este mês</p>
        </div>

        {precisaCriarConta && !isLoading && (
          <Alert className="border-warning/50 bg-warning/10 text-warning-foreground">
            <AlertTriangle className="h-4 w-4 !text-warning" />
            <AlertDescription className="text-sm text-foreground/80">
              Conta financeira ainda não criada. Conclua o primeiro acesso para calcular e registrar o pró-labore.
            </AlertDescription>
          </Alert>
        )}

        {error && !isLoading && (
          <Alert variant="destructive" className="border-warning/50 bg-warning/10 text-warning-foreground">
            <AlertTriangle className="h-4 w-4 !text-warning" />
            <AlertDescription className="text-sm text-foreground/80">
              Não foi possível carregar o pró-labore.{' '}
              <button type="button" className="underline font-medium" onClick={() => refetch()}>
                Tentar novamente
              </button>
            </AlertDescription>
          </Alert>
        )}

        {/* KPI Cards */}
        {isLoading ? (
          <div className="grid grid-cols-2 gap-4">
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            <div className={cn(
              'rounded-2xl p-5 border shadow-sm',
              hasAvailable
                ? 'bg-gradient-to-br from-emerald-50 to-emerald-100/50 border-emerald-200/60'
                : 'bg-gradient-to-br from-slate-50 to-slate-100/50 border-slate-200/60',
            )}>
              <p className="text-xs font-medium text-muted-foreground mb-2">Disponível seguro para retirar</p>
              <p className={cn('text-2xl font-bold tracking-tight', hasAvailable ? 'text-emerald-600' : 'text-slate-600')}>
                {formatBRL(availableCents)}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Caixa do mês já descontando a reserva das contas a pagar
              </p>
            </div>

            <div className={cn(
              'rounded-2xl p-5 border shadow-sm',
              'bg-gradient-to-br from-blue-50 to-blue-100/50 border-blue-200/60',
            )}>
              <p className="text-xs font-medium text-muted-foreground mb-2">
                Pró-labore sugerido ({percent}% do disponível)
              </p>
              <p className="text-2xl font-bold tracking-tight text-blue-600">
                {formatBRL(suggestedCents)}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {comissao.hasCommission
                  ? 'Limitado à comissão já recebida no mês, para não tirar do dinheiro das contas'
                  : 'Percentual configurado na sua conta; o restante fica no caixa do negócio'}
              </p>
            </div>
          </div>
        )}

        {/* Como o disponível é calculado */}
        {!isLoading && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold">Como chegamos nesse valor</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Recebido no mês (entrou de verdade)</span>
                <span className="font-semibold text-success">+ {formatBRL(relatorio.caixa.receivedCents)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Pago no mês</span>
                <span className="font-semibold text-destructive">− {formatBRL(relatorio.caixa.paidCents)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Já retirado no mês</span>
                <span className="font-semibold text-destructive">− {formatBRL(relatorio.caixa.withdrawnCents)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Reserva para contas a pagar</span>
                <span className="font-semibold text-destructive">− {formatBRL(reserveCents)}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                A reserva guarda o dinheiro das contas a pagar vencidas
                ({formatBRL(reserveOverdueCents)}) e das que vencem nos próximos 7 dias
                ({formatBRL(reserveNext7DaysCents)}), para a retirada não deixar o negócio sem caixa.
                Venda ainda não recebida não entra na conta.
              </p>
              {comissao.hasCommission && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Comissão recebida no mês (proporcional ao pago)</span>
                    <span className="font-semibold text-success">{formatBRL(comissao.receivedCents)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Comissão a receber (parcelas abertas)</span>
                    <span className="font-semibold">{formatBRL(comissao.openCents)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Sobra prevista do mês (comissão do período − contas)</span>
                    <span className={cn('font-semibold', comissao.forecastLeftoverCents >= 0 ? 'text-success' : 'text-destructive')}>
                      {formatBRL(comissao.forecastLeftoverCents)}
                    </span>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between border-t border-border pt-2">
                <span className="font-medium">Disponível seguro</span>
                <span className={cn('font-bold', hasAvailable ? 'text-emerald-600' : 'text-destructive')}>
                  {formatBRL(availableCents)}
                </span>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Warning banner */}
        {!isLoading && !hasAvailable && (
          <Alert variant="destructive" className="border-warning/50 bg-warning/10 text-warning-foreground">
            <AlertTriangle className="h-4 w-4 !text-warning" />
            <AlertDescription className="text-sm text-foreground/80">
              Sem caixa seguro para retirar agora. Pró-labore não recomendado neste momento.
            </AlertDescription>
          </Alert>
        )}

        {/* Input + registro de verdade */}
        <div className="space-y-2">
          <label htmlFor="quanto-quero-tirar" className="text-sm font-medium text-foreground">
            Quanto quero tirar
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">R$</span>
              <Input
                id="quanto-quero-tirar"
                value={desired}
                onChange={handleChange}
                placeholder="0,00"
                className="pl-9"
                inputMode="numeric"
                disabled={isLoading || submitting || !raw.conta}
              />
            </div>
            <Select value={method} onValueChange={setMethod} disabled={isLoading || submitting}>
              <SelectTrigger className="sm:w-44" aria-label="Forma da retirada">
                <SelectValue placeholder="Forma" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pix">Pix</SelectItem>
                <SelectItem value="dinheiro">Dinheiro</SelectItem>
                <SelectItem value="transferencia">Transferência</SelectItem>
              </SelectContent>
            </Select>
            <Button onClick={handleRegistrarRetirada} disabled={!canSubmit}>
              {submitting && <Loader2 size={16} className="mr-1.5 animate-spin" />}
              {desiredCents > 0
                ? `Registrar retirada de ${formatBRL(desiredCents)}`
                : 'Registrar retirada'}
            </Button>
          </div>
          {hasAvailable && percentage && !exceedsAvailable && (
            <p className="text-sm text-muted-foreground">
              Isso representa <span className="font-semibold text-foreground">{percentage}%</span> do disponível seguro.
            </p>
          )}
          {exceedsAvailable && desiredCents > 0 && (
            <p className="text-sm text-destructive">
              Valor acima do disponível seguro ({formatBRL(Math.max(0, availableCents))}).
              Tire no máximo esse valor para não faltar para as contas a pagar.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Ao registrar, a retirada sai do caixa do negócio, entra no histórico abaixo
            e na conferência de saldo dos Relatórios.
          </p>
        </div>

        {/* Histórico de retiradas */}
        {!isLoading && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold">Histórico de retiradas</CardTitle>
              <p className="text-sm text-muted-foreground">
                Retirado neste mês: {formatBRL(relatorio.caixa.withdrawnCents)}
              </p>
            </CardHeader>
            <CardContent>
              {historico.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma retirada registrada ainda. A primeira aparece aqui assim que você registrar.
                </p>
              ) : (
                <ul className="space-y-2">
                  {historico.slice(0, 10).map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {formatDateBR(p.date)}
                          {p.estornada && (
                            <Badge variant="secondary" className="ml-2 bg-destructive/15 text-destructive border-destructive/30">
                              Estornada
                            </Badge>
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {p.method ? METHOD_LABELS[p.method] || p.method : 'Forma não informada'}
                        </p>
                      </div>
                      <span className={cn(
                        'font-semibold whitespace-nowrap',
                        p.estornada ? 'text-muted-foreground line-through' : '',
                      )}>
                        {formatBRL(Number(p.amount_cents))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {historico.length > 10 && (
                <p className="text-xs text-muted-foreground mt-3">
                  Mostrando as 10 retiradas mais recentes de {historico.length}.
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </AppLayout>
  );
}
