// CaixaCertus — Gestão de Assinaturas (super admin, SÓ metadados).
// Regra de Fabio (24/12/2026): super admin vê quem está na operação,
// plano/status, individual x equipe, colaboradores ativos/inativos e
// contagens da estrutura — NUNCA o conteúdo do assinante (clientes,
// valores, lançamentos). Por isso assinantes vêm da função
// admin_assinantes_resumo() (SCHEMA-EQUIPE.sql), não de SELECT direto
// em accounts/subscriptions.
// Destino na branch reconstrucao-nucleo: src/pages/AdminSubscriptions.tsx
//
// Banco novo (caixacertus-novo): assinantes = accounts + subscriptions
// (não há mais v_subscriptions_panel / profiles). Eventos e requisições
// vêm de webhook_events / webhook_requests, que NÃO têm política para
// usuário comum: a leitura só funciona depois de aplicar o
// SCHEMA-ADMIN.sql (policies de leitura para super admin). Sem isso, as
// abas mostram estado honesto de bloqueio — nunca lista vazia fingindo
// que não há dado.
//
// Papel super admin: tabela public.system_admins (ver SCHEMA-ADMIN.sql).
// Esta página confere o próprio usuário nessa tabela e também aceita o
// isSystemAdmin do AuthContext.
// TODO(admin): AuthContext ainda devolve isSystemAdmin=false sempre;
// quando ele passar a ler system_admins, o item "Assinaturas" aparece
// no menu do Owner e esta conferência local vira só redundância.
// Nada de e-mail/senha/token hardcoded aqui: quem é Owner é dado no
// banco, gravado pelo painel/service_role, nunca pelo client.

import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Users, FileText, Activity, RefreshCw, Send, ShieldAlert, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { formatDistanceToNow } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import AppLayout from '@/components/AppLayout';
import { useAuth } from '@/contexts/AuthContext';

// Tabelas do banco novo fora de integrations/supabase/types.ts (banco
// antigo). Regerar os tipos do projeto caixacertus-novo e remover o cast.
const db = supabase as any;

interface Subscriber {
  accountId: string;
  email: string;
  name: string;
  niche: string;
  isSystemAdmin: boolean;
  tier: string | null; // essencial | profissional | trial
  plan: string | null; // período: mensal | semestral | anual
  tipoPlano: string; // individual | equipe
  status: string;
  startDate: string | null;
  expirationDate: string | null;
  accountCreatedAt: string | null;
  lastSignInAt: string | null;
  clientes: number;
  clientesAtivos: number;
  lancamentos: number;
  lancamentos30d: number;
  produtosAtivos: number;
  colaboradoresAtivos: number;
  colaboradoresInativos: number;
  convitesPendentes: number;
}

interface WebhookRequest {
  id: string;
  created_at: string;
  status_code: number;
  reason: string | null;
}

interface WebhookEvent {
  id: string;
  created_at: string;
  email: string | null;
  event_type: string | null;
  plan: string | null;
  status_applied: string | null;
  success: boolean | null;
  error_message: string | null;
  processed: boolean;
}

type TabState<T> = { rows: T[]; error: string | null };

const EMPTY = <T,>(): TabState<T> => ({ rows: [], error: null });

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String((err as any)?.message ?? err);
}

