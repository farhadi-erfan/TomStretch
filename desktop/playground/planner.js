// Asks an AI (OpenAI, or Gemini when there's no OpenAI key) to look at the
// drawing and plan Tom's interaction with it: how the drawing splits into
// moving parts, new moves for Tom and for the object (keyframed poses in
// morshed's pose format), and a short script that strings them together.
// The reply is constrained to a JSON schema and then checked and clamped
// here, so a bad plan can't break the build.
'use strict';

const OPENAI_URL = 'https://api.openai.com/v1/responses';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_OPENAI = 'gpt-6.2-sol';
const DEFAULT_GEMINI = 'gemini-4-hydrogen';

const MOUTHS = ['smile', 'flat', 'wavy', 'open', 'pant'];
const EASES = ['inout', 'linear', 'in', 'out', 'hold'];
const TOM_CHANNELS = ['rot', 'x', 'y', 'sx', 'sy'];
const OBJ_CHANNELS = ['rot', 'x', 'y', 'sx', 'sy', 'opacity'];
const ACTIONS = ['goto', 'play', 'face', 'say', 'wait', 'fly', 'roll', 'hop'];

// Tom's moving parts, for the prompt and for checking the plan.
const TOM_PARTS = {
  front: {
    rig: 'whole body, pivot at the feet (use for squash/stretch: sx, sy; hops: y)',
    torso: 'body, pivot at the hips',
    head: 'head, pivot at the neck',
    earL: 'left ear (screen left)', earR: 'right ear',
    eyes: 'both eyes (sy 0.1 = closed / blink)',
    browL: 'left brow', browR: 'right brow',
    armL: 'left arm at the shoulder: positive rot swings it OUT and UP (90 = straight out, 160 = overhead)',
    armR: 'right arm at the shoulder: NEGATIVE rot swings it out and up (-90 out, -160 overhead)',
    foreL: 'left forearm at the elbow (same sign as armL bends it upward)',
    foreR: 'right forearm at the elbow (same sign as armR)',
    legL: 'left leg at the hip (positive = out to the side)', legR: 'right leg at the hip (negative = out)',
    shinL: 'left shin at the knee', shinR: 'right shin at the knee',
    tail: 'tail at its base',
  },
  side: {
    sRig: 'whole body, pivot at the feet (sx, sy squash; y hops; rot leans)',
    sTorso: 'body at the hips (positive rot leans forward)',
    sHead: 'head at the neck',
    sTail: 'tail',
    sArmN: 'near arm at the shoulder: NEGATIVE rot swings it forward/up (-90 straight forward, -160 up)',
    sArmF: 'far arm (same as sArmN, drawn behind the body)',
    sForeN: 'near forearm at the elbow', sForeF: 'far forearm',
    sLegN: 'near leg at the hip: NEGATIVE rot swings the foot FORWARD (a kick is about -70), positive swings it back',
    sLegF: 'far leg (same as sLegN)',
    sShinN: 'near shin at the knee: positive bends the knee back', sShinF: 'far shin',
    sEyes: 'eye (sy for blinks)',
  },
};

// Two of Tom's existing moves, as calibration for the numbers.
const EXAMPLES = `Existing moves, for scale (60 frames a second; t runs 0..1 over the move):
- "pounce" (side view, held): sRig sx 1.1 sy 0.93; sTorso rot 30; sHead rot -16; sArmN rot -128; sArmF rot -108; sLegN rot 48; sLegF rot 68; sShinN rot 16.
- "cheer" (front view, 25 frames, loop): rig y keys [0:0, 0.5:-9, 1:0], sx [0:1.06, 0.5:0.96, 1:1.06], sy [0:0.92, 0.5:1.06, 1:0.92]; armL rot 160; armR rot -160.
- "walk" (side, 50 frames, loop): sLegN rot keys [0:24, 0.5:-24, 1:24], sLegF the opposite; sArmN rot [0:-22, 0.5:22, 1:-22].
Offsets (x, y) are in rig units: Tom is about 124 units tall; y is negative upward.`;

