# CaixaCertus — análise de valor percebido do MVP (24/12/2026)

Pedido de Fabio: primeiro teste foi sucesso; depois das pequenas correções, analisar o sistema inteiro, o que melhorar/acrescentar para publicar para venda com valor percebido, nova VSL e assinaturas com benefício por valor. Restrições dele: **não virar CRM robusto, não mexer no design/estrutura** (construído com insights da Raquel).

## Veredito em uma frase

O CaixaCertus já entrega mais do que a landing promete — o problema comercial não é falta de função, é **promessa genérica, prova escondida e plano sem degrau de valor**. A correção é de posicionamento e de poucos acréscimos baratos, não de escopo.

---

## 1) O que entrega de verdade hoje (provado) x o que a landing promete

### Provado em 24/12/2026 (backend + front, ambiente de teste)
- Motor único em centavos, 13/13 testes: parcela soma exata (R$ 189,90/4x = 47,48+47,48+47,47+47,47), parcial, quitação sem duplicar, estorno sem apagar, virada de mês, conferência.
- Front de verdade: login → primeiro acesso (conta, nicho, saldo inicial) → cliente → venda parcelada → recebimento parcial de R$ 20 → Dashboard, Lançamentos, Relatórios e Configurações batendo (recebido R$ 20, a receber R$ 169,90, conferência saldo inicial + entrou − saiu = esperado).
- Telas ligadas à fonte única: Dashboard (previsão incluindo a receber do mês, calendário do mês, rosca honesta), Cobranças por parcela com saldo aberto e WhatsApp, Lançamentos com status único, Clientes com total pago vindo dos pagamentos e selo de duplicado, Catálogo produto/serviço com custo, Despesas parceladas, Relatórios em 3 visões (competência/caixa/aberto acumulado) com conferência, Meu Pró-Labore seguro (só caixa que entrou, reserva de contas próximas, retirada registrada), Configurações com plano real e meta editável, Gestão de Assinaturas do Owner (assinantes/requisições/eventos/simulador).
- Correções do teste em andamento: item/cliente inline na Nova Venda apontando para o banco novo.

### O que a landing atual promete
"Descubra quanto entra, quanto sai e quanto sobra, sem planilhas", benefícios genéricos, planos iguais mudando só o período (29,90 / 24,90 / 19,90), garantia/teste contraditórios (FAQ manda testar pelo mensal pago; fechamento promete 14 dias grátis).

### A lacuna (onde o valor está escondido)
| Entrega real | Landing fala? |
|---|---|
| Quem me deve, parcela a parcela, com dias de atraso | Não |
| Cobrança pelo WhatsApp a partir da parcela | Não |
| Todo total abre a lista que o compõe (conferência) | Não — nomeia a dor "não confia nos números" e não responde |
| Pró-labore seguro (não tirar dinheiro que não entrou) | Não |
| Previsão de fechamento do mês | Não |
| Cliente com total pago/aberto/atrasado e duplicado sinalizado | Não |
| Meta mensal, catálogo com custo/margem | Não |
| Relatórios competência x caixa x aberto | Vago ("relatórios") |

Conclusão: a página vende um controlador de gastos genérico competindo com app de banco grátis. O sistema é, na prática, **cobrança + caixa confiável para quem vende a prazo**. É isso que tem que estar na promessa.

---

## 2) Melhorias/acréscimos de alto valor percebido e baixo custo (priorizado)

Critério: aumenta disposição a pagar ou reduz cancelamento, sem CRM robusto e sem mexer no design.

