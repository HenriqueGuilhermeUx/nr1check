/** Maya do MindCompliance / NR1Check — cliente web (Fase 1 do ecossistema). */

export type MayaChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export const MAYA_DISCLAIMER =
  "A Maya ajuda com a NR-1 e não substitui parecer técnico ou jurídico. Ela não garante adequação legal.";

export const MAYA_NOT_CONFIGURED_MESSAGE =
  "A Maya ainda não foi ligada para esta empresa. Fale com o suporte.";
