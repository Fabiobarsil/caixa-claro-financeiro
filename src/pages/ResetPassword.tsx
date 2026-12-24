import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Eye, EyeOff, Loader2, CheckCircle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

export default function ResetPassword() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [isValidSession, setIsValidSession] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [checkAttempt, setCheckAttempt] = useState(0);

  useEffect(() => {
    // Nunca spinner infinito: toda chamada tem teto de tempo e o
    // finally sempre desliga o "verificando", com erro claro na tela.
    let cancelled = false;
    const withTimeout = async <T,>(promise: Promise<T>, ms: number): Promise<T> => {
      let timeoutId: number | undefined;
      try {
        return await Promise.race([
          promise,
          new Promise<T>((_, reject) => {
            timeoutId = window.setTimeout(
              () => reject(new Error('timeout')),
              ms,
            );
          }),
        ]);
      } finally {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      }
    };

    const checkSession = async () => {
      setIsCheckingSession(true);
      setSessionError('');
      try {
        const hashParams = new URLSearchParams(window.location.hash.substring(1));
        const accessToken = hashParams.get('access_token');
        const refreshToken = hashParams.get('refresh_token');
        const type = hashParams.get('type');
        const hashError =
          hashParams.get('error_description') || hashParams.get('error');

        if (hashError) {
          if (!cancelled) {
            setIsValidSession(false);
            setSessionError(
              'Este link expirou ou já foi usado. Solicite um novo link.',
            );
          }
          return;
        }

        // Accept recovery (password reset), invite and signup types.
        if ((type === 'recovery' || type === 'invite' || type === 'signup') && accessToken) {
          const { error } = await withTimeout(
            supabase.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken || '',
            }),
            10000,
          );
          if (cancelled) return;
          if (error) {
            setIsValidSession(false);
            setSessionError(
              'Este link expirou ou já foi usado. Solicite um novo link.',
            );
          } else {
            setIsValidSession(true);
          }
          return;
        }

        // Sem hash: o client pode já ter consumido o link e criado a
        // sessão (detectSessionInUrl). Sessão existente = pode trocar.
        const { data: { session } } = await withTimeout(
          supabase.auth.getSession(),
          10000,
        );
        if (!cancelled) setIsValidSession(!!session);
      } catch (err) {
        console.error('Reset session check error:', err);
        if (!cancelled) {
          setIsValidSession(false);
          setSessionError(
            'Demorou demais para validar o link. Confira sua conexão e tente de novo.',
          );
        }
      } finally {
        if (!cancelled) setIsCheckingSession(false);
      }
    };

    checkSession();
    return () => { cancelled = true; };
  }, [checkAttempt]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    // Validations
    if (newPassword.length < 6) {
      setError('A senha deve ter no mínimo 6 caracteres');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('As senhas não coincidem');
      return;
    }

    setIsLoading(true);

    try {
      const { error } = await Promise.race([
        supabase.auth.updateUser({ password: newPassword }),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error('timeout')), 15000),
        ),
      ]);

      if (error) {
        console.error('Password update error:', error);
        setError('Erro ao atualizar senha. Tente novamente.');
        return;
      }

      toast({
        title: 'Senha atualizada!',
        description: 'Sua senha foi alterada com sucesso.',
      });

      // Sign out and redirect to login (sem travar se o signOut demorar)
      try {
        await Promise.race([
          supabase.auth.signOut(),
          new Promise((resolve) => window.setTimeout(resolve, 5000)),
        ]);
      } catch { /* senha já trocada; segue para o login */ }
      navigate('/', { replace: true });
    } catch (err) {
      console.error('Password reset error:', err);
      setError('Erro ao processar. Tente novamente.');
    } finally {
      setIsLoading(false);
    }
  };

  if (isCheckingSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-2">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <span className="text-sm text-muted-foreground">Validando seu link...</span>
        </div>
      </div>
    );
  }

  if (!isValidSession) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm text-center">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-destructive/10 mb-4">
            <span className="text-2xl">⚠️</span>
          </div>
          <h1 className="text-xl font-bold text-foreground mb-2">Link inválido ou expirado</h1>
          <p className="text-muted-foreground mb-6">
            {sessionError ||
              'O link de recuperação não é válido ou já expirou. Solicite um novo link.'}
          </p>
          <Button
            onClick={() => setCheckAttempt((n) => n + 1)}
            className="w-full mb-3"
          >
            Tentar de novo
          </Button>
          <Button
            onClick={() => navigate('/')}
            variant="outline"
            className="w-full"
          >
            Voltar para o login
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm animate-fade-in">
        {/* Logo */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-primary mb-4">
            <span className="text-2xl font-bold text-primary-foreground">CC</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground">Redefinir Senha</h1>
          <p className="text-muted-foreground mt-1">
            Digite sua nova senha abaixo
          </p>
        </div>

        {/* Reset Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="newPassword">Nova senha</Label>
            <div className="relative">
              <Input
                id="newPassword"
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                className="h-12 pr-10"
                minLength={6}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
              >
                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">Mínimo de 6 caracteres</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword">Confirmar nova senha</Label>
            <div className="relative">
              <Input
                id="confirmPassword"
                type={showConfirmPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="h-12 pr-10"
                minLength={6}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
              >
                {showConfirmPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
          </div>

          {error && (
            <p className="text-sm text-destructive text-center animate-fade-in">
              {error}
            </p>
          )}

          <Button
            type="submit"
            className="w-full h-12 text-base font-semibold"
            disabled={isLoading}
          >
            {isLoading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Atualizando...
              </>
            ) : (
              'Atualizar senha'
            )}
          </Button>

          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-full text-sm text-primary hover:underline"
          >
            Voltar para o login
          </button>
        </form>
      </div>
    </div>
  );
}
