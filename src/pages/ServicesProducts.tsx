// CaixaCertus — Serviços & Produtos adaptado à camada de dados nova
// (banco caixacertus-novo, ver integracao/camada-dados/MAPA-ADAPTACAO.md).
//
// Mudanças vs. tela original (layout/textos preservados):
// - Fonte única: useContaFinanceira().raw.produtos (ProductRow[]), no lugar
//   de useServicesProducts. kind 'produto'|'servico' no lugar de type
//   (perfume é produto); price_cents/cost_cents em centavos, exibidos com
//   formatBRL.
// - Sem estoque: stock_quantity não existe no banco novo; o selo de estoque
//   saiu e o texto do estado vazio não fala mais em controle de estoque.
// - "Excluir" vira desativar (active=false via desativarProdutoServico):
//   o item sai das vendas novas, mas o histórico financeiro fica.
//   Decisão de exibição: inativos continuam na lista, esmaecidos e no fim,
//   com selo "Desativado" (dá para abrir e reativar no formulário);
//   os contadores das abas contam só os ativos.
// - isAdmin continua vindo do AuthContext (mesmo gate do botão de excluir).
//   TODO: o banco novo não tem papel admin/assinatura (fora do MVP, ver
//   MAPA-ADAPTACAO.md); revisar este gate quando auth/assinatura forem
//   desenhados — hoje ele só esconde o botão, quem manda é a RLS.

import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import AppLayout from '@/components/AppLayout';
import { useAuth } from '@/contexts/AuthContext';
import {
  useContaFinanceira,
  CONTA_FINANCEIRA_KEY,
  type ProductRow,
} from '@/lib/financeiro/useContaFinanceira';
import { desativarProdutoServico } from '@/lib/financeiro/mutacoes';
import { formatBRL } from '@/lib/financeiro/financeiro';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Plus, Search, Package, Scissors, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ServiceProductListSkeleton } from '@/components/skeletons/ListSkeleton';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type ItemKind = ProductRow['kind']; // 'produto' | 'servico'

