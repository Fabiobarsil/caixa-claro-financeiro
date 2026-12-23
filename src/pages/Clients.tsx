// CaixaCertus — Clients.tsx adaptado à camada de dados nova
// (banco caixacertus-novo + motor único). Destino na branch
// `reconstrucao-nucleo`: src/pages/Clients.tsx (substitui o atual).
// Mudanças vs. original: useClients -> useContaFinanceira
// (clientesComStats); valores em centavos formatados com formatBRL;
// selo de cadastro duplicado; totais em aberto/atrasado no cartão.
// Layout, textos e navegação preservados.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppLayout from '@/components/AppLayout';
import { useContaFinanceira } from '@/lib/financeiro/useContaFinanceira';
import { formatBRL } from '@/lib/financeiro/financeiro';
import { Search, ChevronRight, User, Plus } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ListSkeleton } from '@/components/skeletons/ListSkeleton';

export default function Clients() {
  const navigate = useNavigate();
  // Fonte única: clientes já vêm com totalPaidCents / totalOpenCents /
  // totalOverdueCents / duplicated / totalEntries derivados do motor.
  const { clientesComStats: clients, isLoading, precisaCriarConta } = useContaFinanceira();
  const [search, setSearch] = useState('');

  const filteredClients = clients.filter((client) =>
    client.name.toLowerCase().includes(search.toLowerCase())
  );

  const handleCreateClient = () => {
    navigate('/clientes/novo');
  };

  const handleEditClient = (clientId: string) => {
    navigate(`/clientes/novo?id=${clientId}`);
  };

  return (
    <AppLayout>
      <div className="px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-bold text-foreground">Clientes</h1>
            <p className="text-sm text-muted-foreground">{clients.length} clientes cadastrados</p>
          </div>

          <Button variant="success" size="icon" className="rounded-full" onClick={handleCreateClient}>
            <Plus size={20} />
          </Button>
        </div>

        {/* Search */}
        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={18} />
          <Input
            type="text"
            placeholder="Buscar cliente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10 h-11 bg-card"
          />
        </div>

        {/* Loading State with Skeleton */}
        {isLoading && <ListSkeleton count={5} />}

        {/* Primeiro acesso: ainda não existe conta no banco novo.
            TODO: ligar à tela de primeiro acesso que chama criarConta()
            (nome do negócio, nicho, saldo inicial conferido) — ver
            MAPA-ADAPTACAO.md, "Conta por owner_id". */}
        {!isLoading && precisaCriarConta && (
          <div className="text-center py-16 animate-fade-in">
            <User className="mx-auto h-12 w-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">
              Configure sua conta para começar
            </h3>
            <p className="text-sm text-muted-foreground mb-5 max-w-xs mx-auto">
              Antes de cadastrar clientes, conclua a configuração inicial da sua conta.
            </p>
          </div>
        )}

        {/* Empty State */}
        {!isLoading && !precisaCriarConta && clients.length === 0 && (
          <div className="text-center py-16 animate-fade-in">
            <User className="mx-auto h-12 w-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">
              Nenhum cliente cadastrado
            </h3>
            <p className="text-sm text-muted-foreground mb-5 max-w-xs mx-auto">
              Clientes ajudam a organizar seus recebimentos e histórico financeiro.
            </p>
            <Button variant="success" onClick={handleCreateClient}>
              <Plus className="mr-2 h-4 w-4" />
              Adicionar cliente
            </Button>
          </div>
        )}

        {/* Clients List */}
        {!isLoading && clients.length > 0 && (
          <div className="space-y-2">
            {filteredClients.map((client) => (
              <div
                key={client.id}
                onClick={() => handleEditClient(client.id)}
                className="flex items-center justify-between gap-3 p-4 bg-card rounded-xl border border-border hover:border-primary/30 hover:shadow-md transition-all duration-150 cursor-pointer active:scale-[0.99] active:opacity-90"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 shrink-0 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                    <User size={20} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-foreground truncate">{client.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {client.totalEntries} {client.totalEntries === 1 ? 'atendimento' : 'atendimentos'}
                    </p>
                    {/* Mesmo nome em mais de um cadastro: o total é do
                        grupo (não divide) — sinalizar para conferir/juntar.
                        TODO: ação de juntar cadastros ainda não existe na
                        camada de dados; por ora é só o selo. */}
                    {client.duplicated && (
                      <span className="mt-1 inline-block rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                        cadastro duplicado — conferir/juntar
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <p className="font-semibold text-foreground money-display">
                      {formatBRL(client.totalPaidCents)}
                    </p>
                    <p className="text-xs text-muted-foreground">total pago</p>
                    {client.totalOpenCents > 0 && (
                      <p className="text-xs text-muted-foreground money-display">
                        em aberto {formatBRL(client.totalOpenCents)}
                      </p>
                    )}
                    {client.totalOverdueCents > 0 && (
                      <p className="text-xs font-medium text-destructive money-display">
                        atrasado {formatBRL(client.totalOverdueCents)}
                      </p>
                    )}
                  </div>
                  <ChevronRight size={20} className="text-muted-foreground" />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