function schema() {
  const keys = { type: 'array', items: { type: 'object', properties: { t: { type: 'number' }, v: { type: 'number' }, ease: { type: 'string', enum: EASES } }, required: ['t', 'v', 'ease'], additionalProperties: false } };
  const channel = (enumParts) => ({
    type: 'object',
    properties: { part: { type: 'string' }, channel: { type: 'string', enum: enumParts }, keys },
    required: ['part', 'channel', 'keys'],
    additionalProperties: false,
  });
  return {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'One short sentence: what Tom does with the object.' },
      object: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: 'What the drawing is, in a word or two.' },
          size: { type: 'number', description: "The object's longest side, in Tom heights (a football about 0.3, a chair 0.7)." },
          parts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                strokes: { type: 'array', items: { type: 'integer' } },
                pivot_x: { type: 'number', description: 'Pivot in note pixels.' },
                pivot_y: { type: 'number' },
                parent: { type: 'string', description: 'Parent part name, or "" for a top-level part.' },
              },
              required: ['name', 'strokes', 'pivot_x', 'pivot_y', 'parent'],
              additionalProperties: false,
            },
          },
        },
        required: ['kind', 'size', 'parts'],
        additionalProperties: false,
      },
      tom_states: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            view: { type: 'string', enum: ['front', 'side'] },
            mouth: { type: 'string', enum: MOUTHS },
            frames: { type: 'integer' },
            loop: { type: 'boolean' },
            channels: { type: 'array', items: channel(TOM_CHANNELS) },
          },
          required: ['name', 'view', 'mouth', 'frames', 'loop', 'channels'],
          additionalProperties: false,
        },
      },
      object_states: {
        type: 'array',
        items: {
          type: 'object',
          properties: { name: { type: 'string' }, frames: { type: 'integer' }, loop: { type: 'boolean' }, channels: { type: 'array', items: channel(OBJ_CHANNELS) } },
          required: ['name', 'frames', 'loop', 'channels'],
          additionalProperties: false,
        },
      },
      script: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            actor: { type: 'string', enum: ['tom', 'object'] },
            action: { type: 'string', enum: ACTIONS },
            state: { type: 'string' },
            ms: { type: 'integer' },
            side: { type: 'string', enum: ['left', 'right', 'toward', 'away', 'none'] },
            dx: { type: 'number' },
            height: { type: 'number' },
            spin: { type: 'number' },
            text: { type: 'string' },
            parallel: { type: 'boolean' },
          },
          required: ['actor', 'action', 'state', 'ms', 'side', 'dx', 'height', 'spin', 'text', 'parallel'],
          additionalProperties: false,
        },
      },
    },
    required: ['summary', 'object', 'tom_states', 'object_states', 'script'],
    additionalProperties: false,
  };
}

function prompt(drawing, baseStates) {
  const strokes = drawing.strokes.map((s, i) => {
    const xs = s.points.map((p) => p[0]);
    const ys = s.points.map((p) => p[1]);
    const r = (v) => Math.round(v);
    return `${i}: ${s.fill ? 'filled shape' : 'line'} ${s.color}, width ${s.width}, box x ${r(Math.min(...xs))}-${r(Math.max(...xs))} y ${r(Math.min(...ys))}-${r(Math.max(...ys))}`;
  });
  const parts = (view) => Object.entries(TOM_PARTS[view]).map(([k, v]) => `  ${k}: ${v}`).join('\n');
  return `You are the animation director for Tom, a cartoon cat who lives on the user's desktop. The user just drew something on a sticky note (image attached, ${drawing.size[0]} x ${drawing.size[1]} pixels, y down). Tom should play with it in a short, funny, physical way that suits the object: kick a ball, sit on a chair, sniff a flower, bounce on a trampoline, strum a guitar, chase a mouse toy.

${drawing.title ? `Title: ${drawing.title}\n` : ''}${drawing.description ? `Description: ${drawing.description}\n` : ''}
The drawing's strokes (index: kind, colour, width, bounds in note pixels):
${strokes.join('\n')}

Plan four things.

1. object: what it is, its size, and how its strokes group into moving parts. Each part lists its stroke indices, a pivot (in note pixels) and its parent part ("" for top level). Use one part for a rigid thing (a ball); split only where something should move on its own (a wheel, a lid, a flower head). Every stroke should belong to a part.

2. tom_states: 1 to 3 NEW moves for Tom that the interaction needs and his existing moves don't cover (a kick, a sit, a hug, a sniff). Each move is either a front-view or a side-view pose; the side view faces the way he's heading (the app mirrors it). Give each a short lowercase name, a mouth, a length in frames (60 a second; 20-90 for an action), loop false for a one-off action or true for a held/repeating one, and channels: keyframes for one property (rot in degrees clockwise, x/y offset in rig units, sx/sy scale) of one part, with t from 0 to 1. Parts you don't mention stay at rest. Keep it readable and cartoony; a wind-up then a fast release reads well.
Front-view parts:
${parts('front')}
Side-view parts:
${parts('side')}
${EXAMPLES}

3. object_states: the object's own moves, if any (squash on impact, a wobble, a lid opening). Channels use the object's part names, or "rig" for the whole object (pivot at its bottom centre). Squash and stretch: sx/sy. Always include one named "idle" (it may have no channels).

4. script: the interaction, step by step, about 3-8 seconds, played twice in a row (so end in a state it can start from again: e.g. Tom walks back to the object). Steps run one after another; set parallel true to start a step together with the previous one.
- tom goto: run up to the object; side "left" or "right" of it (or "toward" = whichever side he's on). He ends facing the object.
- tom play: one of his moves for ms milliseconds (0 = the move's own length). Existing moves you can use: ${baseStates.join(', ')}; or one of your new ones.
- tom face: side "toward" or "away" from the object, or "left"/"right".
- tom say: hold up a sign with text (2-4 words) for ms.
- object play: one of its moves for ms.
- object fly: launch it through the air: dx = horizontal distance in Tom heights (positive = away from Tom), height = arc height in Tom heights, spin = degrees of spin over the flight, ms = flight time. It lands on the floor.
- object roll: roll along the floor by dx Tom heights over ms (spin is worked out if 0).
- object hop: a small jump in place, height in Tom heights, over ms.
- wait: ms.
Fill unused fields with "" / 0 / "none" / false.`;
}

