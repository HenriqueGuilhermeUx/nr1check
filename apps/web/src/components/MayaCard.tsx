import { useRef, useState } from "react";
import { Bot, Send } from "lucide-react";
import { trpc } from "../lib/trpc";
import { MAYA_DISCLAIMER, type MayaChatMessage } from "../lib/maya";

/**
 * Maya — assistente da empresa no NR1Check (Fase 1 do ecossistema).
 *
 * Chat sem memória persistente: o histórico vive só no estado deste
 * componente e é descartado ao sair da página. A Maya recebe apenas o
 * contexto operacional agregado da empresa (nunca respostas individuais da
 * avaliação) e só prepara rascunhos — nada é enviado, publicado, assinado
 * ou cobrado por ela. Nível 0 responde / Nível 1 prepara.
 */
export default function MayaCard({ companyId }: { companyId: number }) {
  const { data: context } = trpc.maya.context.useQuery(
    { companyId },
    { enabled: companyId > 0 },
  );
  const chat = trpc.maya.chat.useMutation();

  const [messages, setMessages] = useState<MayaChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const sending = chat.isPending;

  function scrollToBottom() {
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    });
  }

  async function handleSend() {
    const text = input.trim();
    if (!text || sending || companyId <= 0) return;
    setInput("");
    setError(null);

    const history = messages.slice(-12);
    const nextMessages: MayaChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages(nextMessages);
    scrollToBottom();

    try {
      const result = await chat.mutateAsync({
        companyId,
        message: text,
        conversationHistory: history,
      });
      setMessages([...nextMessages, { role: "assistant", content: result.response }]);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Maya indisponível no momento. Tente novamente.";
      setError(message);
    }
    scrollToBottom();
  }

  if (!context?.configured) return null;

  const readiness = context?.readiness;
  const operations = context?.operations;

  return (
    <div className="card">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700">
          <Bot className="h-5 w-5" />
        </div>
        <div>
          <h2 className="font-bold text-gray-900">Maya — assistente da empresa</h2>
          <p className="text-sm text-gray-500">
            Pergunte sobre o diagnóstico, os próximos passos e as funções do app.
          </p>
        </div>
      </div>

      {context && (
        <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
          {readiness?.cycleName ? (
            <p>
              <strong>Avaliação:</strong> {readiness.cycleName} · {readiness.responded}/
              {readiness.invited} respostas ({readiness.responseRatePct}%)
            </p>
          ) : (
            <p>
              <strong>Avaliação:</strong> nenhuma avaliação enviada ainda.
            </p>
          )}
          <p className="mt-1">
            <strong>Pendências:</strong> {operations?.pendingActions ?? 0} ação(ões) no plano
            · {operations?.overdueActions ?? 0} vencida(s)
          </p>
          {context.nextSteps.length > 0 && (
            <p className="mt-1">
              <strong>Próximo passo:</strong> {context.nextSteps[0]}
            </p>
          )}
        </div>
      )}

      <div ref={listRef} className="mt-4 max-h-72 space-y-3 overflow-y-auto pr-1">
        {messages.length === 0 && (
          <p className="rounded-xl border border-dashed border-gray-200 bg-white p-3 text-sm text-gray-500">
            Ex.: “Explica o índice de prontidão da empresa”, “O que falta para o PGR?” ou
            “Me ajuda a escrever um aviso aos trabalhadores sobre a avaliação”.
          </p>
        )}
        {messages.map((item, index) => (
          <div
            key={index}
            className={`rounded-xl p-3 text-sm ${
              item.role === "user"
                ? "ml-8 bg-brand-50 text-gray-900"
                : "mr-8 border border-gray-200 bg-white text-gray-800"
            }`}
          >
            {item.content}
          </div>
        ))}
        {sending && (
          <p className="text-sm text-gray-500">Maya está escrevendo…</p>
        )}
      </div>

      {error && (
        <p className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <input
          className="input flex-1"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void handleSend();
          }}
          placeholder="Pergunte à Maya…"
          maxLength={10000}
          disabled={sending || companyId <= 0}
        />
        <button
          type="button"
          className="btn-primary shrink-0"
          onClick={() => void handleSend()}
          disabled={sending || !input.trim() || companyId <= 0}
          aria-label="Enviar pergunta à Maya"
        >
          <Send className="h-4 w-4" />
        </button>
      </div>

      <p className="mt-3 text-xs text-gray-500">{MAYA_DISCLAIMER}</p>
    </div>
  );
}
