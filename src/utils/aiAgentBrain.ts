import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { apiUrl, isNativeWithoutBackend } from "./apiConfig";
import { AgentId, AgentReport } from "./agentEngine";
import { AgentActionProposal, AgentToolName } from "./aiAgentTools";

const GEMINI_KEY_STORAGE = "ayvelin_gemini_api_key_v1";

// Current Gemini models with automatic fallback chain
const GEMINI_MODELS = ["gemini-helium", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

export function getLocalGeminiApiKey(): string {
  try {
    return (localStorage.getItem(GEMINI_KEY_STORAGE) || "").trim();
  } catch {
    return "";
  }
}

export function setLocalGeminiApiKey(key: string): void {
  try {
    const clean = key.trim();
    if (clean) localStorage.setItem(GEMINI_KEY_STORAGE, clean);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
  } catch {
    // ignore storage errors
  }
}

export interface AiAgentAnalysisResponse {
  mode: "gemini_backend" | "gemini_direct" | "smart_local";
  modelUsed?: string;
  headline: string;
  diagnosis: string;
  rootCauses: string[];
  actionPlan: string[];
  recommendedToolNames: AgentToolName[];
  replyText: string;
}

export interface AiAgentChatMessage {
  id: string;
  role: "user" | "agent";
  text: string;
  recommendedTools?: AgentToolName[];
  mode?: AiAgentAnalysisResponse["mode"];
  timestamp: string;
}

const AGENT_PERSONAS: Record<AgentId, string> = {
  executive:
    "Sən Ayvelin şirkətinin Baş İcraçı AI Agentisən (CEO / Chief Auditor AI). Satış, xərc, müştəri, anbar və kuryer agentlərinin bütün nəticələrini birləşdirib strateji diaqnoz qoyur, kök səbəbləri tapır və konkret həll addımları təklif edirsən.",
  sales:
    "Sən Ayvelin Satış AI Agentisən. Sifariş axını, ləğv səbəbləri, gecikən gözləyən sifarişlər, satış artımı və müştəri çevrilməsi (conversion) üzrə dərin analiz və problemlərin həlli ilə məşğulsan.",
  expenses:
    "Sən Ayvelin Xərc və Maliyyə AI Agentisən. Xərc sızmaları, reklam ROI-si, çatdırılma xərcləri, dublikat qeydlər və xalis mənfəət marjasının artırılması üzrə mütəxəssissən.",
  customers:
    "Sən Ayvelin Müştəri & CRM AI Agentisən. VIP müştəri saxlanması, yatmış müştərilərin geri qazanılması, WhatsApp kampaniya mətnləri, qara siyahı riski və profil təmizliyi üzrə mütəxəssissən.",
  inventory:
    "Sən Ayvelin Anbar & Stok AI Agentisən. Stok tükənməsi proqnozu, təchizat planlaması, qiymət/maya marjası və hərəkətsiz malların satışı üzrə mütəxəssissən.",
  couriers:
    "Sən Ayvelin Kuryer & Logistika AI Agentisən. Kuryer performansı, Columba.az depo balansı, çatdırılma gecikmələri və kassa hesablaşması üzrə mütəxəssissən.",
};

function buildAgentPromptContext(
  report: AgentReport,
  allReports: AgentReport[],
  availableActions: AgentActionProposal[],
  businessName: string
): string {
  const metricsStr = report.metrics
    .map((m) => `- ${m.label}: ${m.value}${m.subtext ? ` (${m.subtext})` : ""}`)
    .join("\n");

  const findingsStr = report.findings
    .map((f) => `- [${f.severity.toUpperCase()}] ${f.title}: ${f.detail}`)
    .join("\n");

  const breakdownStr = (report.breakdownRows || [])
    .map((r) => `- ${r.label}: ${r.value}${r.secondary ? ` (${r.secondary})` : ""}${r.badge ? ` [${r.badge}]` : ""}`)
    .join("\n");

  const toolsStr =
    availableActions.length > 0
      ? availableActions
          .map((a) => `- tool="${a.tool}": ${a.title} (${a.description})`)
          .join("\n")
      : "- Hazırda avtomatik icra tələb edən baza xətası yoxdur.";

  const crossSummary =
    report.id === "executive"
      ? "\nDigər 5 Agentin Xülasəsi:\n" +
        allReports
          .filter((r) => r.id !== "executive")
          .map((r) => `- ${r.name} (${r.score}/100): ${r.summary}`)
          .join("\n")
      : "";

  return `Şirkət: ${businessName}
Agent: ${report.name} (Dövr: ${report.periodLabel}, Sağlamlıq Skoru: ${report.score}/100)
Xülasə: ${report.summary}

Əsas Göstəricilər:
${metricsStr}

Aşkarlanan Məqamlar:
${findingsStr}

Təfərrüat:
${breakdownStr || "Yoxdur"}${crossSummary}

Sistemdə İcra Edilə Bilən Həll Alətləri (yalnız bu adları istifadə et):
${toolsStr}`;
}

function safeParseJsonObject(raw: string): any | null {
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callDirectGemini(
  apiKey: string,
  systemInstruction: string,
  userPrompt: string
): Promise<{ text: string; model: string } | null> {
  const body = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: "user", parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature: 0.35,
      responseMimeType: "application/json",
    },
  };

  for (const model of GEMINI_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      let data: any = null;
      if (Capacitor.isNativePlatform()) {
        const res = await CapacitorHttp.request({
          url,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          data: body,
          connectTimeout: 15000,
          readTimeout: 30000,
        });
        data = typeof res.data === "string" ? safeParseJsonObject(res.data) : res.data;
        if (res.status < 200 || res.status >= 300) continue;
      } else {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) continue;
        data = await res.json();
      }

      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof text === "string" && text.trim()) {
        return { text, model };
      }
    } catch {
      // try next model
    }
  }
  return null;
}

