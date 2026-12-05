import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answerBuiltIn } from './assistant-rules.js';
import { askAssistant } from './ai.js';

const route = { path: ['GAU','SHL','SLC'], edgeIds: ['GAU-SHL','SHL-SLC'], km: 370, etaMinutes: 576, confidence: .91, maxRisk: 0 };
const data = {
  user: { name:'Test driver', role:'driver' },
  shipments: [
    { _id:'s1', ref:'NER-1001', status:'in_transit', origin:'GAU', destination:'SLC', cargo:'Tea', route },
    { _id:'s2', ref:'NER-1002', status:'delivered', origin:'GAU', destination:'ITA', cargo:'Seeds', route:{...route,path:['GAU','TEZ','ITA'],edgeIds:['GAU-TEZ','ITA-TEZ']} },
    { _id:'s3', ref:'NER-1003', status:'cancelled', origin:'SIL', destination:'GTK', cargo:'Cloth', route },
    { _id:'s4', ref:'NER-1004', status:'assigned', origin:'SIL', destination:'GTK', cargo:'Rice', route:{...route,path:['SIL','GTK'],edgeIds:['GTK-SIL'],blocked:true} },
  ],
  hazards:[{edgeId:'GAU-SHL',type:'landslide',severity:5,resolved:false}, {edgeId:'DMP-KOH',type:'road damage',severity:2,resolved:false}],
  emergencies:[{shipmentId:'s1',type:'breakdown',message:'Engine stalled',reportedBy:'Rahul',resolved:false}],
  weather:{source:'Demo weather (controlled conditions)',nodes:{GAU:{name:'Guwahati',risk:.1,precipitation:1,simulated:true},SHL:{name:'Shillong',risk:.8,precipitation:8,simulated:true},KOH:{name:'Kohima',risk:.9,precipitation:9,simulated:true}}}
};
let checks = 0;
const ask = (question, conversation, override = {}) => answerBuiltIn({...data,...override,question,conversation});
const check = (q, pattern, conversation, override) => { const r=ask(q,conversation,override); assert.match(r.answer,pattern,q); checks++; return r; };

check('Are there any landslides on my route?', /Guwahati – Shillong: landslide/);
check('What is the estimated duration of my shipments?', /9h 36m/);
check('What should I do if caught in heavy rain?', /reduce speed/);
check('Are there any active emergency alerts?', /Engine stalled/);
const affected = check('Which shipments are currently delayed or blocked?', /NER-1004: BLOCKED/);
assert.match(affected.answer,/NER-1001/); assert.doesNotMatch(affected.answer,/NER-1002/);
check('Are there active emergencies or breakdown alerts?', /Engine stalled/);
const severe = check('Which mountain highways have severe hazards?', /severity 5/);
assert.doesNotMatch(severe.answer,/road damage/);
const highest = check('Show me the highest weather-risk cities today', /Weather source: Demo/);
assert(highest.answer.indexOf('Kohima:') < highest.answer.indexOf('Shillong:'));
check('What is the ETA of my consignments?', /9h 36m/);
const mine = check('Are there any road hazards affecting my goods?', /Guwahati – Shillong/);
assert.doesNotMatch(mine.answer,/Dimapur/);
const city = check('Is there rain or flood risk on the Guwahati corridor?', /Guwahati: risk 10%/);
assert.doesNotMatch(city.answer,/Kohima:/);
check('Summarize regional freight flow and active hazards', /4 shipment\(s\)/);
check('Which road corridors are closed due to landslides?', /road blocked/);
check('List all active emergency distress calls', /Engine stalled/);
check('What are the weather risks across all state hubs?', /Kohima: risk 90%/);

const first = check('Status of ner 1001', /NER-1001: IN TRANSIT/);
assert.equal(first.context.shipmentRef,'NER-1001'); assert.doesNotMatch(first.answer,/NER-1002/);
const next = check('What is its duration?', /9h 36m/, first.context);
check('What about its route?', /Guwahati → Shillong → Silchar/, next.context);
check('And its confidence?', /91%/, next.context);
check('Are there hazards on its route?', /Guwahati – Shillong/, first.context);
check('What about its weather?', /Shillong: risk 80%/, first.context);
check('Any emergency for NER-1002?', /No active emergency/);
check('When will NER-1002 arrive?', /already delivered/);
check('ETA of NER-1003', /cancelled/);
check('Duration of NER-1004', /arrival estimate is unavailable/);
check('Can you help me understand my shipment?', /NER-1001: IN TRANSIT/);
const unknown = check('Status of NER-9999', /allowed to view/);
assert.equal(unknown.context.shipmentRef,null);
check('What is its duration?', /Which shipment do you mean/);
check('What is its duration?', /allowed to view/, {shipmentRef:'NER-9999',intent:'eta'});
check('Weather risk?', /Weather data is unavailable/, null, {weather:{source:'unavailable (using clear-weather defaults)',nodes:data.weather.nodes}});
check('Show shipment status', /no visible shipments/, null, {shipments:[]});
check('Are there hazards on my route?', /no active shipment route/, null, {shipments:[]});
check('Show NER-1001 and NER-1002', /one shipment reference/);
check('What is its status?', /Which shipment/, {intent:'status'});
const naturalRef = check('Where is the shipment 1001?', /NER-1001: no recorded GPS/);
assert.equal(naturalRef.context.shipmentRef,'NER-1001');
check('And its location?', /last recorded GPS 26.1000, 91.7000/, naturalRef.context, {shipments:[{...data.shipments[0],lastLocation:{lat:26.1,lng:91.7,ts:1000}}]});
check('Where is consignment #1002?', /delivered at Itanagar/);
const outside = {...data.shipments[0],ref:'NER-1020'};
check('Status of NER-1020', /NER-1020/, null, {shipments:[...data.shipments,...Array.from({length:12},(_,i)=>({...outside,ref:'NER-'+(1100+i)})),outside]});

// Keep the actual UI prompt list covered, including additions in future changes.
const ui = fs.readFileSync(new URL('../../client/src/pages/Assistant.jsx',import.meta.url),'utf8');
const promptBlock = ui.slice(ui.indexOf('const ROLE_PROMPTS'),ui.indexOf('export default'));
for (const match of promptBlock.matchAll(/'([^']+\?)'|'(Summarize[^']+)'|'(Show me[^']+)'|'(List all[^']+)'/g)) {
  const q=match[1]||match[2]||match[3]||match[4];
  assert(ask(q).context.intent, 'Unrecognized suggested prompt: '+q); checks++;
}
const oldKey = process.env.GROQ_API_KEY;
process.env.GROQ_API_KEY = '';
const wrapped = await askAssistant({...data,question:'What is its duration?',conversation:first.context});
assert.match(wrapped.answer,/9h 36m/); assert.equal(wrapped.source,'fallback'); assert.equal(wrapped.context.shipmentRef,'NER-1001'); checks++;
if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY=oldKey;
console.log(`All ${checks} built-in assistant checks passed (suggested prompts, follow-ups, scope, missing data and statuses).`);
