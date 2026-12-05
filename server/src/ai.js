// Groq-powered assistant (OpenAI-compatible API). Falls back to a rule-based helper
// when GROQ_API_KEY is not set, so the feature always works.
import { NODES } from './graph.js';
import { answerBuiltIn } from './assistant-rules.js';

export async function askAssistant({ question, user, shipments, hazards, emergencies = [], weather, conversation = {} }) {
  const builtIn = answerBuiltIn({ question, user, shipments, hazards, emergencies, weather, conversation });
  const context = {
    user: { name: user.name, role: user.role },
    shipments: shipments.slice(0, 10).map((s) => ({
      ref: s.ref, status: s.status, from: NODES[s.origin]?.name, to: NODES[s.destination]?.name,
      cargo: s.cargo, route: s.route?.path?.map((p) => NODES[p].name).join(' > '),
      etaMinutes: s.route?.etaMinutes, confidence: s.route?.confidence,
    })),
    activeHazards: hazards.map((h) => ({ road: h.edgeId, type: h.type, severity: h.severity, note: h.note })),
    activeEmergencies: emergencies.map((e) => ({ type: e.type, message: e.message, reportedBy: e.reportedBy, phone: e.phone })),
    weatherRisk: Object.fromEntries(
      Object.values(weather.nodes).filter((n) => n.risk > 0.2).map((n) => [n.name, n.risk])
    ),
  };
  const key = process.env.GROQ_API_KEY?.trim();
  if (key) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({
          model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
          temperature: 0.3,
          max_tokens: 500,
          messages: [
            {
              role: 'system',
              content: 'You are the NER-Sync Logistics assistant for freight in India\'s North Eastern Region. ' +
                'Answer briefly and practically using the JSON context. Advise on hazards, reroutes, ETAs, emergencies and ' +
                'safety. If data is missing, say so instead of guessing.\nCONTEXT: ' + JSON.stringify(context),
            },
            { role: 'user', content: question },
          ],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error('Groq HTTP ' + res.status);
      const json = await res.json();
      return { answer: json.choices?.[0]?.message?.content?.trim() || 'No answer returned.', source: 'groq', context: builtIn.context };
    } catch (e) {
      return { answer: builtIn.answer + `\n\n(AI service unavailable: ${e.message})`, source: 'fallback', context: builtIn.context };
    }
  }
  return { answer: builtIn.answer, source: 'fallback', context: builtIn.context };
}
