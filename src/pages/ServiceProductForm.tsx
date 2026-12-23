// CaixaCertus — formulário de Serviço/Produto adaptado à camada nova
// (banco caixacertus-novo, ver integracao/camada-dados/MAPA-ADAPTACAO.md).
//
// Mudanças vs. tela original (layout/textos preservados):
// - Leitura: useContaFinanceira().raw.produtos (ProductRow); escrita:
//   criarProdutoServico / atualizarProdutoServico / desativarProdutoServico
//   de @/lib/financeiro/mutacoes, invalidando [CONTA_FINANCEIRA_KEY].
// - kind 'produto'|'servico' no lugar de type (perfume é produto). A rota
//   continua recebendo ?type=produto|servico (contrato com a lista e com
//   links existentes); só o campo gravado mudou de nome.
// - Preço/custo em centavos: form converte com toCents (aceita "49,90" e
//   "49.90"); edição carrega price_cents/cost_cents via centsToReais.
// - Sem estoque e sem observações: stock_quantity e notes não existem em
//   products_services; o campo Observações saiu da tela.
// - "Excluir" vira desativar (active=false), com texto coerente; item já
//   desativado mostra botão Reativar no lugar (atualizarProdutoServico
//   com active=true) — desativar é reversível, apagar não era.
// - isAdmin continua vindo do AuthContext (mesmo gate do botão).
//   TODO: banco novo sem papel admin/assinatura (fora do MVP); revisar o
//   gate quando auth/assinatura forem desenhados.
// - TODO: resale_percent existe no schema (revenda) mas a tela original
//   não tinha o campo; não adicionei para preservar o layout — decidir
//   com o Fabio se entra aqui (ex.: "% de revenda" só para produto).
// - TODO: precisaCriarConta (primeiro acesso sem accounts) — hoje o salvar
//   avisa por toast; o fluxo de criar conta é tela própria (criarConta).