export default function AdminSubscriptions() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user, isSystemAdmin: contextIsSystemAdmin, isLoading: authLoading } = useAuth();

  // null = ainda conferindo; true/false = papel confirmado no banco.
  const [roleCheck, setRoleCheck] = useState<boolean | null>(null);
  const [subscribers, setSubscribers] = useState<TabState<Subscriber>>(EMPTY);
  const [webhookRequests, setWebhookRequests] = useState<TabState<WebhookRequest>>(EMPTY);
  const [webhookEvents, setWebhookEvents] = useState<TabState<WebhookEvent>>(EMPTY);
  const [isLoading, setIsLoading] = useState(false);

  // Simulator state
  const [simEmail, setSimEmail] = useState('');
  const [simEvent, setSimEvent] = useState('');
  const [simProduct, setSimProduct] = useState('');
  const [isSimulating, setIsSimulating] = useState(false);

  const isSystemAdmin = contextIsSystemAdmin || roleCheck === true;
  const checkingRole = authLoading || (roleCheck === null && !contextIsSystemAdmin);

  // Confere o papel na tabela system_admins (RLS deixa o próprio usuário
  // ler a sua linha). Tabela ausente/erro = sem papel, sem fingir acesso.
  useEffect(() => {
    if (authLoading) return;
    if (contextIsSystemAdmin) {
      setRoleCheck(true);
      return;
    }
    if (!user?.id) {
      setRoleCheck(false);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error } = await db
        .from('system_admins')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle();
      if (!cancelled) setRoleCheck(!error && !!data);
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, contextIsSystemAdmin, user?.id]);

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    // Cada aba busca separada: RLS bloqueando webhook não derruba a
    // lista de assinantes, e o erro aparece na aba certa.
    const [resumoRes, requestsRes, eventsRes] = await Promise.all([
      db.rpc('admin_assinantes_resumo'),
      db.from('webhook_requests')
        .select('id, created_at, status_code, reason')
        .order('created_at', { ascending: false })
        .limit(20),
      db.from('webhook_events')
        .select('id, created_at, email, event_type, plan, status_applied, success, error_message, processed')
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    if (resumoRes.error) {
      setSubscribers({ rows: [], error: errorMessage(resumoRes.error) });
    } else {
      const rows: Subscriber[] = (resumoRes.data ?? []).map((r: any) => ({
        accountId: r.account_id,
        email: r.owner_email ?? '—',
        name: r.business_name,
        niche: r.niche,
        isSystemAdmin: !!r.is_system_admin,
        tier: r.tier ?? null,
        plan: r.plan ?? null,
        tipoPlano: r.tipo_plano ?? 'individual',
        status: r.status ?? 'sem_assinatura',
        startDate: r.started_at ?? null,
        expirationDate: r.current_period_end ?? null,
        accountCreatedAt: r.account_created_at ?? null,
        lastSignInAt: r.owner_last_sign_in_at ?? null,
        clientes: Number(r.qtd_clientes ?? 0),
        clientesAtivos: Number(r.qtd_clientes_ativos ?? 0),
        lancamentos: Number(r.qtd_lancamentos ?? 0),
        lancamentos30d: Number(r.qtd_lancamentos_30d ?? 0),
        produtosAtivos: Number(r.qtd_produtos_ativos ?? 0),
        colaboradoresAtivos: Number(r.qtd_colaboradores_ativos ?? 0),
        colaboradoresInativos: Number(r.qtd_colaboradores_inativos ?? 0),
        convitesPendentes: Number(r.qtd_convites_pendentes ?? 0),
      }));
      setSubscribers({ rows, error: null });
    }

    setWebhookRequests(
      requestsRes.error
        ? { rows: [], error: errorMessage(requestsRes.error) }
        : { rows: requestsRes.data ?? [], error: null },
    );
    setWebhookEvents(
      eventsRes.error
        ? { rows: [], error: errorMessage(eventsRes.error) }
        : { rows: eventsRes.data ?? [], error: null },
    );
    setIsLoading(false);
  }, []);

  useEffect(() => {
    if (!checkingRole && isSystemAdmin) {
      fetchData();
    }
  }, [checkingRole, isSystemAdmin, fetchData]);

  if (checkingRole) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center min-h-[50vh]">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </AppLayout>
    );
  }

  if (!isSystemAdmin) {
    return (
      <AppLayout>
        <div className="flex flex-col items-center justify-center min-h-[50vh] gap-4">
          <ShieldAlert className="h-16 w-16 text-destructive" />
          <h1 className="text-xl font-bold">Acesso Restrito</h1>
          <p className="text-muted-foreground">Esta página é exclusiva para o Owner do sistema.</p>
          <Button onClick={() => navigate('/configuracoes')}>Voltar</Button>
        </div>
      </AppLayout>
    );
  }

  const simulateWebhook = async () => {
    if (!simEmail || !simEvent || !simProduct) {
      toast({
        title: 'Preencha todos os campos',
        variant: 'destructive',
      });
      return;
    }

    setIsSimulating(true);
    try {
      // A simulação roda na função de servidor (kiwify-webhook), que é
      // quem tem service_role e valida que o chamador é super admin
      // pelo JWT. NENHUM token vai daqui: token de webhook no client
      // seria segredo vazado. Sem a função publicada, o erro aparece
      // como ele é — nada de sucesso fingido.
      const { data, error } = await supabase.functions.invoke('kiwify-webhook', {
        body: {
          simulation: true,
          email: simEmail,
          event: simEvent,
          plan: simProduct,
        },
      });

      if (error) throw error;

      toast({
        title: 'Webhook simulado',
        description: `Resultado: ${data?.message || 'Processado'}`,
      });

      await fetchData();
    } catch (err) {
      console.error('Simulation error:', err);
      toast({
        title: 'Simulação não executada',
        description:
          'A função de servidor do webhook ainda não respondeu. ' +
          'Ela precisa ser publicada no Supabase antes de simular. ' +
          `Detalhe: ${errorMessage(err)}`,
        variant: 'destructive',
      });
    } finally {
      setIsSimulating(false);
    }
  };

  const getStatusBadge = (status: string | null) => {
    const variants: Record<string, { variant: 'default' | 'secondary' | 'destructive' | 'outline'; label: string }> = {
      ativa: { variant: 'default', label: 'Ativo' },
      ativo: { variant: 'default', label: 'Ativo' },
      active: { variant: 'default', label: 'Ativo' },
      trial: { variant: 'secondary', label: 'trial' },
      pendente: { variant: 'secondary', label: 'Pendente' },
      vencida: { variant: 'destructive', label: 'Vencida' },
      em_atraso: { variant: 'destructive', label: 'Em Atraso' },
      cancelada: { variant: 'outline', label: 'Cancelado' },
      cancelado: { variant: 'outline', label: 'Cancelado' },
      expirado: { variant: 'outline', label: 'Expirado' },
      sem_assinatura: { variant: 'outline', label: 'Sem assinatura' },
      none: { variant: 'outline', label: 'none' },
    };
    const config = variants[status ?? 'none'] || { variant: 'outline' as const, label: status ?? '-' };
    return <Badge variant={config.variant}>{config.label}</Badge>;
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return '-';
    // Datas de período vêm como yyyy-MM-dd: meio-dia evita virar o dia
    // anterior no fuso de São Paulo.
    const date = dateStr.length === 10 ? new Date(`${dateStr}T12:00:00`) : new Date(dateStr);
    return date.toLocaleDateString('pt-BR');
  };

  const formatTimeAgo = (dateStr: string) => {
    return formatDistanceToNow(new Date(dateStr), { addSuffix: true, locale: ptBR });
  };

  const blockedNotice = (error: string) => (
    <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
      <p className="font-medium text-destructive">Não foi possível ler estes dados.</p>
      <p className="text-muted-foreground mt-1">
        No banco novo, webhook só é lido por super admin depois de aplicar o
        SCHEMA-ADMIN.sql. Se ele já foi aplicado, confira as policies.
      </p>
      <p className="text-muted-foreground mt-1 font-mono text-xs">{error}</p>
    </div>
  );

  return (
    <AppLayout>
      <div className="container py-6 max-w-6xl">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => navigate('/configuracoes')}>
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div>
              <h1 className="text-2xl font-bold">Gestão de Assinaturas</h1>
              <p className="text-muted-foreground">Quem está na operação, plano e estrutura — sem ver o conteúdo do assinante</p>
            </div>
          </div>
          <Button onClick={fetchData} disabled={isLoading} variant="outline">
            <RefreshCw className={`h-4 w-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        </div>

        <div className="grid gap-4 md:grid-cols-4 mb-6">
          {[
            { label: 'Assinantes', value: subscribers.rows.length },
            { label: 'Planos ativos/trial', value: subscribers.rows.filter((r) => ['ativa','trial'].includes(r.status)).length },
            { label: 'Contas de equipe', value: subscribers.rows.filter((r) => r.tipoPlano === 'equipe').length },
            { label: 'Colaboradores ativos', value: subscribers.rows.reduce((sum, r) => sum + r.colaboradoresAtivos, 0) },
          ].map((card) => (
            <Card key={card.label}>
              <CardHeader className="pb-2">
                <CardDescription>{card.label}</CardDescription>
                <CardTitle className="text-3xl">{card.value}</CardTitle>
              </CardHeader>
            </Card>
          ))}
        </div>

        <Tabs defaultValue="subscribers" className="space-y-4">
          <TabsList>
            <TabsTrigger value="subscribers">
              <Users className="h-4 w-4 mr-2" />
              Assinantes
            </TabsTrigger>
            <TabsTrigger value="requests">
              <FileText className="h-4 w-4 mr-2" />
              Requisições
            </TabsTrigger>
            <TabsTrigger value="events">
              <Activity className="h-4 w-4 mr-2" />
              Eventos
            </TabsTrigger>
            <TabsTrigger value="simulator">
              <Send className="h-4 w-4 mr-2" />
              Simulador
            </TabsTrigger>
          </TabsList>

          {/* Subscribers Tab */}
          <TabsContent value="subscribers">
            <Card>
              <CardHeader>
                <CardTitle>Lista de Assinantes</CardTitle>
                <CardDescription>
                  Metadados apenas: plano, equipe e contagens. Clientes e valores do assinante não aparecem aqui.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {subscribers.error && subscribers.rows.length === 0 ? (
                  blockedNotice(subscribers.error)
                ) : (
                  <>
                    {subscribers.error && (
                      <p className="text-sm text-destructive mb-4">{subscribers.error}</p>
                    )}
                    <div className="overflow-x-auto">
                    <Table className="min-w-[1100px]">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Email</TableHead>
                          <TableHead>Nome</TableHead>
                          <TableHead>Tipo</TableHead>
                          <TableHead>Plano</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Equipe</TableHead>
                          <TableHead>Estrutura</TableHead>
                          <TableHead>Último acesso</TableHead>
                          <TableHead>Início</TableHead>
                          <TableHead>Expira</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {subscribers.rows.map((sub) => (
                          <TableRow key={sub.accountId}>
                            <TableCell className="font-mono text-sm">{sub.email}</TableCell>
                            <TableCell>{sub.name}</TableCell>
                            <TableCell>
                              {sub.isSystemAdmin ? (
                                <Badge className="bg-amber-500/10 text-amber-600 border-amber-500/20">Owner</Badge>
                              ) : (
                                <Badge variant="outline">Usuário</Badge>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-col gap-1">
                                <Badge variant="secondary">
                                  {sub.plan === 'vitalicio' ? 'Vitalício' : sub.tier ?? sub.plan ?? 'sem plano'}
                                  {sub.plan !== 'vitalicio' && sub.tier && sub.plan ? ` · ${sub.plan}` : ''}
                                </Badge>
                                <span className="text-xs text-muted-foreground">
                                  {sub.tipoPlano === 'equipe' ? 'Equipe' : 'Individual'}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell>{getStatusBadge(sub.status)}</TableCell>
                            <TableCell className="text-sm">
                              {sub.colaboradoresAtivos} ativo(s)
                              <span className="block text-xs text-muted-foreground">
                                {sub.colaboradoresInativos} inativo(s)
                                {sub.convitesPendentes > 0 ? ` · ${sub.convitesPendentes} convite(s)` : ''}
                              </span>
                            </TableCell>
                            <TableCell className="text-sm">
                              {sub.clientes} cliente(s) · {sub.lancamentos} lançamento(s)
                              <span className="block text-xs text-muted-foreground">
                                {sub.lancamentos30d} nos últimos 30 dias · {sub.produtosAtivos} produto(s)
                              </span>
                            </TableCell>
                            <TableCell>{sub.lastSignInAt ? formatTimeAgo(sub.lastSignInAt) : '-'}</TableCell>
                            <TableCell>{formatDate(sub.startDate)}</TableCell>
                            <TableCell>{sub.plan === 'vitalicio' ? 'Nunca' : formatDate(sub.expirationDate)}</TableCell>
                          </TableRow>
                        ))}
                        {subscribers.rows.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={10} className="text-center text-muted-foreground">
                              Nenhum assinante encontrado
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Requests Tab */}
          <TabsContent value="requests">
            <Card>
              <CardHeader>
                <CardTitle>Últimas Requisições</CardTitle>
                <CardDescription>
                  Histórico de todas as requisições recebidas (incluindo falhas)
                </CardDescription>
              </CardHeader>
              <CardContent>
                {webhookRequests.error ? (
                  blockedNotice(webhookRequests.error)
                ) : (
                  <div className="overflow-x-auto"><Table className="min-w-[640px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Data</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Motivo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {webhookRequests.rows.map((req) => (
                        <TableRow key={req.id}>
                          <TableCell className="text-sm">{formatTimeAgo(req.created_at)}</TableCell>
                          <TableCell>
                            <Badge variant={req.status_code < 400 ? 'default' : 'destructive'}>
                              {req.status_code}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground max-w-md truncate">
                            {req.reason || '-'}
                          </TableCell>
                        </TableRow>
                      ))}
                      {webhookRequests.rows.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={3} className="text-center text-muted-foreground">
                            Nenhuma requisição registrada
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table></div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Events Tab */}
          <TabsContent value="events">
            <Card>
              <CardHeader>
                <CardTitle>Eventos Processados</CardTitle>
                <CardDescription>
                  Histórico de eventos que foram processados pelo webhook
                </CardDescription>
              </CardHeader>
              <CardContent>
                {webhookEvents.error ? (
                  blockedNotice(webhookEvents.error)
                ) : (
                  <div className="overflow-x-auto"><Table className="min-w-[820px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Data</TableHead>
                        <TableHead>Email</TableHead>
                        <TableHead>Evento</TableHead>
                        <TableHead>Plano</TableHead>
                        <TableHead>Status Aplicado</TableHead>
                        <TableHead>Resultado</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {webhookEvents.rows.map((event) => (
                        <TableRow key={event.id}>
                          <TableCell className="text-sm">{formatTimeAgo(event.created_at)}</TableCell>
                          <TableCell className="font-mono text-sm">{event.email || '-'}</TableCell>
                          <TableCell className="text-sm">{event.event_type || '-'}</TableCell>
                          <TableCell>
                            {event.plan && (
                              <Badge variant="secondary">{event.plan}</Badge>
                            )}
                          </TableCell>
                          <TableCell>{getStatusBadge(event.status_applied)}</TableCell>
                          <TableCell>
                            {event.success ? (
                              <Badge variant="default">Sucesso</Badge>
                            ) : (
                              <Badge variant="destructive" title={event.error_message || ''}>
                                Erro
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                      {webhookEvents.rows.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center text-muted-foreground">
                            Nenhum evento processado
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table></div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Simulator Tab */}
          <TabsContent value="simulator">
            <Card>
              <CardHeader>
                <CardTitle>Simulador de Webhook</CardTitle>
                <CardDescription>
                  Simule eventos do Kiwify para testar o fluxo de assinatura
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 md:grid-cols-3">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Email do Cliente</label>
                    <Input
                      type="email"
                      placeholder="cliente@exemplo.com"
                      value={simEmail}
                      onChange={(e) => setSimEmail(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Evento</label>
                    <Select value={simEvent} onValueChange={setSimEvent}>
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione o evento" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="order_approved">Compra Aprovada</SelectItem>
                        <SelectItem value="subscription_renewed">Assinatura Renovada</SelectItem>
                        <SelectItem value="payment_approved">Pagamento Aprovado</SelectItem>
                        <SelectItem value="subscription_canceled">Assinatura Cancelada</SelectItem>
                        <SelectItem value="chargeback">Chargeback</SelectItem>
                        <SelectItem value="subscription_late">Assinatura Atrasada</SelectItem>
                        <SelectItem value="billet_created">Boleto/PIX Gerado</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Produto</label>
                    <Select value={simProduct} onValueChange={setSimProduct}>
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione o plano" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mensal">Plano Mensal</SelectItem>
                        <SelectItem value="semestral">Plano Semestral</SelectItem>
                        <SelectItem value="anual">Plano Anual</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <Button onClick={simulateWebhook} disabled={isSimulating}>
                  <Send className="h-4 w-4 mr-2" />
                  {isSimulating ? 'Simulando...' : 'Simular Webhook'}
                </Button>
                <p className="text-xs text-muted-foreground">
                  A simulação roda na função de servidor do webhook e só funciona
                  depois que ela for publicada. Nenhum token é enviado pelo navegador.
                </p>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}
