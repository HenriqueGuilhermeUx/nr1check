import { Link, useNavigate } from "react-router-dom";
import { useUser } from "@clerk/clerk-react";
import { ArrowRight, Check, Mail, MessageCircle, Shield } from "lucide-react";
import toast from "react-hot-toast";
import { trpc } from "../lib/trpc";

const CONTACT_EMAIL = "henriquecampos66@gmail.com";
const CONTACT_WHATSAPP = "5511947984328";
const DIAGNOSTIC_URL = "https://nr1check-mindcompliance.vercel.app/";

const PLANS = [
  {
    id: "nr1_solo",
    name: "Empresa Solo",
    price: "R$ 79",
    period: "mês",
    description: "Para empresas de até 20 trabalhadores",
    features: [
      "1 empresa cadastrada",
      "Avaliação psicossocial",
      "Inventário e plano de ação",
      "Documentos básicos",
      "Pagamento por Pix Woovi",
    ],
  },
  {
    id: "nr1_pro",
    name: "PME Pro",
    price: "R$ 139",
    period: "mês",
    description: "Para empresas de até 50 trabalhadores",
    features: [
      "Tudo do Solo",
      "Até 50 trabalhadores",
      "Documentos assináveis",
      "Canal de relatos",
      "Painel de defesa",
      "Pagamento por Pix Woovi",
    ],
    highlighted: true,
  },
  {
    id: "contador",
    name: "Contador/Consultor",
    price: "R$ 199",
    period: "mês",
    description: "Para atender até 10 empresas clientes",
    features: [
      "Dashboard multiempresas",
      "Cadastrar e selecionar clientes",
      "Importação de trabalhadores por CSV",
      "Status NR-1 por empresa",
      "R$ 29/mês por empresa adicional",
      "Pagamento por Pix Woovi",
    ],
    accountant: true,
  },
];

export default function Pricing() {
  const { isSignedIn } = useUser();
  const partnerCode = window.localStorage.getItem("nr1check_partner_ref") || "";
  const { data: partnerOffer } = trpc.partner.offer.useQuery(
    { code: partnerCode },
    { enabled: Boolean(partnerCode), retry: false },
  );
  const navigate = useNavigate();
  const utils = trpc.useUtils();

  const createPixCharge = trpc.woovi.createPixCharge.useMutation({
    onSuccess: (data) => {
      navigate(`/pagamento/pix/${data.paymentId}`);
    },
    onError: (err) => toast.error(err.message),
  });

  const handleSubscribe = async (planId: "nr1_solo" | "nr1_pro" | "contador") => {
    if (!isSignedIn) {
      if (planId === "contador") {
        window.localStorage.setItem("nr1check:user-mode", "contador");
      }

      navigate("/cadastro");
      return;
    }

    if (planId === "contador") {
      window.localStorage.setItem("nr1check:user-mode", "contador");
      createPixCharge.mutate({ planId, partnerCode: partnerCode || undefined });
      return;
    }

    const companies = await utils.company.my.fetch();

    if (!companies.length) {
      toast.error("Cadastre sua empresa antes de assinar. Vamos te levar lá.");
      navigate("/comecar");
      return;
    }

    createPixCharge.mutate({
      companyId: companies[0].id,
      planId,
      partnerCode: partnerCode || undefined,
    });
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <div className="h-9 w-9 rounded-lg bg-brand-600 flex items-center justify-center">
              <Shield className="h-5 w-5 text-white" />
            </div>
            <span className="text-xl font-bold">NR1Check</span>
          </Link>
          <Link to="/" className="text-sm text-gray-600 hover:text-gray-900">← Voltar</Link>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-6 py-16">
        <div className="text-center mb-12">
          <span className="inline-flex rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold text-brand-700">
            Mensalidade Pix via Woovi
          </span>
          <h1 className="mt-4 text-4xl font-bold text-gray-900">Planos simples</h1>
          <p className="mt-3 text-lg text-gray-600">
            Escolha o plano, pague por Pix e o acesso do mês é liberado automaticamente após a confirmação. A renovação acontece a cada novo pagamento mensal.
          </p>
        </div>

        <div className="mb-10 rounded-2xl border border-brand-200 bg-brand-50 p-6 text-center">
          <p className="text-lg font-bold text-gray-900">Ainda não sabe se sua empresa precisa?</p>
          <p className="mt-1 text-sm text-gray-600">
            Faça o diagnóstico inicial gratuito: em cerca de 2 minutos você recebe um índice de prontidão e os próximos passos sugeridos para PGR, riscos psicossociais, planos e evidências.
          </p>
          <a
            href={DIAGNOSTIC_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-2 btn-primary px-5 py-3 text-sm"
          >
            Faça o diagnóstico gratuito em 2 min <ArrowRight className="h-4 w-4" />
          </a>
        </div>

        <div className="grid lg:grid-cols-3 gap-6">
          {PLANS.map((p) => (
            <div
              key={p.id}
              className={`card relative ${p.highlighted ? "border-brand-500 ring-2 ring-brand-500" : ""}`}
            >
              {p.highlighted && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white">
                  Mais escolhido
                </span>
              )}

              <h3 className="text-xl font-bold text-gray-900">{p.name}</h3>
              <p className="text-sm text-gray-500 mt-1">{p.description}</p>

              <div className="mt-6">
                {p.id === "nr1_solo" && partnerOffer?.campaign?.active ? (
                  <>
                    <p className="text-sm font-semibold text-emerald-700">Oferta exclusiva de parceiro</p>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="text-lg text-gray-400 line-through">R$ 79</span>
                      <span className="text-4xl font-extrabold text-gray-900">R$ 49,90</span>
                      <span className="text-gray-500">/mês</span>
                    </div>
                    <p className="mt-2 text-xs text-emerald-700">Por 12 meses · primeiros {partnerOffer.campaign.maxRedemptions} clientes elegíveis · restam {partnerOffer.campaign.remaining} reservas.</p>
                  </>
                ) : (
                  <div className="flex items-baseline gap-1">
                    <span className="text-4xl font-extrabold text-gray-900">{p.price}</span>
                    <span className="text-gray-500">/{p.period}</span>
                  </div>
                )}
              </div>

              <ul className="mt-6 space-y-3">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2 text-sm text-gray-700">
                    <Check className="h-5 w-5 text-brand-600 flex-shrink-0" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>

              <button
                onClick={() => handleSubscribe(p.id as "nr1_solo" | "nr1_pro" | "contador")}
                disabled={createPixCharge.isPending}
                className={`mt-6 w-full ${p.highlighted ? "btn-primary" : "btn-secondary"}`}
              >
                {createPixCharge.isPending ? "Gerando Pix..." : p.id === "nr1_solo" && partnerOffer?.campaign?.active ? "Assinar oferta de parceiro" : "Pagar mensalidade com Pix"}
              </button>
            </div>
          ))}
        </div>

        <div className="mt-10 flex justify-center gap-3">
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            aria-label="Enviar e-mail"
            title="Enviar e-mail"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 hover:border-brand-300 hover:text-brand-700"
          >
            <Mail className="h-4 w-4" />
          </a>
          <a
            href={`https://wa.me/${CONTACT_WHATSAPP}`}
            target="_blank"
            rel="noreferrer"
            aria-label="Falar no WhatsApp"
            title="Falar no WhatsApp"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 hover:border-brand-300 hover:text-brand-700"
          >
            <MessageCircle className="h-4 w-4" />
          </a>
        </div>
      </div>
    </div>
  );
}
