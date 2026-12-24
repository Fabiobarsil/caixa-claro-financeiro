import { useState } from 'react';
// CaixaCertus reconstruído (24/12/2026): cliente inline gravando no
// banco novo via mutações (clients.whatsapp + account_id), sem o hook
// antigo useClients (user_id/phone/email). Layout/textos/props iguais.
import { useQueryClient } from '@tanstack/react-query';
import { useContaFinanceira, CONTA_FINANCEIRA_KEY } from '@/lib/financeiro/useContaFinanceira';
import { criarCliente } from '@/lib/financeiro/mutacoes';
import { capitalizeWords, formatPhone } from '@/lib/inputFormatters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { toast } from 'sonner';

interface QuickClientDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClientCreated: (clientId: string) => void;
}

export default function QuickClientDrawer({
  open,
  onOpenChange,
  onClientCreated,
}: QuickClientDrawerProps) {
  const { raw } = useContaFinanceira();
  const queryClient = useQueryClient();
  const accountId = raw.conta?.id ?? null;
  const [isCreating, setIsCreating] = useState(false);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  const handleSubmit = async () => {
    if (!name.trim()) {
      toast.error('Informe o nome do cliente');
      return;
    }
    if (!accountId) {
      toast.error('Crie sua conta antes de cadastrar um cliente');
      return;
    }

    setIsCreating(true);
    try {
      const newClient = await criarCliente(accountId, {
        name: name.trim(),
        whatsapp: phone.trim() || undefined,
      });

      // Cliente novo entra na camada única (seletor/listas) sem reload.
      await queryClient.invalidateQueries({ queryKey: [CONTA_FINANCEIRA_KEY] });

      if (newClient) {
        onClientCreated(newClient.id);
      }

      // Reset and close
      setName('');
      setPhone('');
      onOpenChange(false);
    } catch (error: any) {
      console.error('Erro ao criar cliente:', error);
      toast.error(error.message || 'Erro ao criar cliente');
    } finally {
      setIsCreating(false);
    }
  };

  const handleClose = () => {
    setName('');
    setPhone('');
    onOpenChange(false);
  };

  return (
    <Sheet open={open} onOpenChange={handleClose}>
      <SheetContent side="bottom" className="h-auto max-h-[85vh] rounded-t-2xl">
        <SheetHeader className="text-left">
          <SheetTitle>Novo Cliente</SheetTitle>
          <SheetDescription>
            Cadastro rápido para vincular ao lançamento.
          </SheetDescription>
        </SheetHeader>
        
        <div className="space-y-4 mt-6">
          <div className="space-y-1.5">
            <Label htmlFor="quick-client-name" className="text-sm">Nome *</Label>
            <Input
              id="quick-client-name"
              value={name}
              onChange={(e) => setName(capitalizeWords(e.target.value))}
              placeholder="Nome do cliente"
              className="h-11"
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="quick-client-phone" className="text-sm">Telefone / WhatsApp</Label>
            <Input
              id="quick-client-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(formatPhone(e.target.value))}
              placeholder="(11) 99999-9999"
              className="h-11"
            />
          </div>

          <div className="flex gap-3 pt-4">
            <Button
              variant="outline"
              onClick={handleClose}
              disabled={isCreating}
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={!name.trim() || isCreating}
              loading={isCreating}
              loadingText="Salvando..."
              className="flex-1"
            >
              Salvar e Selecionar
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