async function http(url, headers, body, keys, redact) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try {
      const j = JSON.parse(text);
      msg = (j.error && (j.error.message || j.error.status)) || text;
    } catch (e) {
      /* not JSON */
    }
    throw new Error(`${res.status}: ${redact(String(msg).slice(0, 400), keys)}`);
  }
  return JSON.parse(text);
}

async function askOpenAI(keys, redact, text, png) {
  const model = keys.TOMSTRETCH_OPENAI_MODEL || DEFAULT_OPENAI;
  const body = {
    model,
    input: [{ role: 'user', content: [{ type: 'input_text', text }, { type: 'input_image', image_url: `data:image/png;base64,${png}` }] }],
    text: { format: { type: 'json_schema', name: 'tom_interaction', schema: schema(), strict: true } },
  };
  const r = await http(OPENAI_URL, { Authorization: `Bearer ${keys.OPENAI_API_KEY}` }, body, keys, redact);
  if (r.status === 'incomplete') throw new Error(`OpenAI stopped early (${(r.incomplete_details && r.incomplete_details.reason) || 'incomplete'})`);
  for (const item of r.output || []) {
    if (item.type !== 'message') continue;
    for (const part of item.content || []) {
      if (part.type === 'refusal') throw new Error(`OpenAI declined: ${part.refusal}`);
      if (part.type === 'output_text') return { plan: JSON.parse(part.text), model };
    }
  }
  throw new Error('OpenAI returned no plan');
}

async function askGemini(keys, redact, text, png) {
  const model = keys.TOMSTRETCH_GEMINI_MODEL || DEFAULT_GEMINI;
  const body = {
    model,
    input: [{ type: 'text', text }, { type: 'image', data: png, mime_type: 'image/png' }],
    response_format: { type: 'text', mime_type: 'application/json', schema: schema() },
  };
  const r = await http(GEMINI_URL, { 'x-goog-api-key': keys.GEMINI_API_KEY, 'Api-Revision': '2026-05-20' }, body, keys, redact);
  // The JSON text: output_text if present, else the last text in the outputs/steps.
  const found = [];
  const walk = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v.output_text === 'string') found.push(v.output_text);
    if (v.type === 'text' && typeof v.text === 'string') found.push(v.text);
    for (const k of Object.keys(v)) if (k !== 'input') walk(v[k]);
  };
  walk(r);
  const json = found.reverse().find((t) => t.trim().startsWith('{'));
  if (!json) throw new Error(`Gemini returned no plan (response keys: ${Object.keys(r).join(', ')})`);
  return { plan: JSON.parse(json), model };
}

// ---- checking the plan ----------------------------------------------------------

const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
const LIMITS = { rot: [-400, 400], x: [-150, 150], y: [-200, 150], sx: [0.2, 3], sy: [0.2, 3], opacity: [0, 1] };