### Antes de vender (bloqueia receita)
1. **Cadastro + trial de verdade** — tela de cadastro com aceite de termos, trial de 14 dias gravado em `subscriptions`, regra única trial/ativa/vencida/cancelada. Hoje usuário novo só nasce pelo painel e conta nova aparece "sem assinatura". Sem isso não há funil.
2. **Webhook Kiwify como função de servidor + simulador ligado** — pagamento aprovado libera, cancelamento bloqueia na expiração, tudo registrado em requisições/eventos. É o modelo Super Admin funcionando ponta a ponta; sem isso, venda vira trabalho manual.
3. **Onboarding de 3 passos dentro do sistema** — primeiro cliente, primeira venda, primeira cobrança (checklist já existe embrionário). Valor percebido nos primeiros 5 minutos = menos cancelamento.
4. **Mensagem de cobrança pronta no WhatsApp** — botão já existe; falta texto pré-preenchido educado com nome, valor e vencimento ("Oi, [nome], passando para lembrar da parcela de R$ X que vence dia Y"). Custo: uma string. Valor: é o uso semanal que renova assinatura.
5. **Corrigir os achados do teste** — card duplicado em Lançamentos, formatação R$ 189.90 com ponto, logo cortado no primeiro acesso, saudação "Usuário". Detalhe visual vira desconfiança no produto que vende confiança.

### Logo depois (diferencia e segura)
6. **Resumo da semana** — tela/cartão "esta semana: vence R$ X de N clientes, Y atrasados, pode tirar R$ Z". Reusa dados existentes; vira o hábito de abrir segunda de manhã.
7. **Aniversário do cliente** — campo já existe; lista "aniversariantes do mês" com botão WhatsApp. Campanha sem CRM: revendedora vende de novo para quem já comprou.
8. **Percentual de revenda por produto/marca visível** — `resale_percent` e custo já estão no schema; mostrar margem no catálogo ("comprou 70, vende 100, margem 30") é argumento de venda para revendedora.
9. **Exportar/compartilhar resumo do mês** — CSV já existe; um resumo simples para mandar no WhatsApp (para sócia, marido, contador) aumenta valor percebido sem custo.
10. **Implantação assistida como serviço** — migrar clientes/saldos com conferência, cobrado uma vez. Não é função, é oferta: ataca o maior medo (começar errado) e vira receita.

### Explicitamente fora (não fazer agora)
Nota fiscal, boleto, conciliação bancária, estoque, equipe/operadores, Kanban completo, automação de cobrança em massa, app nativo, multi-nicho (médico/advogado). Cada um desses transforma MVP em CRM robusto, aumenta suporte e dilui a promessa. Dizer "não" na página qualifica o cliente certo.

---

## 3) Planos/assinaturas com benefício crescente

Hoje os três preços são o mesmo produto por período — desconto por fidelidade, sem degrau. Proposta mantendo a faixa R$ 19,90–29,90 como âncora (acima disso encosta no Bling a partir de R$ 60 e perde o buraco de mercado; abaixo, suporte não se paga):

| Plano | Preço | Para quem | Benefício que justifica |
|---|---|---|---|
| **Essencial** | R$ 19,90/mês no anual (R$ 238,80) ou R$ 24,90 mensal | Quem está começando a organizar | Núcleo completo: clientes, vendas parceladas, cobranças WhatsApp, despesas, conferência, pró-labore seguro. Limite suave: até 50 clientes ativos |
| **Profissional** | R$ 29,90/mês (anual R$ 299,00 ≈ 24,90/mês) | Quem vive de vender a prazo | Sem limite de clientes, resumo da semana, aniversariantes, margem por produto, exportações, prioridade no suporte WhatsApp |
| **Implantação** (uma vez) | R$ 97–147 | Quem tem caderno/planilha e medo de migrar | Migração assistida de clientes e saldos com conferência, 30 min de chamada, primeiro mês acompanhado |

