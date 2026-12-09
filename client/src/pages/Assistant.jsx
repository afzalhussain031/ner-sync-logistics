import { useEffect, useRef, useState } from 'react';
import { OfflineError, post } from '../api.js';
import { useApp } from '../App.jsx';

const ROLE_PROMPTS = {
  driver: [
    'Are there any landslides on my route?',
    'What is the estimated duration of my shipments?',
    'What should I do if caught in heavy rain?',
    'Are there any active emergency alerts?',
  ],
  fleet: [
    'Which shipments are currently delayed or blocked?',
    'Are there active emergencies or breakdown alerts?',
    'Which mountain highways have severe hazards?',
    'Show me the highest weather-risk cities today',
  ],
  msme: [
    'What is the ETA of my consignments?',
    'Are there any road hazards affecting my goods?',
    'Is there rain or flood risk on the Guwahati corridor?',
  ],
  admin: [
    'Summarize regional freight flow and active hazards',
    'Which road corridors are closed due to landslides?',
    'List all active emergency distress calls',
    'What are the weather risks across all state hubs?',
  ],
};

export default function Assistant() {
  const { user } = useApp();
  const [msgs, setMsgs] = useState([
    { who: 'ai', text: `Hello ${user.name}! Ask me about shipment status, routes, estimated durations, weather readings and reported alerts. Include a reference such as NER-1001 to select one shipment, then ask follow-up questions about it.` }
  ]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [context, setContext] = useState({ shipmentRef: null, intent: null });
  const end = useRef(null);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs]);

  const ideas = ROLE_PROMPTS[user.role] || ROLE_PROMPTS.fleet;

  async function ask(text) {
    if (!text.trim() || busy) return;
    setMsgs((m) => [...m, { who: 'me', text }]);
    setQ('');
    setBusy(true);
    try {
      const r = await post('/ai/chat', { question: text, context });
      setContext(r.context || { shipmentRef: null, intent: null });
      setMsgs((m) => [...m, { who: 'ai', text: r.answer, src: r.source }]);
    } catch (e) {
      setMsgs((m) => [...m, {
        who: 'ai',
        text: e instanceof OfflineError
          ? 'The helper needs a connection to the local server. Reconnect to ask a question; cached routes and offline recording remain available.'
          : e.message
      }]);
    } finally {
      setBusy(false);
    }
  }

  function clearHistory() {
    setContext({ shipmentRef: null, intent: null });
    setMsgs([
      { who: 'ai', text: `Chat cleared. Ready for your next query, ${user.name}.` }
    ]);
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.5rem' }}>
        <div>
          <h1>Logistics Assistant</h1>
          <p style={{ margin: 0 }}><small>Ask about shipment status, reported hazards, weather and alerts. Presentation mode uses the built-in helper.</small></p>
        </div>
        <button disabled={busy} className="ghost small" onClick={clearHistory}>
          🗑 Clear Chat
        </button>
      </div>

      <div className="card">
        <div className="note"><b>Built-in helper available</b> · Ask about a reference such as NER-1001, then follow up with “What is its duration?” or “What about its route?”. {context.shipmentRef && <span className="pill blue">Selected: {context.shipmentRef}</span>}<small style={{display:'block'}}>Follow-up selection lasts while this page is open. Clear Chat resets it. Questions read current server data.</small></div>
        <div className="chat">
          {msgs.map((m, i) => (
            <div key={i} className={'msg ' + m.who}>
              {m.text}
              {m.src === 'fallback' && (
                <small style={{ display: 'block', marginTop: '0.35rem', opacity: 0.75 }}>
                  Built-in logistics helper · based on available application data
                </small>
              )}
            </div>
          ))}
          {busy && <div className="msg ai" role="status">Checking current shipment and alert data…</div>}
          <div ref={end} />
        </div>

        <div style={{ marginBottom: '0.75rem' }}>
          <small style={{ fontWeight: 700, textTransform: 'uppercase', color: 'var(--mute)' }}>Suggested Inquiries:</small>
          <div className="demo" style={{ marginTop: '0.35rem' }}>
            {ideas.map((idea) => (
              <button key={idea} disabled={busy} type="button" onClick={() => ask(idea)}>
                💬 {idea}
              </button>
            ))}
          </div>
        </div>

        <div className="row">
          <input
            aria-label="Ask the logistics assistant"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ask(q)}
            placeholder="Ask about road conditions, shipments, rerouting or emergency alerts…"
            disabled={busy}
          />
          <button style={{ flex: '0 0 auto' }} onClick={() => ask(q)} disabled={busy || !q.trim()}>
            Send Message
          </button>
        </div>
      </div>
    </>
  );
}