export default function ServicesProducts() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const { raw, isLoading } = useContaFinanceira();
  const items = raw.produtos;
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<ItemKind>('servico');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<ProductRow | null>(null);
  const [isDeactivating, setIsDeactivating] = useState(false);

  const filteredItems = useMemo(() => {
    return items
      .filter((item) => {
        const matchesSearch = item.name.toLowerCase().includes(search.toLowerCase());
        const matchesType = item.kind === activeTab;
        return matchesSearch && matchesType;
      })
      // Ativos primeiro (já vêm ordenados por nome do hook); inativos no fim.
      .sort((a, b) => Number(b.active) - Number(a.active));
  }, [items, search, activeTab]);

  // Count by type (só ativos: inativo não é oferta vigente)
  const servicosCount = items.filter(i => i.kind === 'servico' && i.active).length;
  const produtosCount = items.filter(i => i.kind === 'produto' && i.active).length;

  const handleOpenNew = (kind: ItemKind) => {
    navigate(`/servicos-produtos/novo?type=${kind}`);
  };

  const handleEdit = (item: ProductRow) => {
    navigate(`/servicos-produtos/novo?id=${item.id}`);
  };

  const handleDeleteClick = (e: React.MouseEvent, item: ProductRow) => {
    e.stopPropagation();
    setItemToDelete(item);
    setDeleteDialogOpen(true);
  };

  // Excluir = desativar (active=false); nada é apagado do banco.
  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
    setIsDeactivating(true);
    try {
      await desativarProdutoServico(itemToDelete.id);
      await queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });
      toast.success('Item desativado com sucesso!');
      setDeleteDialogOpen(false);
      setItemToDelete(null);
    } catch (error) {
      console.error('Erro ao desativar item:', error);
      toast.error('Erro ao desativar item: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setIsDeactivating(false);
    }
  };

  return (
    <AppLayout>
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-xl font-bold text-foreground">Serviços & Produtos</h1>
            <p className="text-sm text-muted-foreground">
              Gerencie seu catálogo de ofertas
            </p>
          </div>
          <Button
            onClick={() => handleOpenNew(activeTab)}
            size="sm"
            className="gap-1"
          >
            <Plus size={18} />
            <span className="hidden sm:inline">Novo {activeTab === 'servico' ? 'Serviço' : 'Produto'}</span>
            <span className="sm:hidden">Novo</span>
          </Button>
        </div>

        {/* Search */}
        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={18} />
          <Input
            placeholder="Buscar..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10 h-11 bg-card"
          />
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as ItemKind)} className="flex-1 flex flex-col">
          <TabsList className="grid w-full grid-cols-2 mb-4">
            <TabsTrigger value="servico" className="gap-2">
              <Scissors size={16} />
              Serviços
              {servicosCount > 0 && (
                <span className="ml-1 text-xs bg-primary/20 text-primary px-1.5 py-0.5 rounded-full">
                  {servicosCount}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="produto" className="gap-2">
              <Package size={16} />
              Produtos
              {produtosCount > 0 && (
                <span className="ml-1 text-xs bg-primary/20 text-primary px-1.5 py-0.5 rounded-full">
                  {produtosCount}
                </span>
              )}
            </TabsTrigger>
          </TabsList>

          {/* List */}
          <div className="flex-1 overflow-auto -mx-4 px-4 pb-24">
            {isLoading ? (
              <ServiceProductListSkeleton count={5} />
            ) : filteredItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-muted-foreground animate-fade-in">
                {activeTab === 'servico' ? (
                  <Scissors size={48} className="mb-4 opacity-50" />
                ) : (
                  <Package size={48} className="mb-4 opacity-50" />
                )}
                <p className="text-center font-medium text-foreground">
                  {search
                    ? `Nenhum ${activeTab === 'servico' ? 'serviço' : 'produto'} encontrado`
                    : `Nenhum ${activeTab === 'servico' ? 'serviço' : 'produto'} cadastrado`}
                </p>
                <p className="text-sm text-center mt-1 max-w-xs">
                  {activeTab === 'servico'
                    ? 'Cadastre os serviços que você oferece para agilizar seus lançamentos.'
                    : 'Cadastre os produtos que você vende para agilizar seus lançamentos.'}
                </p>
                {!search && (
                  <Button onClick={() => handleOpenNew(activeTab)} variant="outline" className="mt-4">
                    <Plus size={16} className="mr-2" />
                    Adicionar primeiro {activeTab === 'servico' ? 'serviço' : 'produto'}
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {filteredItems.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => handleEdit(item)}
                    className={cn(
                      "w-full bg-card rounded-xl p-4 flex items-center gap-3 text-left border border-border hover:border-primary/30 hover:shadow-md transition-all duration-150 cursor-pointer active:scale-[0.99] active:opacity-90",
                      !item.active && "opacity-50"
                    )}
                  >
                    <div className={cn(
                      'w-10 h-10 rounded-full flex items-center justify-center transition-colors',
                      item.kind === 'servico' ? 'bg-primary/10 text-primary' : 'bg-accent text-accent-foreground'
                    )}>
                      {item.kind === 'servico' ? <Scissors size={20} /> : <Package size={20} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-foreground truncate">{item.name}</p>
                      <p className="text-sm text-muted-foreground">
                        Valor padrão: {formatBRL(Number(item.price_cents))}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!item.active && (
                        <span className="text-xs px-2 py-1 rounded-full bg-muted text-muted-foreground">
                          Desativado
                        </span>
                      )}
                      {isAdmin && item.active && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={(e) => handleDeleteClick(e, item)}
                        >
                          <Trash2 size={16} />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Tabs>
      </div>

      {/* Delete (desativar) Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desativar {itemToDelete?.kind === 'servico' ? 'serviço' : 'produto'}?</AlertDialogTitle>
            <AlertDialogDescription>
              "{itemToDelete?.name}" sai do catálogo e não poderá ser usado em novas vendas.
              O histórico de vendas já feitas continua intacto, e você pode reativar quando quiser.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeactivating}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); handleConfirmDelete(); }}
              disabled={isDeactivating}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeactivating ? 'Desativando...' : 'Desativar'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
