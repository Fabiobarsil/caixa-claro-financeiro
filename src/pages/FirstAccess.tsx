// CaixaCertus — Primeiro Acesso adaptado à camada de dados nova.
//
// Mudança de significado: esta tela NÃO cria mais login de administrador
// (signUp + trigger handle_new_user + profiles/user_roles do banco
// antigo). No banco novo, login é só auth.users e a conta financeira é
// uma linha em accounts resolvida por owner_id. Então o primeiro acesso
// vira: usuário JÁ logado e sem conta (precisaCriarConta do
// useContaFinanceira) informa nome do negócio, nicho, saldo inicial
// conferido e meta mensal opcional → criarConta() → /dashboard.
// Quem já tem conta não recria: é redirecionado para /dashboard.
// Layout (logo, Card, campos com erro, termos) preservado do original,
// textos em linguagem simples para a Raquel.
//
// TODO(auth): cadastro/login (e-mail e senha), aceite de termos,
// trial/assinatura (Kiwify) e papéis admin/operador ainda são do banco
// antigo e não têm cobertura nesta camada — desenhar antes de vender
// (ver MAPA-ADAPTACAO, "Auth/assinatura"). Até lá, esta tela pressupõe
// usuário autenticado pelo fluxo atual.
// TODO(rotas): no App.tsx atual, /primeiro-acesso é bloqueada quando
// useAdminExists encontra admin e a raiz manda quem não tem admin para
// cá. Com o banco novo o gate precisa virar: logado + precisaCriarConta
// → /primeiro-acesso; logado + conta → /dashboard; deslogado → login.
// Sem essa troca, usuário logado sem conta não chega nesta tela.
import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import {
  useContaFinanceira,
  CONTA_FINANCEIRA_KEY,
} from '@/lib/financeiro/useContaFinanceira';
import { criarConta } from '@/lib/financeiro/mutacoes';
import { toCents } from '@/lib/financeiro/financeiro';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import SmartValueInput from '@/components/ui/smart-value-input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { Loader2, UserPlus, ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';

type Nicho = 'revendedora' | 'prestador' | 'outro';

const nichos: { value: Nicho; label: string }[] = [
  { value: 'revendedora', label: 'Revendedora' },
  { value: 'prestador', label: 'Prestador de serviço' },
  { value: 'outro', label: 'Outro' },
];

interface FormErrors {
  businessName?: string;
  openingBalance?: string;
  monthlyGoal?: string;
}

