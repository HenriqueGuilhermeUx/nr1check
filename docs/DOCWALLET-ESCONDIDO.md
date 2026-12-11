# DocWallet escondido — MindCompliance (rodada 3, draft)

Cliente inerte em `apps/api/src/integrations/docwallet-hidden.ts` (+ teste).
Nada importa ainda; flag `DOCWALLET_HIDDEN_ENABLED=false` por padrao, zero rede desligado.
Sem colisao com a PR Maya #16 (nao toca `.env.example`, `index.ts`, routers nem Dashboard).

## Contrato (backend #41 rodada 3)
`workspace_ref` (empresa; contador = empresa cliente) + `workspace_limits`
derivados do plano no payload; 402 `service_quota {scope,metric,limit,used,
workspace_ref,period}`; `GET /usage?workspace_ref=`; ICP exige `pdf_base64`;
webhook `signature.completed` HMAC `t.rawBody` + dedupe `eventId` persistente.

## Limites/workspace/mes (docs/eletronicas/ICP)
solo R$79: 100/10/2 · PME Pro R$139: 500/30/6 · contador R$199: 100/10/2 por
empresa cliente, teto total 1000/60/20 como quota da conta no backend.

## LGPD — regra dura
So documento final (PGR, laudo, relatorio NR-1 consolidado, contrato).
Nunca respostas individuais da avaliacao psicossocial nem trabalhador
identificavel: allowlist de `kind` + recusa de chaves de resposta no cliente.

## Envs (so nomes, server-only)
`DOCWALLET_HIDDEN_ENABLED=false`, `DOCWALLET_BASE_URL`, `DOCWALLET_API_KEY`,
`DOCWALLET_WEBHOOK_SECRET` (+ flag de UI quando houver UI).

## Testes
`node --test` (tsx no repo): 7/7 — flag off, workspace/limites, ICP sem PDF,
402 novo, usage, webhook/dedupe, LGPD. Repo sem runner: rodar manual/CI.

## Merge-ready?
Codigo: sim (arquivos novos, inerte). Ligar: NAO — falta fiar tRPC/UI
autenticada (workspace/plano da sessao), backend #41 mergeado/deployado,
chave/webhook do produto, tabela dedupe, staging com 1 empresa piloto.
