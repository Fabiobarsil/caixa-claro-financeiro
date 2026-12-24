// CaixaCertus — Equipe do assinante (banco novo, account_members).
// Destino na branch: src/pages/Team.tsx (substitui a tela antiga de
// profiles/user_roles). Layout no padrão de Configurações.
//
// Papéis (trava de verdade é o RLS do SCHEMA-EQUIPE.sql):
// - Dono: tudo, inclusive assinatura e excluir.
// - Admin: tudo do dia a dia + gerencia a equipe; não é o dono da
//   assinatura.
// - Operador: insere e edita lançamentos/clientes; NÃO exclui
//   (cancela/estorna, histórico preservado).
// - Visualizador: só lê; não insere, não edita, não exclui.
//
// Convite: cria a linha 'convidado' pelo e-mail. A pessoa cria a
// conta/login com O MESMO e-mail e aceita em /convite (função
// accept_account_invite confere o e-mail do login). Envio de e-mail
// automático depende de função de servidor (service role nunca no
// client) — por enquanto o dono avisa a pessoa e manda o link.

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import AppLayout from '@/components/AppLayout';
import { useAuth, type MemberRole } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { CONTA_FINANCEIRA_KEY, useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { iniciaisDoNome } from '@/lib/perfil/avatar';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  ArrowLeft, Crown, Eye, Loader2, PencilLine, ShieldCheck,
  Trash2, UserCheck, UserPlus, UserX, Users,
} from 'lucide-react';

const db = supabase as any;

interface MemberRow {
  id: string;
  account_id: string;
  user_id: string | null;
  invited_email: string;
  display_name: string | null;
  role: MemberRole;
  status: 'convidado' | 'ativo' | 'inativo' | 'removido';
  invited_at: string;
  accepted_at: string | null;
}

export const ROLE_INFO: Record<MemberRole, { label: string; descricao: string; icon: typeof Crown }> = {
  dono: {
    label: 'Dono',
    descricao: 'Faz tudo: insere, edita, exclui, gerencia a equipe e a assinatura.',
    icon: Crown,
  },
  admin: {
    label: 'Admin',
    descricao: 'Faz tudo no dia a dia e gerencia a equipe. Não mexe na assinatura do dono.',
    icon: ShieldCheck,
  },
  operador: {
    label: 'Operador',
    descricao: 'Insere e edita lançamentos e clientes. Não exclui nada.',
    icon: PencilLine,
  },
  visualizador: {
    label: 'Visualizador',
    descricao: 'Só lê. Não insere, não edita e não exclui.',
    icon: Eye,
  },
};

const STATUS_BADGE: Record<MemberRow['status'], { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }> = {
  ativo: { label: 'Ativo', variant: 'default' },
  convidado: { label: 'Convite pendente', variant: 'secondary' },
  inativo: { label: 'Inativo', variant: 'outline' },
  removido: { label: 'Removido', variant: 'destructive' },
};

