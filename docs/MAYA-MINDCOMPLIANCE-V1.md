# Maya no MindCompliance / NR1Check — v1 (Fase 1 do ecossistema)

Maya como agente que faz, Nível 0 (responde) + Nível 1 (prepara rascunhos para
1 toque de aprovação), só dentro do NR1Check. Autorização do Henrique
(10/12 ~09:00 -03): "deixa pronta pra implementar em todos produtos".

## O que a Maya faz no MindCompliance

- Explicar o diagnóstico gratuito e o índice de prontidão (agregado).
- Guiar os próximos passos: PGR, riscos psicossociais, planos, evidências.
- Ensinar as features do app (cadastro, avaliação, achados, inventário,
  documentos, PGR).
- Resumir o operacional: documentos gerados, pendências do plano de ação,
  participação na avaliação.
- Preparar rascunhos (mensagens, checklists) para a empresa revisar e aprovar.

## O que ela NUNCA faz

- Garantir adequação legal à NR-1 ou dar parecer jurídico/técnico definitivo.
- Falar do diagnóstico sem lembrar que ele não substitui parecer
  técnico/jurídico.
- Acessar respostas individuais da avaliação psicossocial — só o agregado
  atravessa (LGPD). `assessmentResponses.answers` não é lido em nenhum ponto
  do pacote.
- Enviar, publicar, assinar, agendar ou cobrar qualquer coisa. Não há Nível 2
  neste pacote: a execução continua sendo da empresa, dentro do app.

## Arquitetura (2 PRs draft, nada mergeado)

### 1. Motor — repo `smart-bot-staff` (PR draft)

- `netlify/functions/mindcompliance-assistant.mts` — cópia do molde
  `nexoffice-assistant.mts`: auth por service key
  (`STAFF_MINDCOMPLIANCE_SERVICE_KEY`) + header `x-mindcompliance-company-id`,
  recebe só o contexto operacional montado pelo NR1Check, responde/organiza/
  sugere, zero ação externa.
- `netlify/functions/_shared/mindcompliance-knowledge.mts` — base canônica
  (`MINDCOMPLIANCE_KNOWLEDGE`): planos, fluxo do produto, diagnóstico
  gratuito, limites. Só fatos verificados.
- `netlify/functions/staff-capabilities.mts` — fonte `mindcompliance`
  liberada: entra no `SourceApp`, valida a sessão no próprio produto
  (`STAFF_MINDCOMPLIANCE_SESSION_URL`, padrão
  `https://mindcompliance.org/api/staff/session`) e responde `403
  unsupported_scope` para capabilities web — a busca de horários
  `web.appointment.search` é específica de saúde e não se aplica à NR-1.
  A conversa da Maya não passa por este gateway.
- `scripts/mindcompliance-assistant.test.mjs` — 5 testes (molde, guardrails,
  base, gateway). `npm run test:mindcompliance-assistant`.
- `MINDCOMPLIANCE-ASSISTANT.md` — doc do bridge no repo Staff.

### 2. Produto — repo `nr1check` (PR draft)

- `apps/api/src/routers/maya.ts` — tRPC `maya.context` (só leitura, agregado)
  e `maya.chat` (proxy autenticado para o Staff). Ambos `paidProcedure` e
  dono-da-empresa (`ownerId`), mesma regra dos demais routers.
  - Contexto: empresa (id, nome, plano), prontidão do último ciclo
    (nome, status, convidados/respondentes, % participação, risco por nível
    via `departmentRiskScores`), operacional (trabalhadores, achados por
    risco, ações pendentes/vencidas, documentos por status, PGRs por status,
    vencimento do PGR) e `nextSteps` derivados.
  - Chat: `POST` ao Staff com `Bearer STAFF_MINDCOMPLIANCE_SERVICE_KEY`,
    timeout 30s, erros mapeados para mensagens genéricas (nunca vaza
    corpo/status interno do Staff).
- `apps/api/src/index.ts` — `GET /api/staff/session`: valida o token Clerk e
  responde `{ valid, userId, companyId }` para o gateway Staff. Fail-closed,
  sem criar/sincronizar usuário.
- `apps/web/src/components/MayaCard.tsx` + `apps/web/src/lib/maya.ts` — card
  de chat no Dashboard (coluna lateral), com resumo operacional, aviso de
  disclaimer e histórico só em memória (descartado ao sair da página).
- `apps/web/src/pages/Dashboard.tsx` — card encaixado no topo da coluna lateral.
- `.env.example` — só nomes: `STAFF_MINDCOMPLIANCE_SERVICE_KEY`,
  `STAFF_MINDCOMPLIANCE_ASSISTANT_URL`.

## Ligar em produção (precisa do Henrique — fora do código)

1. Criar `STAFF_MINDCOMPLIANCE_SERVICE_KEY` no Netlify do Staff
   (app.smartbots.club) e o mesmo valor no Render da API NR1Check.
2. Revisar e mergear as 2 PRs draft.
3. Deploy da API (Render) + do web (Netlify) + deploy das functions do Staff.
4. Validar com uma empresa real: perguntar sobre prontidão e próximos passos,
   confirmar que nenhuma resposta individual vaza e que o disclaimer aparece.

## Limitações conhecidas / decisões pendentes

- **Contador:** o acesso segue a regra atual do código (só dono da empresa).
  Contas Contador que atendem empresas clientes não veem a Maya dessas
  empresas até que o acesso por vínculo (`managers`) seja liberado no produto.
- **Diagnóstico gratuito:** o app de diagnóstico
  (`nr1check-mindcompliance.vercel.app`) tem repo desconhecido (bloqueio 8 do
  mapeamento Fase 1) — a Maya vive só na plataforma paga, não no app de
  diagnóstico.
- **WhatsApp:** continua via Z-API (não oficial, falha silenciosa) até a
  migração para Kapso — fora deste pacote; Kapso Pro só no primeiro lead.
- **Nível 2:** nenhuma ação interna executada sozinha nesta v1. Se o Henrique
  quiser liberar alguma (ex.: criar rascunho de tarefa no inventário), precisa
  de decisão explícita com teto e registro — ver seção 8.5 do doc da Maya.
- **Conflito de merge no gateway:** as PRs da Maya dos outros produtos
  (MyDataMed, SindCopilot, etc.) tocam as mesmas linhas de
  `staff-capabilities.mts` (`SourceApp`, `sourceFromRequest`,
  `sessionUrlForSource`). Mergear em sequência e resolver o conflito
  mantendo todas as fontes.