export default function FirstAccess() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, isAuthenticated, isAuthReady } = useAuth();
  const {
    raw,
    precisaCriarConta,
    isLoading: isLoadingConta,
    error: contaError,
    refetch,
  } = useContaFinanceira();

  const [businessName, setBusinessName] = useState('');
  const [niche, setNiche] = useState<Nicho>('revendedora');
  const [openingBalance, setOpeningBalance] = useState('');
  const [monthlyGoal, setMonthlyGoal] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});

  const jaTemConta = isAuthenticated && !isLoadingConta && !precisaCriarConta && !!raw.conta;

  // Já tem conta: não recria, vai direto para a rota pós-login existente.
  useEffect(() => {
    if (jaTemConta) {
      navigate('/dashboard', { replace: true });
    }
  }, [jaTemConta, navigate]);

  const validateForm = (): { openingBalanceCents: number; monthlyGoalCents: number | null } | null => {
    const newErrors: FormErrors = {};

    if (!businessName.trim()) {
      newErrors.businessName = 'Escreva o nome do seu negócio';
    } else if (businessName.trim().length < 2) {
      newErrors.businessName = 'O nome precisa ter pelo menos 2 letras';
    }

    // Saldo inicial é conferido, não chute: vazio não vale, zero vale
    // (quem está começando do zero escreve 0 de propósito).
    let openingBalanceCents = 0;
    if (!openingBalance.trim()) {
      newErrors.openingBalance = 'Confira quanto você tem hoje e escreva aqui. Se não tiver nada, escreva 0.';
    } else {
      try {
        openingBalanceCents = toCents(openingBalance);
        if (openingBalanceCents < 0) {
          newErrors.openingBalance = 'O saldo não pode ser negativo';
        }
      } catch {
        newErrors.openingBalance = 'Valor inválido. Ex.: 250,00';
      }
    }

    let monthlyGoalCents: number | null = null;
    if (monthlyGoal.trim()) {
      try {
        monthlyGoalCents = toCents(monthlyGoal);
        if (monthlyGoalCents <= 0) {
          newErrors.monthlyGoal = 'A meta precisa ser maior que zero, ou deixe em branco';
          monthlyGoalCents = null;
        }
      } catch {
        newErrors.monthlyGoal = 'Valor inválido. Ex.: 3.000,00';
      }
    }

    setErrors(newErrors);
    if (Object.keys(newErrors).length > 0) return null;
    return { openingBalanceCents, monthlyGoalCents };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!user) {
      toast.error('Faça login novamente para continuar');
      return;
    }
    // Proteção extra contra recriar: se a conta já existe, só navega.
    if (!precisaCriarConta) {
      navigate('/dashboard', { replace: true });
      return;
    }

    const valores = validateForm();
    if (!valores) return;

    setIsSubmitting(true);
    try {
      // TODO(schema): accounts não tem unique(owner_id) — dois envios
      // simultâneos (duas abas) criam duas contas e o hook lê a mais
      // antiga. Criar o índice único no banco novo; aqui o botão
      // desabilitado + isSubmitting cobrem o clique duplo comum.
      // prolaborePercent fica no padrão da mutação (40%); TODO: campo
      // de configuração depois, não no primeiro acesso.
      await criarConta({
        ownerId: user.id,
        businessName: businessName.trim(),
        niche,
        openingBalanceCents: valores.openingBalanceCents,
        monthlyGoalCents: valores.monthlyGoalCents,
      });
      await queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });
      toast.success('Conta pronta! Bem-vinda ao CaixaCertus.');
      navigate('/dashboard', { replace: true });
    } catch (err: any) {
      console.error('Erro ao criar conta:', err);
      toast.error('Não consegui criar sua conta. Confira sua internet e tente de novo.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Loading: esperando auth e a consulta da conta.
  if (!isAuthReady || (isAuthenticated && isLoadingConta)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // Já tem conta: o useEffect acima redireciona; não mostra o formulário.
  if (jaTemConta) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-background to-muted/30 p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="flex justify-center mb-6">
          <img
            src="/logo-caixacertus.svg"
            alt="CaixaCertus"
            className="h-12 dark:hidden"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
          <img
            src="/logo-caixacertus-dark.svg"
            alt="CaixaCertus"
            className="h-12 hidden dark:block"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
        </div>

        <Card className="border-0 shadow-lg">
          <CardHeader className="space-y-1 pb-4">
            <CardTitle className="text-2xl font-bold text-center">
              Primeiro Acesso
            </CardTitle>
            <CardDescription className="text-center">
              Vamos deixar sua conta pronta em menos de um minuto
            </CardDescription>
          </CardHeader>

          <CardContent>
            {!isAuthenticated ? (
              // Sem login não há owner_id para criar a conta. O cadastro
              // de e-mail/senha é o TODO(auth) do topo deste arquivo.
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground text-center">
                  Para começar, entre com seu e-mail e senha. Depois a gente
                  monta sua conta rapidinho.
                </p>
                <Link to="/">
                  <Button className="w-full">
                    <ArrowLeft className="mr-2 h-4 w-4" />
                    Ir para o Login
                  </Button>
                </Link>
              </div>
            ) : contaError ? (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground text-center">
                  Não consegui conferir sua conta agora. Confira sua
                  internet e tente de novo — nada foi criado ainda.
                </p>
                <Button className="w-full" variant="outline" onClick={() => refetch()}>
                  Tentar novamente
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="businessName">Nome do seu negócio</Label>
                  <Input
                    id="businessName"
                    type="text"
                    placeholder="Ex.: Revenda da Maria"
                    value={businessName}
                    onChange={(e) => {
                      setBusinessName(e.target.value);
                      if (errors.businessName) setErrors(prev => ({ ...prev, businessName: undefined }));
                    }}
                    error={!!errors.businessName}
                    disabled={isSubmitting}
                    autoComplete="organization"
                  />
                  {errors.businessName && (
                    <p className="text-sm text-destructive">{errors.businessName}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label>O que você faz?</Label>
                  <div className="flex bg-secondary rounded-lg p-1">
                    {nichos.map((n) => (
                      <button
                        key={n.value}
                        type="button"
                        onClick={() => setNiche(n.value)}
                        disabled={isSubmitting}
                        className={cn(
                          'flex-1 px-2 py-2 rounded-md text-sm font-medium transition-all',
                          niche === n.value
                            ? 'bg-primary text-primary-foreground shadow-sm'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {n.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="openingBalance">Quanto você tem hoje? (R$)</Label>
                  <SmartValueInput
                    value={openingBalance}
                    onChange={(val) => {
                      setOpeningBalance(val);
                      if (errors.openingBalance) setErrors(prev => ({ ...prev, openingBalance: undefined }));
                    }}
                    placeholder="0,00"
                    disabled={isSubmitting}
                  />
                  <p className="text-xs text-muted-foreground">
                    Some o dinheiro que você tem em mãos com o saldo do
                    banco e do Pix, conferindo de verdade. É desse valor
                    que o CaixaCertus começa a contar — se estiver errado,
                    seu caixa nunca bate. Se não tiver nada, escreva 0.
                  </p>
                  {errors.openingBalance && (
                    <p className="text-sm text-destructive">{errors.openingBalance}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="monthlyGoal">Meta de vendas por mês (R$, opcional)</Label>
                  <SmartValueInput
                    value={monthlyGoal}
                    onChange={(val) => {
                      setMonthlyGoal(val);
                      if (errors.monthlyGoal) setErrors(prev => ({ ...prev, monthlyGoal: undefined }));
                    }}
                    placeholder="Ex.: 3.000,00"
                    disabled={isSubmitting}
                  />
                  <p className="text-xs text-muted-foreground">
                    Quanto você quer vender por mês. Pode deixar em branco
                    e decidir depois.
                  </p>
                  {errors.monthlyGoal && (
                    <p className="text-sm text-destructive">{errors.monthlyGoal}</p>
                  )}
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Criando sua conta...
                    </>
                  ) : (
                    <>
                      <UserPlus className="mr-2 h-4 w-4" />
                      Começar a usar
                    </>
                  )}
                </Button>
              </form>
            )}

            <p className="text-xs text-muted-foreground text-center mt-4">
              Ao criar sua conta, você concorda com nossos{' '}
              <Link to="/termos" className="text-primary hover:underline">
                Termos de Uso
              </Link>{' '}
              e{' '}
              <Link to="/privacidade" className="text-primary hover:underline">
                Política de Privacidade
              </Link>
              .
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
