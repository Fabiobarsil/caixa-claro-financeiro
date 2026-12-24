// CaixaCertus — autenticação no banco novo (branch reconstrucao-nucleo).
//
// O banco novo (caixacertus-novo) NÃO tem `profiles` nem `user_roles`:
// login/cadastro são só o Supabase Auth do projeto novo, e a conta do
// negócio é resolvida por `accounts.owner_id` (useContaFinanceira).
// No MVP cada usuário é dono da própria conta: role 'admin' e
// isAdmin=true para quem está logado (libera excluir/cancelar nas
// telas adaptadas e a rota de Configurações). O super admin do
// sistema (Owner) é quem tem linha em public.system_admins
// (user_id = usuário logado) — é isso que libera o menu
// "Assinaturas" e as rotas requireSystemAdmin. Papéis de equipe
// seguem com desenho próprio.
//
// Interface preservada (user/isAuthenticated/isAdmin/isSystemAdmin/
// isLoading/isAuthReady/accountId/login/logout/resetPassword/
// updatePassword/refreshUser) + `register` novo para cadastro.

import { createContext, useContext, useState, useCallback, useEffect, ReactNode, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { User as SupabaseUser } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';

// Supabase is always configured when using the official client from integrations
export const isSupabaseConfigured = true;
export const supabaseConnectionError: string | null = null;

// `accounts` ainda não está em integrations/supabase/types.ts (banco
// antigo). Regerar os tipos do projeto novo e remover este cast.
const db = supabase as any;

type AppRole = 'admin' | 'operador';

// Papel na equipe da conta (account_members, SCHEMA-EQUIPE.sql):
// dono = tudo; admin = tudo + gerencia equipe; operador = insere e
// edita, sem excluir; visualizador = só lê. null = ainda sem conta.
export type MemberRole = 'dono' | 'admin' | 'operador' | 'visualizador';

interface User {
  id: string;
  email: string;
  name: string;
  role: AppRole;
  accountId: string | null;
  memberRole: MemberRole | null;
  isSystemAdmin: boolean;
  avatarUrl: string | null;
  phone: string | null;
}

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  memberRole: MemberRole | null;
  canWrite: boolean;
  canManageTeam: boolean;
  isSystemAdmin: boolean;
  isLoading: boolean;
  isAuthReady: boolean;
  accountId: string | null;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  register: (name: string, email: string, password: string) => Promise<{ success: boolean; error?: string; needsEmailConfirmation?: boolean }>;
  logout: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ success: boolean; error?: string }>;
  updatePassword: (newPassword: string) => Promise<{ success: boolean; error?: string }>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const initializingRef = useRef(false);
  const isAuthReadyRef = useRef(false);
  const queryClient = useQueryClient();

  const fetchUserData = useCallback(async (supabaseUser: SupabaseUser): Promise<User> => {
    // Sem profiles: nome vem dos metadados do cadastro (ou do e-mail) e
    // a conta, se já existir, de accounts.owner_id. Falha nessa busca
    // NÃO desloga ninguém: accountId fica null e o gate de rota manda
    // para o primeiro acesso (useContaFinanceira confirma de verdade).
    let accountId: string | null = null;
    let businessName: string | null = null;
    let memberRole: MemberRole | null = null;
    let isSystemAdmin = false;
    try {
      const [contaRes, membroRes, adminRes] = await Promise.all([
        db
          .from('accounts')
          .select('id, business_name')
          .eq('owner_id', supabaseUser.id)
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle(),
        // Vínculo de equipe ativo: colaborador trabalha na conta do
        // dono, não cria conta própria. Dono também tem linha aqui
        // (trigger), então este é o caminho principal de resolução.
        db
          .from('account_members')
          .select('account_id, role')
          .eq('user_id', supabaseUser.id)
          .eq('status', 'ativo')
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle(),
        // Super admin: linha em public.system_admins para este
        // usuário (RLS deixa o próprio usuário ler a sua linha).
        // Erro/tabela ausente = sem papel, nunca fingir acesso.
        db
          .from('system_admins')
          .select('user_id')
          .eq('user_id', supabaseUser.id)
          .maybeSingle(),
      ]);
      accountId = membroRes.data?.account_id ?? contaRes.data?.id ?? null;
      businessName = contaRes.data?.business_name ?? null;
      memberRole = (membroRes.data?.role as MemberRole | undefined)
        ?? (contaRes.data ? 'dono' : null);
      isSystemAdmin = !adminRes.error && !!adminRes.data;
    } catch (error) {
      console.error('Error fetching account:', error);
    }

    const metadataName =
      (supabaseUser.user_metadata?.name as string | undefined) ||
      (supabaseUser.user_metadata?.full_name as string | undefined);

    return {
      id: supabaseUser.id,
      email: supabaseUser.email || '',
      name: metadataName || businessName || 'Usuário',
      // Compat: telas antigas leem role/isAdmin. Dono e admin são
      // 'admin'; operador/visualizador não (sem excluir/configurar).
      role: memberRole === 'operador' || memberRole === 'visualizador' ? 'operador' : 'admin',
      accountId,
      memberRole,
      isSystemAdmin,
      avatarUrl: (supabaseUser.user_metadata?.avatar_url as string | undefined) || null,
      phone: supabaseUser.phone || null,
    };
  }, []);

  useEffect(() => {
    // Prevent double initialization in React StrictMode (effect runs mount->cleanup->mount)
    // NOTE: we reset this ref in cleanup to allow the second mount to initialize.
    if (initializingRef.current) return;
    initializingRef.current = true;

    let mounted = true;

    const withTimeout = async <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
      let timeoutId: number | undefined;
      const timeoutPromise = new Promise<T>((_, reject) => {
        timeoutId = window.setTimeout(() => {
          reject(new Error(`${label} timeout after ${ms}ms`));
        }, ms);
      });

      try {
        return await Promise.race([promise, timeoutPromise]);
      } finally {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      }
    };

    const finalizeAuthState = (source: string) => {
      if (!mounted) return;
      setIsLoading(false);
      isAuthReadyRef.current = true;
      setIsAuthReady(true);
      console.debug('[Auth]', 'Auth ready true', { source });
    };

    const safeFetchAndSetUser = async (supabaseUser: SupabaseUser, source: string) => {
      console.debug('[Auth]', 'fetchUserData start', { source, userId: supabaseUser.id });
      try {
        const userData = await withTimeout(fetchUserData(supabaseUser), 10000, 'fetchUserData');
        console.debug('[Auth]', 'fetchUserData ok', { source, hasUserData: Boolean(userData) });
        if (!mounted) return;
        console.debug('[Auth]', 'accountId resolved:', userData.accountId);
        setUser(userData);
      } catch (error) {
        console.debug('[Auth]', 'fetchUserData error', { source, error });
        if (!mounted) return;
        // Sessão válida nunca vira "deslogado" por falha de leitura da
        // conta: entra com accountId null e o gate resolve o destino.
        setUser({
          id: supabaseUser.id,
          email: supabaseUser.email || '',
          name: 'Usuário',
          role: 'admin',
          accountId: null,
          memberRole: null,
          isSystemAdmin: false,
          avatarUrl: null,
          phone: null,
        });
      }
    };

    // Set up auth state listener — this is the SINGLE source of truth.
    // We do NOT call getSession() separately to avoid race conditions.
    // The INITIAL_SESSION event fires immediately and covers the initial load.
    //
    // DEADLOCK (corrigido 24/12/2026): NUNCA aguardar query Supabase
    // dentro do callback do onAuthStateChange — o client segura o lock
    // de auth durante o evento (inclusive INITIAL_SESSION com
    // detectSessionInUrl do link de convite/recuperação) e a query da
    // conta fica esperando o lock para sempre: "Carregando..." eterno
    // no dashboard. Todo evento é adiado com setTimeout(0), para fora
    // do callback, antes de qualquer leitura.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        console.debug('[Auth]', `Auth state change: ${event}`, { hasSession: !!session });
        if (!mounted) return;
        setTimeout(async () => {
          if (!mounted) return;
          try {
            if (event === 'INITIAL_SESSION') {
              if (session?.user) {
                await safeFetchAndSetUser(session.user, 'INITIAL_SESSION');
              } else {
                setUser(null);
              }
              finalizeAuthState('INITIAL_SESSION');
            } else if (
              event === 'SIGNED_IN' ||
              event === 'TOKEN_REFRESHED' ||
              event === 'USER_UPDATED' ||
              // Link de recuperação/convite: sessão válida, usuário
              // precisa existir no contexto (tela de criar senha e
              // destino pós-troca dependem disso).
              event === 'PASSWORD_RECOVERY'
            ) {
              if (session?.user) {
                await safeFetchAndSetUser(session.user, `event:${event}`);
                finalizeAuthState(`event:${event}`);
              }
            } else if (event === 'SIGNED_OUT') {
              setUser(null);
              queryClient.clear();
              finalizeAuthState('SIGNED_OUT');
            }
          } catch (error) {
            console.debug('[Auth]', 'Auth state change handler error', { event, error });
            if (mounted) {
              setUser(null);
              finalizeAuthState(`error:${event}`);
            }
          }
        }, 0);
      }
    );

    // Safety net: if INITIAL_SESSION never fires within 5s, unblock the app
    const safetyTimeout = window.setTimeout(() => {
      if (mounted && !isAuthReadyRef.current) {
        console.debug('[Auth]', 'Safety timeout — forcing auth ready');
        finalizeAuthState('safety-timeout');
      }
    }, 5000);

    return () => {
      mounted = false;
      subscription.unsubscribe();
      window.clearTimeout(safetyTimeout);
      initializingRef.current = false;
    };
  }, [fetchUserData]);

  const login = useCallback(async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: 'Erro ao fazer login' };
    }
  }, []);

  // Cadastro novo: só Supabase Auth. A conta do negócio nasce depois,
  // no primeiro acesso (criarConta), com saldo inicial conferido.
  // TODO(cadastro): a tela de Login atual não tem formulário de
  // cadastro; ligar este register nela (ou em rota /cadastro) e
  // decidir confirmação de e-mail no painel do projeto novo.
  const register = useCallback(async (
    name: string,
    email: string,
    password: string
  ): Promise<{ success: boolean; error?: string; needsEmailConfirmation?: boolean }> => {
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { name },
          emailRedirectTo: `${window.location.origin}/`,
        },
      });

      if (error) {
        return { success: false, error: error.message };
      }

      // Sem sessão = projeto exige confirmar o e-mail antes de entrar.
      return { success: true, needsEmailConfirmation: !data.session };
    } catch (error) {
      return { success: false, error: 'Erro ao criar cadastro' };
    }
  }, []);

  const logout = useCallback(async () => {
    queryClient.clear();
    await supabase.auth.signOut();
    setUser(null);
  }, [queryClient]);

  const resetPassword = useCallback(async (email: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: 'Erro ao enviar email de recuperação' };
    }
  }, []);

  const updatePassword = useCallback(async (newPassword: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: 'Erro ao atualizar senha' };
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      const userData = await fetchUserData(session.user);
      setUser(userData);
    }
  }, [fetchUserData]);

  const value: AuthContextType = {
    user,
    isAuthenticated: !!user,
    isAdmin: user?.memberRole === 'dono' || user?.memberRole === 'admin' || (!user?.memberRole && user?.role === 'admin'),
    memberRole: user?.memberRole ?? null,
    canWrite: user?.memberRole !== 'visualizador',
    canManageTeam: user?.memberRole === 'dono' || user?.memberRole === 'admin',
    isSystemAdmin: user?.isSystemAdmin || false,
    isLoading,
    isAuthReady,
    accountId: user?.accountId || null,
    login,
    register,
    logout,
    resetPassword,
    updatePassword,
    refreshUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