async function callBackendAiAgent(
  systemInstruction: string,
  userPrompt: string
): Promise<{ text: string; model?: string } | null> {
  if (isNativeWithoutBackend()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(apiUrl("/api/gemini/ai-agent"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ systemInstruction, userPrompt }),
      signal: controller.signal,
    });
    const ct = res.headers.get("content-type") || "";
    if (!res.ok || !ct.includes("application/json")) return null;
    const data = await res.json();
    if (data?.success && data?.result) {
      return { text: data.result, model: data.model };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Deterministic smart local fallback when Gemini API key is not configured yet,
 * so the AI Agent ALWAYS produces real analysis AND actionable tool proposals.
 */
function buildSmartLocalFallback(
  report: AgentReport,
  availableActions: AgentActionProposal[],
  userQuestion?: string
): AiAgentAnalysisResponse {
  const criticals = report.findings.filter((f) => f.severity === "critical");
  const warnings = report.findings.filter((f) => f.severity === "warning");

  const rootCauses = [...criticals, ...warnings].slice(0, 4).map((f) => `${f.title} — ${f.detail}`);
  if (rootCauses.length === 0) {
    rootCauses.push("Bu bölmədə kritik struktur pozuntusu və ya maliyyə sızması aşkarlanmadı.");
  }

  const actionPlan = [
    ...availableActions.slice(0, 4).map((a, i) => `${i + 1}. [Avto-Həll] ${a.title} (${a.impactLabel})`),
    ...report.findings
      .filter((f) => f.recommendation)
      .slice(0, 3)
      .map((f) => `• ${f.recommendation}`),
  ];
  if (actionPlan.length === 0) {
    actionPlan.push("Mövcud stabilliyi qoruyun və gündəlik Telegram hesabatlarını izləməyə davam edin.");
  }

  // Filter recommended tools by user question intent if a question was asked
  let matchedTools = availableActions.map((a) => a.tool);
  if (userQuestion) {
    const q = userQuestion.toLowerCase();
    const specific: AgentToolName[] = [];
    if (/telegram|qrup|mesaj|sinxron/i.test(q)) specific.push("sync_unsynced_telegram_orders");
    if (/sıfır|0 azn|məbləğ|qiymət/i.test(q)) specific.push("fix_zero_amount_orders", "fix_negative_margin_prices");
    if (/kuryer|columba|təyin|depo/i.test(q)) specific.push("assign_unassigned_courier_orders", "transfer_stock_to_low_depot", "recalculate_courier_stats");
    if (/dublikat|təkrar|xərc|sil/i.test(q)) specific.push("remove_duplicate_expenses", "merge_duplicate_customers");
    if (/çatdırılma xərc|uzlaş/i.test(q)) specific.push("reconcile_delivery_expenses");
    if (/müştəri|vip|statistika|birləş/i.test(q)) specific.push("merge_duplicate_customers", "recalculate_customer_stats");
    if (/stok|anbar|tükən|artır|bərpa/i.test(q)) specific.push("restock_critical_products", "optimize_low_stock_thresholds");

    const availableSet = new Set(availableActions.map((a) => a.tool));
    const filtered = specific.filter((t) => availableSet.has(t));
    if (filtered.length > 0) {
      matchedTools = Array.from(new Set(filtered));
    }
  }

  const headline =
    criticals.length > 0
      ? `${criticals.length} kritik problem aşkarlandı — dərhal həll tələb edir`
      : warnings.length > 0
      ? `${warnings.length} optimallaşdırma məqamı tapıldı`
      : `${report.name}: bütün əsas göstəricilər stabildir`;

  const diagnosis = userQuestion
    ? `"${userQuestion}" sorğunuza əsasən ${report.name} canlı bazanı analiz etdi: ${report.summary}${availableActions.length > 0 ? ` Sistemdə dərhal icra edilə bilən ${availableActions.length} avtomatik həll hazırdır.` : ""}`
    : `${report.summary} Aşağıdakı həll addımlarını bir toxunuşla icra edərək problemləri aradan qaldıra bilərsiniz.`;

  return {
    mode: "smart_local",
    headline,
    diagnosis,
    rootCauses,
    actionPlan,
    recommendedToolNames: matchedTools.slice(0, 5),
    replyText: `${diagnosis}\n\n${rootCauses.map((r) => `• ${r}`).join("\n")}`,
  };
}

/**
 * Runs deep AI analysis or answers a user command for a specific specialized AI Agent.
 * Uses Gemini API (backend proxy OR direct REST via user's Gemini API key), with seamless smart-local fallback.
 */
export async function runAiAgentReasoning(params: {
  report: AgentReport;
  allReports: AgentReport[];
  availableActions: AgentActionProposal[];
  businessName: string;
  settingsGeminiKey?: string;
  userQuestion?: string;
  history?: AiAgentChatMessage[];
}): Promise<AiAgentAnalysisResponse> {
  const { report, allReports, availableActions, businessName, settingsGeminiKey, userQuestion, history } = params;
  const persona = AGENT_PERSONAS[report.id];
  const contextDump = buildAgentPromptContext(report, allReports, availableActions, businessName);

  const systemInstruction = `${persona}

QAYDALAR:
1. Yalnız təqdim olunan real baza məlumatlarına əsaslan. Uydurma rəqəm və ya sistemdə olmayan məhsul yazma.
2. Cavabı YALNIZ aşağıdakı strukturlu JSON formatında qaytar (Azərbaycan dilində):
{
  "headline": "1 qısa cümləlik əsas diaqnoz başlığı",
  "diagnosis": "2-4 cümləlik peşəkar, konkret rəqəmli təhlil və həll izahı",
  "rootCauses": ["Kök səbəb 1", "Kök səbəb 2"],
  "actionPlan": ["Konkret həll addımı 1", "Konkret həll addımı 2"],
  "recommendedToolNames": ["yalnız siyahıda olan icra aləti adları"]
}
3. Əgər istifadəçi problemi həll etməyi istəyirsə və uyğun icra aləti mövcuddursa, mütləq həmin alətin adını "recommendedToolNames" massivinə daxil et!

CANLI BAZA KONTEKSTİ:
${contextDump}`;

  const historySnippet =
    history && history.length > 0
      ? "\nSon söhbət tarixçəsi:\n" +
        history
          .slice(-4)
          .map((m) => `${m.role === "user" ? "İstifadəçi" : "Agent"}: ${m.text}`)
          .join("\n") +
        "\n"
      : "";

  const userPrompt = userQuestion
    ? `${historySnippet}İstifadəçi sorğusu/əmri: "${userQuestion}"\nBu sorğunu canlı məlumatlara əsasən dərin analiz et, konkret həll yolunu göstər və uyğun avtomatik icra alətlərini seç.`
    : `Bu bölmə üzrə tam dərin AI auditi apar: əsas riskləri, kök səbəbləri, prioritet həll planını və dərhal icra edilməli avtomatik alətləri müəyyənləşdir.`;

  const validToolSet = new Set(availableActions.map((a) => a.tool));
  const parseResponse = (
    rawText: string,
    mode: AiAgentAnalysisResponse["mode"],
    modelUsed?: string
  ): AiAgentAnalysisResponse | null => {
    const parsed = safeParseJsonObject(rawText);
    if (!parsed || typeof parsed !== "object") return null;
    const recTools: AgentToolName[] = Array.isArray(parsed.recommendedToolNames)
      ? parsed.recommendedToolNames.filter((t: any): t is AgentToolName => validToolSet.has(t))
      : [];
    const diagnosis = String(parsed.diagnosis || "").trim();
    if (!diagnosis) return null;
    const rootCauses = Array.isArray(parsed.rootCauses) ? parsed.rootCauses.map(String).slice(0, 6) : [];
    const actionPlan = Array.isArray(parsed.actionPlan) ? parsed.actionPlan.map(String).slice(0, 6) : [];
    return {
      mode,
      modelUsed,
      headline: String(parsed.headline || report.name),
      diagnosis,
      rootCauses,
      actionPlan,
      recommendedToolNames: recTools,
      replyText: diagnosis,
    };
  };

  // 1. Try Express backend proxy first if connected
  const backendRes = await callBackendAiAgent(systemInstruction, userPrompt);
  if (backendRes) {
    const parsed = parseResponse(backendRes.text, "gemini_backend", backendRes.model);
    if (parsed) return parsed;
  }

  // 2. Try Direct Gemini API using user's configured Gemini API Key (Firestore settings or localStorage)
  const apiKey = (settingsGeminiKey || "").trim() || getLocalGeminiApiKey();
  if (apiKey) {
    const directRes = await callDirectGemini(apiKey, systemInstruction, userPrompt);
    if (directRes) {
      const parsed = parseResponse(directRes.text, "gemini_direct", directRes.model);
      if (parsed) return parsed;
    }
  }

  // 3. Smart local analytical fallback (works 100% offline/keyless + keeps all auto-fix tools active!)
  return buildSmartLocalFallback(report, availableActions, userQuestion);
}
