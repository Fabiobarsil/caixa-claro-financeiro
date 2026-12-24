// CaixaCertus — aceite de convite de equipe.
// Destino na branch: src/pages/AceitarConvite.tsx, rota /convite.
// A pessoa loga (ou cria login) com o MESMO e-mail convidado; a
// função accept_account_invite confere o e-mail no banco e ativa o
// vínculo. Sem convite para este e-mail, a tela explica e oferece
// criar a própria conta pelo primeiro acesso.

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { CONTA_FINANCEIRA_KEY, useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { ROLE_INFO } from '@/pages/Team';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { Loader2, MailCheck, Users } from 'lucide-react';

const db = supabase as any;

export default function AceitarConvite() {
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();
  const { raw, isLoading } = useContaFinanceira();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const convites = raw.convitesPendentes;

  const aceitar = async (memberId: string) => {
    setBusy(memberId);
    try {
      const { error } = await db.rpc('accept_account_invite', { p_member_id: memberId });
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });
      await refreshUser();
      toast({ title: 'Convite aceito', description: 'Bem-vindo(a) à equipe.' });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      toast({
        title: 'Não foi possível aceitar',
        description: err instanceof Error ? err.message : 'Confira se entrou com o e-mail convidado.',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md bg-card rounded-xl border border-border p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
            <Users size={20} />
          </div>
          <div>
            <h1 className="text-lg font-bold text-foreground">Convite de equipe</h1>
            <p className="text-sm text-muted-foreground">{user?.email}</p>
          </div>
        </div>

        {isLoading ? (
          <div className="py-8 flex justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : convites.length === 0 ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Nenhum convite pendente para este e-mail. Se foi convidado(a),
              confira se entrou com o mesmo e-mail que o dono convidou.
            </p>
            <Button className="w-full" onClick={() => navigate('/primeiro-acesso')}>
              Criar minha própria conta
            </Button>
            <Button variant="outline" className="w-full" onClick={() => navigate('/dashboard')}>
              Ir para o sistema
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {convites.map((convite) => (
              <div key={convite.id} className="rounded-lg border border-border p-4 space-y-3">
                <p className="flex items-center gap-2 font-medium text-foreground">
                  <MailCheck size={16} className="text-primary" />
                  Você foi convidado(a) como {ROLE_INFO[convite.role].label}
                </p>
                <p className="text-sm text-muted-foreground">
                  {ROLE_INFO[convite.role].descricao}
                </p>
                <Button
                  className="w-full"
                  disabled={busy === convite.id}
                  onClick={() => aceitar(convite.id)}
                >
                  {busy === convite.id && <Loader2 size={16} className="animate-spin mr-2" />}
                  Aceitar e entrar na equipe
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