Justificativas sem romantismo:
- O degrau é por **uso/intensidade**, não por função essencial trancada: travar cobrança ou conferência no plano barato destruiria a promessa central.
- Limite de clientes é o medidor natural: revendedora com 45 clientes (caso Raquel) já encosta no teto do Essencial — upgrade acontece pelo crescimento dela, não por chantagem de função.
- Anual com desconto continua, mas como forma de pagamento do mesmo plano, não como "plano".
- Trial de 14 dias no Profissional (experimenta tudo, depois escolhe) resolve a contradição atual da página: teste grátis de verdade, garantia = cancelar sem multa; reembolso só se decidir bancar — escrever uma regra só em todo lugar.
- Conta ilustrativa: mix 70% Essencial anual + 30% Profissional ≈ R$ 23/mês médio; 100 assinantes ≈ R$ 2.300/mês brutos; implantação de 10/mês a R$ 127 = +R$ 1.270 sem custo de plataforma. Suporte continua sendo o custo real: onboarding e respostas prontas são parte do produto.

---

## 4) Nova VSL — estrutura com prova

Formato: 3–5 minutos, tela real do sistema (ambiente de teste com dados fictícios ou caso Raquel com autorização), Fabio narrando simples. Sem promessa de renda.

1. **Dor nomeada (0:00–0:30)** — "Você vende a prazo, anota no caderno ou na planilha, e no fim do mês não sabe quem te deve, quanto entrou de verdade e quanto pode tirar sem apertar. E quando o sistema não bate com seu controle, você para de confiar e volta pro caderno." (É a história real da Raquel, sem expor dados dela.)
2. **Virada/prova (0:30–1:30)** — tela: venda de R$ 189,90 em 4x, parcelas somando exato; recebimento parcial; Dashboard, Lançamentos e Relatório mostrando os mesmos R$ 20 recebidos e R$ 169,90 a receber. Frase-âncora: **"Todo total abre a lista que o compõe. Se não bater com seu controle, você vê onde está a diferença."**
3. **Os 3 números (1:30–2:30)** — quem me deve (Cobranças por parcela, dias de atraso, botão WhatsApp com mensagem pronta); quanto entrou (caixa separado de venda); quanto posso tirar (pró-labore seguro reservando contas próximas). Mostrar cada um em 20 segundos de tela.
4. **Para quem é / não é (2:30–3:00)** — revendedora, prestador e autônomo que vende parcelado e cobra no WhatsApp. Não é ERP, não emite nota, não controla estoque. Honestidade aqui reduz cancelamento depois.
5. **Oferta (3:00–3:45)** — planos com degrau, trial de 14 dias, implantação assistida opcional, cancelamento sem burocracia. Preço comparado ao custo de uma parcela esquecida: "uma cobrança que você não perde paga meses do sistema" — conta verdadeira se a parcela média for maior que a mensalidade, sem prometer que vai recuperar.
6. **Fechamento (3:45–4:15)** — convite para testar com os próprios clientes, conferindo número a número contra o caderno. CTA único.

Provas reutilizáveis na página: prints reais das telas batendo, o exemplo 189,90/4x, conferência com diferença zero, caso Raquel/Innove após um mês de uso real (com autorização, sem valores pessoais).

---

## 5) O que NÃO prometer

- Renda, lucro ou "vender mais" — o sistema organiza e cobra; não gera cliente.
- Nota fiscal, boleto, Pix automático, conciliação bancária, estoque.
- "Gestão completa" / substituir contador ou ERP.
- Cobrança automática em massa no WhatsApp (risco de banimento e de promessa falsa; o botão abre conversa, quem envia é a pessoa).
- Trial/garantia que a operação não cumpre: uma regra só, igual na VSL, página, FAQ e checkout.
- Migração automática de dados antigos como verdade: saldo só entra conferido.
- Suporte 24h ou implantação grátis ilimitada: suporte tem horário e implantação é serviço pago.

## Ordem sugerida

1. Fechar correções do teste + cadastro/trial + webhook/simulador.
2. Raquel e Fabio usando um mês (prova real) enquanto onboarding e mensagem de cobrança entram.
3. Nova página + VSL com a promessa nova e planos com degrau.
4. Primeiros 10 testes do nicho, meta de 5 pagantes em 30–60 dias (critério já definido). Bateu, busca 50; não bateu, vira ferramenta interna e o tempo volta para FARLLO/TikTok/Innove.
