// CaixaCertus — ClientForm.tsx adaptado à camada de dados nova
// (banco caixacertus-novo + motor único). Destino na branch
// `reconstrucao-nucleo`: src/pages/ClientForm.tsx (substitui o atual).
// Mudanças vs. original: useClients/supabase direto ->
// useContaFinanceira (leitura) + criarCliente/atualizarCliente
// (escrita); telefone grava em `whatsapp`; campo e-mail removido
// (banco novo não tem a coluna); aniversário (birthday) no form;
// excluir vira inativar (status='inativo', histórico preservado).
// Layout, textos e navegação preservados.
import { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import AppLayout from '@/components/AppLayout';
import {
  useContaFinanceira,
  CONTA_FINANCEIRA_KEY,
} from '@/lib/financeiro/useContaFinanceira';
import { criarCliente, atualizarCliente } from '@/lib/financeiro/mutacoes';
import { useAuth } from '@/contexts/AuthContext';
import { capitalizeWords, formatPhone } from '@/lib/inputFormatters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { ArrowLeft, Trash2, Plus } from 'lucide-react';
import { toast } from 'sonner';
// TODO: ClientTransactionsList ainda lê do banco antigo (useLancamentos,
// supabase direto, formatCurrency). Adaptar para lancamentosConsolidados
// de useContaFinanceira + quitar/estornar de mutacoes.ts antes de ligar
// esta tela na branch — senão a seção "Lançamentos" mostra dado velho.
import ClientTransactionsList from '@/components/client/ClientTransactionsList';

export default function ClientForm() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const editId = searchParams.get('id');

  // Leitura pela fonte única; escrita pelas mutações. Depois de gravar,
  // invalidar a query da conta para todas as telas relerem do motor.
  const { clientesComStats, raw, isLoading: isLoadingConta } = useContaFinanceira();
  // TODO: isAdmin vem do AuthContext atual (profiles/assinatura). O banco
  // novo só tem accounts — rever quem pode inativar cliente no desenho de
  // auth/equipe (fora do MVP, ver MAPA-ADAPTACAO.md).
  const { isAdmin } = useAuth();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [birthday, setBirthday] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Load editing client data (da fonte única, sem query solta no supabase)
  const populatedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!editId || isLoadingConta) return;
    if (populatedForRef.current === editId) return;
    const client = clientesComStats.find((c) => c.id === editId);
    if (!client) {
      toast.error('Erro ao carregar cliente');
      navigate('/clientes');
      return;
    }
    populatedForRef.current = editId;
    setName(client.name);
    // Banco novo guarda em `whatsapp`; o hook também expõe `phone` (compat).
    setPhone(client.whatsapp ? formatPhone(client.whatsapp) : '');
    setBirthday(client.birthday ?? '');
    setNotes(client.notes ?? '');
  }, [editId, isLoadingConta, clientesComStats, navigate]);

  const isLoading = !!editId && isLoadingConta;

  const handleBack = () => {
    navigate('/clientes');
  };

  const invalidateConta = () =>
    queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });

  const handleSubmit = async () => {
    if (!name.trim()) {
      toast.error('Informe o nome do cliente');
      return;
    }

    setIsSubmitting(true);
    try {
      if (editId) {
        await atualizarCliente(editId, {
          name: name.trim(),
          whatsapp: phone.trim() || null,
          birthday: birthday || null,
          notes: notes.trim() || null,
        });
        toast.success('Cliente atualizado!');
      } else {
        const accountId = raw.conta?.id;
        if (!accountId) {
          // TODO: primeiro acesso (criarConta) ainda não tem tela; sem
          // conta no banco novo não há onde gravar o cliente.
          toast.error('Configure sua conta antes de cadastrar clientes');
          return;
        }
        await criarCliente(accountId, {
          name: name.trim(),
          whatsapp: phone.trim() || undefined,
          birthday: birthday || undefined,
          notes: notes.trim() || undefined,
        });
        toast.success('Cliente cadastrado!');
      }
      await invalidateConta();
      navigate('/clientes');
    } catch (error: any) {
      console.error('Error saving client:', error);
      toast.error(error.message || 'Erro ao salvar cliente');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Excluir virou inativar: a camada nova não apaga cliente (histórico
  // financeiro não some). Cliente inativo continua nos totais/relatórios.
  // TODO: decidir se a lista de clientes esconde inativos ou mostra com
  // selo "inativo" — hoje clientesComStats traz todos.
  const handleDelete = async () => {
    if (!editId) return;

    setIsSubmitting(true);
    try {
      await atualizarCliente(editId, { status: 'inativo' });
      await invalidateConta();
      toast.success('Cliente inativado!');
      navigate('/clientes');
    } catch (error: any) {
      console.error('Error inactivating client:', error);
      toast.error(error.message || 'Erro ao inativar cliente');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isValid = name.trim();
  const isEditing = !!editId;

  if (isLoading) {
    return (
      <AppLayout>
        <div className="flex justify-center pb-8">
          <div className="w-full max-w-[720px] bg-card rounded-xl border border-border shadow-sm p-8">
            <div className="flex items-center justify-center py-8">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
          </div>
        </div>
      </AppLayout>
    );
  }

  const handleNewEntry = () => {
    navigate(`/lancamentos/novo?clientId=${editId}`);
  };

  return (
    <AppLayout>
      <div className="flex justify-center pb-8">
        <div className="w-full max-w-[720px] space-y-4">
          {/* Form Container */}
          <div className="bg-card rounded-xl border border-border shadow-sm">
            {/* Header */}
            <div className="p-5 border-b border-border">
              <button
                onClick={handleBack}
                className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
              >
                <ArrowLeft size={16} />
                Voltar
              </button>
              <h1 className="text-xl font-bold text-foreground">
                {isEditing ? 'Editar Cliente' : 'Novo Cliente'}
              </h1>
              <p className="text-sm text-muted-foreground mt-1">
                {isEditing
                  ? 'Atualize os dados do cliente.'
                  : 'Cadastre um cliente para organizar seus recebimentos.'}
              </p>
            </div>

            {/* Form Body */}
            <div className="p-5 space-y-5">
              {/* Name */}
              <div className="space-y-1.5">
                <Label htmlFor="name" className="text-sm">Nome *</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(capitalizeWords(e.target.value))}
                  placeholder="Nome do cliente"
                  className="h-11 max-w-md"
                />
              </div>

              {/* Phone (grava em clients.whatsapp no banco novo) */}
              <div className="space-y-1.5">
                <Label htmlFor="phone" className="text-sm">Telefone / WhatsApp</Label>
                <Input
                  id="phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(formatPhone(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="h-11 max-w-[240px]"
                />
              </div>

              {/* Aniversário (clients.birthday — campanha/aniversário).
                  E-mail saiu: o banco novo não tem coluna email. */}
              <div className="space-y-1.5">
                <Label htmlFor="birthday" className="text-sm">Aniversário</Label>
                <Input
                  id="birthday"
                  type="date"
                  value={birthday}
                  onChange={(e) => setBirthday(e.target.value)}
                  className="h-11 max-w-[240px]"
                />
              </div>

              {/* Notes */}
              {isEditing && (
                <div className="space-y-1.5">
                  <Label htmlFor="notes" className="text-sm">Observações</Label>
                  <Textarea
                    id="notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Anotações sobre o cliente..."
                    className="resize-none max-w-md min-h-[72px]"
                    rows={2}
                  />
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div className="p-5 border-t border-border flex items-center justify-between">
              {/* Delete button (left side, only for editing) */}
              <div>
                {isEditing && isAdmin && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive hover:bg-destructive/10"
                        disabled={isSubmitting}
                      >
                        <Trash2 className="mr-1.5 h-4 w-4" />
                        Excluir
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Inativar cliente?</AlertDialogTitle>
                        <AlertDialogDescription>
                          O cliente "{name}" será inativado. O histórico de lançamentos e
                          pagamentos é mantido.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={handleDelete} className="bg-destructive hover:bg-destructive/90">
                          Inativar
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </div>

              {/* Main actions (right side) */}
              <div className="flex items-center gap-3">
                <Button
                  variant="ghost"
                  onClick={handleBack}
                  disabled={isSubmitting}
                >
                  Cancelar
                </Button>
                <Button
                  onClick={handleSubmit}
                  disabled={!isValid || isSubmitting}
                  loading={isSubmitting}
                  loadingText="Salvando..."
                >
                  Salvar
                </Button>
              </div>
            </div>
          </div>

          {/* Transactions Section - Only show when editing */}
          {isEditing && editId && (
            <div className="bg-card rounded-xl border border-border shadow-sm p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-foreground">Lançamentos</h2>
                <Button size="sm" onClick={handleNewEntry}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Novo Lançamento
                </Button>
              </div>
              <ClientTransactionsList clientId={editId} />
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