function cleanChannels(list, parts, allowed) {
  const out = {};
  for (const c of list || []) {
    // Object part names were made safe for Rive (letters and digits only).
    const part = parts.includes(c.part) ? c.part : String(c.part || '').replace(/[^a-zA-Z0-9]/g, '');
    if (!parts.includes(part) || !allowed.includes(c.channel)) continue;
    const [lo, hi] = LIMITS[c.channel];
    const keys = (c.keys || [])
      .map((k) => ({ t: num(k.t, 0, 1, 0), v: num(k.v, lo, hi, c.channel.startsWith('s') || c.channel === 'opacity' ? 1 : 0), ease: EASES.includes(k.ease) ? k.ease : 'inout' }))
      .sort((a, b) => a.t - b.t);
    if (!keys.length) continue;
    if (keys[0].t > 0) keys.unshift({ ...keys[0], t: 0 });
    if (keys[keys.length - 1].t < 1) keys.push({ ...keys[keys.length - 1], t: 1 });
    (out[part] = out[part] || {})[c.channel] = keys.length === 2 && keys[0].v === keys[1].v ? keys[0].v : keys;
  }
  return out;
}

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'move';

// -> {summary, object, tom_states: [{name, view, mouth, frames, loop, parts}],
//     object_states: [{name, frames, loop, parts}], script}
// Tom's new states get names unique to this drawing (pg-<id>-<name>).
function normalize(raw, id, baseStates, objectParts) {
  const tomParts = { front: Object.keys(TOM_PARTS.front), side: Object.keys(TOM_PARTS.side) };
  const rename = {};
  const tom = [];
  for (const st of (raw.tom_states || []).slice(0, 4)) {
    const view = st.view === 'side' ? 'side' : 'front';
    let name = `pg-${id}-${slug(st.name)}`;
    while (tom.some((t) => t.name === name)) name += 'x';
    rename[st.name] = name;
    tom.push({
      name,
      view,
      mouth: MOUTHS.includes(st.mouth) ? st.mouth : 'smile',
      frames: Math.round(num(st.frames, 6, 600, 40)),
      loop: !!st.loop,
      parts: cleanChannels(st.channels, tomParts[view], TOM_CHANNELS),
    });
  }
  const objStates = [];
  for (const st of (raw.object_states || []).slice(0, 6)) {
    const name = slug(st.name);
    if (objStates.some((o) => o.name === name)) continue;
    objStates.push({ name, frames: Math.round(num(st.frames, 6, 600, 30)), loop: !!st.loop, parts: cleanChannels(st.channels, objectParts, OBJ_CHANNELS) });
  }
  if (!objStates.some((o) => o.name === 'idle')) objStates.unshift({ name: 'idle', frames: 60, loop: true, parts: {} });
  const objNames = objStates.map((o) => o.name);
  const tomNames = new Set([...baseStates, ...tom.map((t) => t.name)]);
  const script = [];
  for (const s of (raw.script || []).slice(0, 24)) {
    if (!ACTIONS.includes(s.action)) continue;
    const step = {
      actor: s.actor === 'object' ? 'object' : 'tom',
      action: s.action,
      state: '',
      ms: Math.round(num(s.ms, 0, 8000, 0)),
      side: ['left', 'right', 'toward', 'away'].includes(s.side) ? s.side : 'none',
      dx: num(s.dx, -6, 6, 0),
      height: num(s.height, 0, 3, 0),
      spin: num(s.spin, -2160, 2160, 0),
      text: String(s.text || '').slice(0, 40),
      parallel: !!s.parallel && script.length > 0,
    };
    if (step.action === 'play') {
      const want = rename[s.state] || slug(s.state);
      if (step.actor === 'tom') step.state = tomNames.has(rename[s.state] || s.state) ? rename[s.state] || s.state : null;
      else step.state = objNames.includes(want) ? want : null;
      if (!step.state) continue;
    }
    script.push(step);
  }
  if (!script.some((s) => s.actor === 'tom' && s.action === 'goto')) script.unshift({ actor: 'tom', action: 'goto', state: '', ms: 0, side: 'toward', dx: 0, height: 0, spin: 0, text: '', parallel: false });
  return {
    summary: String(raw.summary || '').slice(0, 120),
    object: { kind: String((raw.object && raw.object.kind) || 'thing').slice(0, 40), size: num(raw.object && raw.object.size, 0.08, 2.5, 0.35), parts: (raw.object && raw.object.parts) || [] },
    tom_states: tom,
    object_states: objStates,
    script,
  };
}

// The whole planning step. -> {raw, model, provider}
async function plan({ drawing, png, keys, provider, redact, baseStates }) {
  const text = prompt(drawing, baseStates);
  const ask = provider === 'gemini' ? askGemini : askOpenAI;
  const r = await ask(keys, redact, text, png);
  return { raw: r.plan, model: r.model, provider };
}

module.exports = { plan, normalize, schema, prompt, TOM_PARTS };
