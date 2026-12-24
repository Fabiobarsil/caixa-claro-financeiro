import { useState, useEffect } from 'react';
// CaixaCertus reconstruído (24/12/2026): item inline do Novo Lançamento
// gravando no banco novo via mutações (products_services), sem o hook
// antigo useServicesProducts (tabela services_products, inexistente).
// Layout e textos preservados do original.
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useContaFinanceira, CONTA_FINANCEIRA_KEY } from '@/lib/financeiro/useContaFinanceira';
import {
  criarProdutoServico,
  atualizarProdutoServico,
  desativarProdutoServico,
} from '@/lib/financeiro/mutacoes';
import { toCents } from '@/lib/financeiro/financeiro';

import { capitalizeWords } from '@/lib/inputFormatters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerFooter,
} from '@/components/ui/drawer';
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
import { Loader2, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';

type ItemType = 'servico' | 'produto';

// Formato que as telas atuais passam (base_price/cost em reais).
interface ServiceProduct {
  id: string;
  type: ItemType;
  name: string;
  base_price: number;
  cost?: number | null;
  notes?: string | null;
}
interface ServiceProductDrawerProps {
  open: boolean;
  onClose: () => void;
  editingItem: ServiceProduct | null;
  onItemCreated?: (itemName: string) => void;
}

export default function ServiceProductDrawer({
  open,
  onClose,
  editingItem,
  onItemCreated,
}: ServiceProductDrawerProps) {
  const { raw } = useContaFinanceira();
  const queryClient = useQueryClient();
  const accountId = raw.conta?.id ?? null;
  // Dono da conta é admin do próprio negócio (sem profiles/user_roles).
  const isAdmin = true;
  const invalidar = () =>
    queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });
  
  const [type, setType] = useState<ItemType>('servico');
  const [name, setName] = useState('');
  const [basePrice, setBasePrice] = useState('');
  const [cost, setCost] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Reset form when drawer opens/closes or editing item changes
  useEffect(() => {
    if (open && editingItem) {
      setType(editingItem.type);
      setName(editingItem.name);
      setBasePrice(editingItem.base_price.toString());
      setCost(editingItem.cost?.toString() || '');
      setNotes(editingItem.notes || '');
    } else if (open) {
      setType('servico');
      setName('');
      setBasePrice('');
      setCost('');
      setNotes('');
    }
  }, [open, editingItem]);

  const handleSubmit = async () => {
    if (!name.trim() || !basePrice) return;
    if (!accountId) {
      toast.error('Crie sua conta antes de cadastrar um item');
      return;
    }

    setIsSubmitting(true);
    try {
      // Banco novo: centavos inteiros via motor; sem coluna notes em
      // products_services (campo mantido na tela, não persistido).
      const priceCents = toCents(basePrice);
      const costCents = type === 'produto' ? toCents(cost || '0') : 0;

      if (editingItem) {
        await atualizarProdutoServico(editingItem.id, {
          name: name.trim(),
          kind: type,
          price_cents: priceCents,
          cost_cents: costCents,
        });
        toast.success('Item atualizado com sucesso!');
      } else {
        await criarProdutoServico(accountId, {
          name: name.trim(),
          kind: type,
          priceCents,
          costCents,
        });
        toast.success('Item criado com sucesso!');
        // Notify parent about the new item so it can be auto-selected
        onItemCreated?.(name.trim());
      }
      await invalidar();
      onClose();
    } catch (error) {
      console.error('Erro ao salvar item:', error);
      toast.error('Erro ao salvar item: ' + (error as Error).message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!editingItem) return;
    
    setIsSubmitting(true);
    try {
      // Excluir = desativar (histórico financeiro não some).
      await desativarProdutoServico(editingItem.id);
      toast.success('Item excluído com sucesso!');
      await invalidar();
      onClose();
    } catch (error) {
      console.error('Erro ao excluir item:', error);
      toast.error('Erro ao excluir item: ' + (error as Error).message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isValid = name.trim() && basePrice;

  return (
    <Drawer open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DrawerContent className="max-h-[85vh]">
        <DrawerHeader className="pb-2">
          <DrawerTitle className="text-lg">
            {editingItem ? 'Editar Item' : 'Novo Item'}
          </DrawerTitle>
        </DrawerHeader>

        <div className="px-4 space-y-4 overflow-y-auto">
          {/* Type Toggle */}
          <div className="space-y-1.5">
            <Label className="text-sm">Tipo</Label>
            <div className="flex gap-2">
              <button
                onClick={() => setType('servico')}
                className={cn(
                  'flex-1 py-2.5 rounded-lg font-medium text-sm transition-colors',
                  type === 'servico'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                )}
              >
                Serviço
              </button>
              <button
                onClick={() => setType('produto')}
                className={cn(
                  'flex-1 py-2.5 rounded-lg font-medium text-sm transition-colors',
                  type === 'produto'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                )}
              >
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
              placeholder={type === 'servico' ? 'Ex: Consulta' : 'Ex: Whey Protein'}
              className="h-11"
            />
          </div>

          {/* Price */}
          <div className="space-y-1.5">
            <Label htmlFor="basePrice" className="text-sm">Preço (R$) *</Label>
            <Input
              id="basePrice"
              type="number"
              step="0.01"
              min="0"
              value={basePrice}
              onChange={(e) => setBasePrice(e.target.value)}
              placeholder="0,00"
              className="h-11"
            />
          </div>

          {/* Cost (only for products) */}
          {type === 'produto' && (
            <div className="space-y-1.5">
              <Label htmlFor="cost" className="text-sm">Custo (R$)</Label>
              <Input
                id="cost"
                type="number"
                step="0.01"
                min="0"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                placeholder="0,00"
                className="h-11"
              />
            </div>
          )}

          {/* Notes */}
          <div className="space-y-1.5">
            <Label htmlFor="notes" className="text-sm">Observações</Label>
            <Textarea
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anotações sobre o item..."
              className="resize-none min-h-[72px]"
              rows={2}
            />
          </div>
        </div>

        <DrawerFooter className="pt-4 pb-6">
          <Button
            onClick={handleSubmit}
            disabled={!isValid || isSubmitting}
            className="w-full h-11"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Salvando...
              </>
            ) : (
              'Salvar'
            )}
          </Button>

          {editingItem && isAdmin && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="outline"
                  className="w-full h-11 text-destructive border-destructive hover:bg-destructive hover:text-destructive-foreground"
                  disabled={isSubmitting}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Excluir
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Excluir item?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Esta ação não pode ser desfeita. O item "{editingItem.name}" será removido permanentemente.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                  <AlertDialogAction onClick={handleDelete} className="bg-destructive hover:bg-destructive/90">
                    Excluir
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}

          <Button variant="ghost" onClick={onClose} className="w-full h-10 text-muted-foreground">
            Cancelar
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