import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import AppLayout from '@/components/AppLayout';
import { useAuth } from '@/contexts/AuthContext';
import {
  useContaFinanceira,
  CONTA_FINANCEIRA_KEY,
  type ProductRow,
} from '@/lib/financeiro/useContaFinanceira';
import {
  criarProdutoServico,
  atualizarProdutoServico,
  desativarProdutoServico,
} from '@/lib/financeiro/mutacoes';
import { toCents, centsToReais } from '@/lib/financeiro/financeiro';
import { capitalizeWords } from '@/lib/inputFormatters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import SmartValueInput from '@/components/ui/smart-value-input';
import { Label } from '@/components/ui/label';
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
import { ArrowLeft, Trash2, Scissors, Package, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';

type ItemKind = ProductRow['kind']; // 'produto' | 'servico'

export default function ServiceProductForm() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const editId = searchParams.get('id');
  const typeFromUrl = searchParams.get('type') as ItemKind | null;

  const { isAdmin } = useAuth();
  const { raw, isLoading: isLoadingItems } = useContaFinanceira();
  const items = raw.produtos;

  const [kind, setKind] = useState<ItemKind>(typeFromUrl || 'servico');
  const [name, setName] = useState('');
  const [basePrice, setBasePrice] = useState('');
  const [cost, setCost] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Load editing item data
  useEffect(() => {
    if (editId && items.length > 0) {
      const item = items.find((i) => i.id === editId);
      if (item) {
        setKind(item.kind);
        setName(item.name);
        setBasePrice(centsToReais(Number(item.price_cents)).toString());
        setCost(centsToReais(Number(item.cost_cents)).toString());
        setIsActive(item.active);
      }
    }
  }, [editId, items]);

  const handleBack = () => {
    navigate('/servicos-produtos');
  };

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });

  const handleSubmit = async () => {
    if (!name.trim() || !basePrice) return;

    setIsSubmitting(true);
    try {
      // toCents lança em valor inválido (antes parseFloat virava 0 calado).
      const priceCents = toCents(basePrice);
      const costCents = toCents(cost);

      if (editId) {
        await atualizarProdutoServico(editId, {
          kind,
          name: name.trim(),
          price_cents: priceCents,
          cost_cents: costCents,
        });
        toast.success('Item atualizado com sucesso!');
      } else {
        const accountId = raw.conta?.id;
        if (!accountId) {
          // TODO: primeiro acesso — criar a conta (criarConta) antes do catálogo.
          toast.error('Conta ainda não criada. Complete o primeiro acesso para cadastrar itens.');
          return;
        }
        await criarProdutoServico(accountId, {
          kind,
          name: name.trim(),
          priceCents,
          costCents,
        });
        toast.success('Item criado com sucesso!');
      }
      await invalidate();
      navigate('/servicos-produtos');
    } catch (error) {
      console.error('Erro ao salvar item:', error);
      toast.error('Erro ao salvar item: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Excluir = desativar (active=false); histórico financeiro fica.
  const handleDelete = async () => {
    if (!editId) return;

    setIsSubmitting(true);
    try {
      await desativarProdutoServico(editId);
      await invalidate();
      toast.success('Item desativado com sucesso!');
      navigate('/servicos-produtos');
    } catch (error) {
      console.error('Erro ao desativar item:', error);
      toast.error('Erro ao desativar item: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReactivate = async () => {
    if (!editId) return;

    setIsSubmitting(true);
    try {
      await atualizarProdutoServico(editId, { active: true });
      await invalidate();
      toast.success('Item reativado com sucesso!');
      navigate('/servicos-produtos');
    } catch (error) {
      console.error('Erro ao reativar item:', error);
      toast.error('Erro ao reativar item: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setIsSubmitting(false);
    }
  };

  const isValid = name.trim() && basePrice;
  const isEditing = !!editId;

  // Get dynamic title and subtitle based on kind
  const getTitle = () => {
    if (isEditing) {
      return kind === 'servico' ? 'Editar Serviço' : 'Editar Produto';
    }
    return kind === 'servico' ? 'Novo Serviço' : 'Novo Produto';
  };

  const getSubtitle = () => {
    if (kind === 'servico') {
      return 'Cadastre um serviço que poderá ser usado em lançamentos.';
    }
    return 'Cadastre um produto que poderá ser vendido ou faturado.';
  };

  if (isLoadingItems && editId) {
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

  return (
    <AppLayout>
      <div className="flex justify-center pb-8">
        {/* Form Container */}
        <div className="w-full max-w-[720px] bg-card rounded-xl border border-border shadow-sm">
          {/* Header */}
          <div className="p-5 border-b border-border">
            <button
              onClick={handleBack}
              className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
            >
              <ArrowLeft size={16} />
              Voltar
            </button>
            <h1 className="text-xl font-bold text-foreground">{getTitle()}</h1>
            <p className="text-sm text-muted-foreground mt-1">{getSubtitle()}</p>
            {isEditing && !isActive && (
              <p className="text-sm text-muted-foreground mt-2">
                Este item está desativado e não aparece para novas vendas.
              </p>
            )}
          </div>

          {/* Form Body */}
          <div className="p-5 space-y-5">
            {/* Kind Segmented Control */}
            <div className="space-y-1.5">
              <Label className="text-sm">Tipo</Label>
              <div className="inline-flex bg-secondary rounded-lg p-1">
                <button
                  onClick={() => setKind('servico')}
                  className={cn(
                    'flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-all duration-150',
                    kind === 'servico'
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
                  )}
                >
                  <Scissors size={16} />
                  Serviço
                </button>
                <button
                  onClick={() => setKind('produto')}
                  className={cn(
                    'flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-all duration-150',
                    kind === 'produto'
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
                  )}
                >
                  <Package size={16} />
                  Produto
                </button>
              </div>
            </div>

            {/* Name */}
            <div className="space-y-1.5">
              <Label htmlFor="name" className="text-sm">Nome *</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(capitalizeWords(e.target.value))}
                placeholder={kind === 'servico' ? 'Ex: Consulta' : 'Ex: Whey Protein'}
                className="h-11 max-w-md"
              />
            </div>

            {/* Price */}
            <div className="space-y-1.5">
              <Label htmlFor="basePrice" className="text-sm">Preço (R$) *</Label>
              <SmartValueInput
                value={basePrice}
                onChange={setBasePrice}
                placeholder="0,00"
                className="max-w-[200px]"
              />
            </div>

            {/* Cost (only for products) */}
            {kind === 'produto' && (
              <div className="space-y-1.5">
                <Label htmlFor="cost" className="text-sm">Custo (R$)</Label>
                <SmartValueInput
                  value={cost}
                  onChange={setCost}
                  placeholder="0,00"
                  className="max-w-[200px]"
                />
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="p-5 border-t border-border flex items-center justify-between">
            {/* Delete/reactivate button (left side, only for editing) */}
            <div>
              {isEditing && isAdmin && isActive && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive hover:bg-destructive/10"
                      disabled={isSubmitting}
                    >
                      <Trash2 className="mr-1.5 h-4 w-4" />
                      Desativar
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Desativar item?</AlertDialogTitle>
                      <AlertDialogDescription>
                        "{name}" sai do catálogo e não poderá ser usado em novas vendas.
                        O histórico de vendas já feitas continua intacto, e você pode reativar quando quiser.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction onClick={handleDelete} className="bg-destructive hover:bg-destructive/90">
                        Desativar
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
              {isEditing && isAdmin && !isActive && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleReactivate}
                  disabled={isSubmitting}
                >
                  <RotateCcw className="mr-1.5 h-4 w-4" />
                  Reativar
                </Button>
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
      </div>
    </AppLayout>
  );
}