export default function Team() {
  const navigate = useNavigate();
  const { user, canManageTeam } = useAuth();
  const { raw, papel } = useContaFinanceira();
  const conta = raw.conta;
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<MemberRole, 'dono'>>('operador');
  const [busy, setBusy] = useState<string | null>(null);

  const membersQuery = useQuery({
    queryKey: ['equipe', conta?.id],
    enabled: !!conta?.id,
    queryFn: async (): Promise<MemberRow[]> => {
      // RLS: dono/admin veem a equipe inteira; operador/visualizador
      // veem só a própria linha (a tela avisa).
      const { data, error } = await db
        .from('account_members')
        .select('id, account_id, user_id, invited_email, display_name, role, status, invited_at, accepted_at')
        .eq('account_id', conta!.id)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });
  const members = membersQuery.data ?? [];

  const refresh = async () => {
    await membersQuery.refetch();
    await queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });
  };

  const invite = async () => {
    const email = inviteEmail.trim().toLowerCase();
    if (!conta || !email || !email.includes('@')) {
      toast({ title: 'Informe um e-mail válido', variant: 'destructive' });
      return;
    }
    if (members.some((m) => m.invited_email.toLowerCase() === email && m.status !== 'removido')) {
      toast({ title: 'Essa pessoa já está na equipe ou com convite pendente', variant: 'destructive' });
      return;
    }
    setBusy('convite');
    try {
      const { error } = await db.from('account_members').insert({
        account_id: conta.id,
        invited_email: email,
        display_name: inviteName.trim() || null,
        role: inviteRole,
        status: 'convidado',
        invited_by: user?.id ?? null,
      });
      if (error) throw error;
      setInviteEmail('');
      setInviteName('');
      await refresh();
      toast({
        title: 'Convite criado',
        description: `Avise ${email}: entrar com esse e-mail e aceitar em ${window.location.origin}/convite`,
      });
    } catch (err) {
      toast({
        title: 'Erro ao convidar',
        description: err instanceof Error ? err.message : 'Erro desconhecido',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const updateMember = async (member: MemberRow, fields: Partial<MemberRow>, okTitle: string) => {
    setBusy(member.id);
    try {
      const { error } = await db.from('account_members').update(fields).eq('id', member.id);
      if (error) throw error;
      await refresh();
      toast({ title: okTitle });
    } catch (err) {
      toast({
        title: 'Erro ao atualizar',
        description: err instanceof Error ? err.message : 'Erro desconhecido',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const sectionCard = 'bg-card rounded-xl border border-border mb-6';
  const sectionHeader = 'flex items-center gap-3 p-4 border-b border-border';
  const iconBox = 'w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center text-primary';

  return (
    <AppLayout showFab={false}>
      <div className="px-4 pt-4">
        <button
          onClick={() => navigate('/configuracoes')}
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-3"
        >
          <ArrowLeft size={16} /> Configurações
        </button>
        <div className="mb-6">
          <h1 className="text-xl font-bold text-foreground">Equipe</h1>
          <p className="text-sm text-muted-foreground">
            Quem trabalha nesta conta e o que cada pessoa pode fazer.
            {papel && <> Seu papel: <strong>{ROLE_INFO[papel].label}</strong>.</>}
          </p>
        </div>

        {/* O que cada papel pode fazer */}
        <div className={sectionCard}>
          <div className={sectionHeader}>
            <div className={iconBox}><ShieldCheck size={20} /></div>
            <div>
              <p className="font-medium text-foreground">Níveis de acesso</p>
              <p className="text-sm text-muted-foreground">O dono não precisa deixar tudo aberto</p>
            </div>
          </div>
          <div className="p-4 grid gap-3 sm:grid-cols-2">
            {(Object.keys(ROLE_INFO) as MemberRole[]).map((role) => {
              const Icon = ROLE_INFO[role].icon;
              return (
                <div key={role} className="rounded-lg border border-border p-3">
                  <p className="flex items-center gap-2 font-medium text-foreground">
                    <Icon size={16} className="text-primary" /> {ROLE_INFO[role].label}
                  </p>
                  <p className="text-sm text-muted-foreground mt-1">{ROLE_INFO[role].descricao}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Convidar (dono/admin) */}
        {canManageTeam && (
          <div className={sectionCard}>
            <div className={sectionHeader}>
              <div className={iconBox}><UserPlus size={20} /></div>
              <div>
                <p className="font-medium text-foreground">Convidar colaborador</p>
                <p className="text-sm text-muted-foreground">
                  A pessoa entra com o mesmo e-mail e aceita o convite
                </p>
              </div>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  placeholder="Nome (opcional)"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                />
                <Input
                  type="email"
                  placeholder="E-mail do colaborador"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                />
              </div>
              <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as Exclude<MemberRole, 'dono'>)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin — tudo + gerencia equipe</SelectItem>
                  <SelectItem value="operador">Operador — insere/edita, sem excluir</SelectItem>
                  <SelectItem value="visualizador">Visualizador — só lê</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{ROLE_INFO[inviteRole].descricao}</p>
              <div className="flex justify-end">
                <Button onClick={invite} disabled={busy === 'convite'}>
                  {busy === 'convite' ? <Loader2 size={16} className="animate-spin mr-2" /> : <UserPlus size={16} className="mr-2" />}
                  Criar convite
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Membros */}
        <div className={sectionCard}>
          <div className={sectionHeader}>
            <div className={iconBox}><Users size={20} /></div>
            <div>
              <p className="font-medium text-foreground">Pessoas nesta conta</p>
              <p className="text-sm text-muted-foreground">
                {canManageTeam
                  ? 'Troque o papel, inative ou remova quando precisar'
                  : 'Você vê o seu acesso; quem gerencia a equipe é o dono/admin'}
              </p>
            </div>
          </div>
          <div className="divide-y divide-border">
            {membersQuery.isLoading && (
              <div className="p-6 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
            )}
            {membersQuery.isError && (
              <p className="p-4 text-sm text-destructive">Não foi possível ler a equipe. Tente atualizar a página.</p>
            )}
            {!membersQuery.isLoading && members.length === 0 && (
              <p className="p-4 text-sm text-muted-foreground">Nenhum membro encontrado.</p>
            )}
            {members.map((member) => {
              const isOwner = member.role === 'dono';
              const isSelf = member.user_id === user?.id;
              const editable = canManageTeam && !isOwner;
              return (
                <div key={member.id} className="p-4 flex flex-wrap items-center gap-3">
                  <Avatar className="w-10 h-10">
                    <AvatarFallback className="bg-primary/20 text-primary font-medium text-sm">
                      {iniciaisDoNome(member.display_name, member.invited_email)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-[180px]">
                    <p className="font-medium text-foreground">
                      {member.display_name || member.invited_email}
                      {isSelf && <span className="text-muted-foreground text-sm"> (você)</span>}
                    </p>
                    <p className="text-sm text-muted-foreground">{member.invited_email}</p>
                  </div>
                  <Badge variant={STATUS_BADGE[member.status].variant}>
                    {STATUS_BADGE[member.status].label}
                  </Badge>
                  {editable ? (
                    <Select
                      value={member.role}
                      onValueChange={(v) => updateMember(member, { role: v as MemberRole }, 'Papel atualizado')}
                    >
                      <SelectTrigger className="w-[170px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="admin">Admin</SelectItem>
                        <SelectItem value="operador">Operador</SelectItem>
                        <SelectItem value="visualizador">Visualizador</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : (
                    <Badge variant="outline">{ROLE_INFO[member.role].label}</Badge>
                  )}
                  {editable && member.status === 'ativo' && (
                    <Button
                      variant="outline" size="sm" disabled={busy === member.id}
                      onClick={() => updateMember(member, { status: 'inativo' }, 'Colaborador inativado')}
                    >
                      <UserX size={14} className="mr-1" /> Inativar
                    </Button>
                  )}
                  {editable && member.status === 'inativo' && (
                    <Button
                      variant="outline" size="sm" disabled={busy === member.id}
                      onClick={() => updateMember(member, { status: 'ativo' }, 'Colaborador reativado')}
                    >
                      <UserCheck size={14} className="mr-1" /> Reativar
                    </Button>
                  )}
                  {editable && member.status !== 'removido' && (
                    <Button
                      variant="outline" size="sm" disabled={busy === member.id}
                      className="text-destructive hover:text-destructive"
                      onClick={() => updateMember(member, { status: 'removido' }, 'Colaborador removido')}
                    >
                      <Trash2 size={14} className="mr-1" /> Remover
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
