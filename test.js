// Runs the Code steps and key expressions inside workflow.json on sample data with mocked API answers. Run: npm test
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DateTime } = require('luxon');
const L = require('./logic');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const load = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'workflow.json'), 'utf8'));
const $now = DateTime.fromISO('2026-12-21T09:00:00', { zone: 'America/New_York' }); // a Monday
const answer = (data) => ({ json: { type: 'message', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(data) }] } });
const apiError = { json: { error: { message: 'overloaded' } } };

function checkWiring(wf) {
  const names = new Set(wf.nodes.map((n) => n.name));
  assert.equal(names.size, wf.nodes.length, wf.name + ': duplicate node names');
  for (const [from, c] of Object.entries(wf.connections)) {
    assert.ok(names.has(from), wf.name + ': unknown source ' + from);
    c.main.flat().forEach((t) => assert.ok(names.has(t.node), wf.name + ': unknown target ' + t.node));
  }
  wf.nodes.filter((n) => n.type.endsWith('.code')).forEach((n) => new AsyncFunction('$', '$input', '$json', '$now', n.parameters.jsCode));
  assert.equal(new Set(wf.nodes.map((n) => n.id)).size, wf.nodes.length, wf.name + ': duplicate node ids');
  wf.nodes.filter((n) => n.type.endsWith('.httpRequest') && n.parameters.authentication).forEach((n) => assert.ok(n.credentials, n.name + ' has no credential'));
  assert.ok(!/demo/i.test(wf.name), 'workflow name must not say demo');
  assert.equal(wf.active, false);
}

async function run(wf, name, input, ctx, pairs = {}) {
  const n = wf.nodes.find((x) => x.name === name);
  assert.ok(n, 'no node ' + name);
  const fn = new AsyncFunction('$', '$input', '$json', '$now', n.parameters.jsCode);
  const self = { helpers: { getBinaryDataBuffer: async (i, key) => Buffer.from(input[i].binary[key].data, 'base64') } };
  const accessor = (i) => (node) => {
    const out = ctx[node];
    const pick = (k) => (pairs[node] ? pairs[node][k] : (out || [])[k]);
    return { all: () => out || [], first: () => (out || [])[0], isExecuted: !!out, item: pick(i), itemMatching: pick };
  };
  const $input = { all: () => input, first: () => input[0] };
  let out;
  if (n.parameters.mode === 'runOnceForEachItem') {
    out = [];
    for (let i = 0; i < input.length; i++) out.push(await fn.call(self, accessor(i), $input, input[i].json, $now));
  } else {
    out = await fn.call(self, accessor(0), $input, undefined, $now);
  }
  ctx[name] = out;
  return out;
}

function expr(wf, name, key, item, ctx, i = 0) {
  const n = wf.nodes.find((x) => x.name === name);
  const raw = key.split('.').reduce((o, k) => o[k], n.parameters);
  assert.ok(raw.startsWith('='), name + '.' + key + ' is not an expression');
  const $ = (node) => ({ first: () => ctx[node][0], all: () => ctx[node], item: ctx[node][i], isExecuted: !!ctx[node] });
  return raw.slice(1).replace(/\{\{([\s\S]+?)\}\}/g, (_, js) => {
    const v = new Function('$', '$json', '$now', 'return (' + js + ');')($, item.json, $now);
    return typeof v === 'string' ? v : JSON.stringify(v);
  });
}
const J = (o) => ({ json: o });

let passed = 0;
const test = async (title, fn) => { await fn(); passed++; console.log('ok  ' + title); };

(async () => {
  const wf = load();
  checkWiring(wf);
  const ctx = {};
  const inv = (id, num, contact, due, amount, extra = {}) => Object.assign({ InvoiceID: id, InvoiceNumber: num, Type: 'ACCREC', Status: 'AUTHORISED', Reference: 'PO-' + num.slice(-3),
    Contact: { ContactID: contact, Name: contact === 'c-acme' ? 'Acme Events LLC' : contact === 'c-river' ? 'Riverside Schools' : 'Summit Realty' },
    DueDateString: due + 'T00:00:00', AmountDue: amount, CurrencyCode: 'USD' }, extra);
  const invoices = [
    inv('i-1', 'INV-1041', 'c-acme', '2026-12-18', 1250.0), // 3 days overdue: first
    inv('i-2', 'INV-1022', 'c-acme', '2026-12-04', 480.5), // 17 days: second
    inv('i-3', 'INV-1050', 'c-river', '2026-12-23', 2300), // due in 2 days: courtesy
    inv('i-4', 'INV-0990', 'c-summit', '2026-11-02', 760), // 49 days: escalate
    inv('i-5', 'INV-1047', 'c-river', '2026-12-10', 12), // under the minimum balance
    inv('i-6', 'INV-1003', 'c-acme', '2026-12-01', 99, { Status: 'PAID' }),
  ];
  const contacts = [
    { ContactID: 'c-acme', Name: 'Acme Events LLC', FirstName: 'Dana', EmailAddress: 'ap@acme-events.example' },
    { ContactID: 'c-river', Name: 'Riverside Schools', FirstName: 'Marco', EmailAddress: 'finance@riverside.example' },
    { ContactID: 'c-summit', Name: 'Summit Realty', FirstName: '', EmailAddress: '' },
  ];
  await test('ar: reminders are grouped per customer and staged by days overdue', async () => {
    await run(wf, 'Settings', [], ctx);
    assert.equal(ctx.Settings[0].json.TODAY, '2026-12-21');
    ctx['Xero: invoices due'] = [J({ Invoices: invoices })];
    ctx['Xero: customer contacts'] = [J({ Contacts: contacts })];
    ctx['Collections log'] = [J({})];
    ctx['Open holds'] = [J({})];
    const plan = (await run(wf, 'Plan reminders', [], ctx))[0].json;
    assert.equal(plan.groups.length, 2);
    const acme = plan.groups.find((g) => g.contact_id === 'c-acme');
    assert.deepEqual(acme.invoices.map((i) => i.number), ['INV-1022', 'INV-1041']);
    assert.equal(acme.stage, 'second');
    assert.equal(acme.total_due, 1730.5);
    assert.equal(plan.groups.find((g) => g.contact_id === 'c-river').stage, 'courtesy');
    assert.equal(plan.escalate.length, 1);
    assert.equal(plan.escalate[0].number, 'INV-0990');
    const where = expr(wf, 'Xero: invoices due', 'queryParameters.parameters.1.value', J({}), ctx);
    assert.equal(where, 'Type=="ACCREC" AND AmountDue>0 AND DueDate<=DateTime(2026,12,24)');
    assert.equal(expr(wf, 'Xero: customer contacts', 'queryParameters.parameters.0.value', ctx['Xero: invoices due'][0], ctx), 'c-acme,c-river,c-summit');
  });
  await test('ar: already sent stages, open disputes and passed promises', async () => {
    const s = ctx.Settings[0].json;
    const log = [{ invoice_id: 'i-1', stage: 'first' }, { invoice_id: 'i-2', stage: 'second' }];
    let p = L.planCollections(invoices, contacts, log, [], s, '2026-12-21');
    assert.ok(!p.groups.some((g) => g.contact_id === 'c-acme'), 'acme already reminded at these stages');
    p = L.planCollections(invoices, contacts, [], [{ contact_id: 'c-river', kind: 'dispute', status: 'open', note: 'Wrong logo on 200 tote bags' }], s, '2026-12-21');
    assert.ok(!p.groups.some((g) => g.contact_id === 'c-river'));
    assert.match(p.skipped[0].reason, /open dispute: Wrong logo/);
    p = L.planCollections(invoices, contacts, [], [{ contact_id: 'c-river', kind: 'promise', until: '2026-12-19', status: 'open' }], s, '2026-12-21');
    assert.ok(p.groups.some((g) => g.contact_id === 'c-river'), 'promise date passed, reminders start again');
  });
  await test('ar: payment links are attached and Claude gets the facts', async () => {
    const wanted = await run(wf, 'Invoices to remind', ctx['Plan reminders'], ctx);
    assert.equal(wanted.length, 3);
    assert.equal(expr(wf, 'Xero: online invoice link', 'url', wanted[0], ctx), 'https://api.xero.com/api.xro/2.0/Invoices/i-2/OnlineInvoice');
    const links = wanted.map((w) => (w.json.invoice_id === 'i-3' ? J({ error: 'not found' }) : J({ OnlineInvoices: [{ OnlineInvoiceUrl: 'https://in.xero.com/' + w.json.invoice_id }] })));
    const reqs = await run(wf, 'Write requests', links, ctx);
    assert.equal(reqs.length, 2);
    const u = reqs[0].json.request.messages[0].content[0].text;
    assert.match(u, /Stage: second/);
    assert.match(u, /INV-1022 \(PO PO-022\): USD 480\.50, due 2026-12-04, 17 days overdue, pay online: https:\/\/in\.xero\.com\/i-2/);
    assert.match(u, /Total due: USD 1,730\.50/);
    assert.match(reqs[1].json.request.messages[0].content[0].text, /due in 2 days, pay online: no link/);
    assert.equal(reqs[0].json.request.model, 'claude-opus-5-6');
    assert.equal(JSON.parse(expr(wf, 'Claude: write reminder', 'jsonBody', reqs[0], ctx)).output_config.format.type, 'json_schema');
  });
  await test('ar: the checker passes a complete email and blocks one with a wrong total or a legal threat', async () => {
    const good = { subject: 'Two open invoices from Brightline Promo Supply', invoice_numbers: ['INV-1022', 'INV-1041'],
      body: 'Hi Dana,\n\nA quick note on two open invoices:\nINV-1022: $480.50, due Dec 4: https://in.xero.com/i-2\nINV-1041: $1,250.00, due Dec 18: https://in.xero.com/i-1\n\nTotal due: $1,730.50. Could you let us know when we can expect payment?\n\nAccounts Receivable, Brightline Promo Supply' };
    const bad = Object.assign({}, good, { body: good.body.replace('1,730.50', '1,730.00') + '\nWe may pass this to our collections agency.' });
    const out = await run(wf, 'Check reminder', [answer(good), answer(bad)], ctx);
    assert.equal(out[0].json.ok, true);
    assert.equal(out[0].json.message.message.toRecipients[0].emailAddress.address, 'ap@acme-events.example');
    assert.equal(out[0].json.message.message.ccRecipients[0].emailAddress.address, 'controller@brightline-promo.example');
    assert.equal(out[1].json.ok, false);
    assert.ok(out[1].json.problems.some((p) => /Total due/.test(p)));
    assert.ok(out[1].json.problems.some((p) => /legal action/.test(p)));
    const failed = await run(wf, 'Check reminder', [apiError], { ...ctx });
    assert.equal(failed[0].json.ok, false);
    ctx['Check reminder'] = out;
  });
  await test('ar: sends are recorded, logged per invoice, and the Slack digest lists exceptions', async () => {
    const sent = await run(wf, 'Record send', [J({ statusCode: 202, body: '' })], ctx, { 'Check reminder': [ctx['Check reminder'][0]] });
    assert.equal(sent[0].json.sent, true);
    const rows = await run(wf, 'Log rows', sent, ctx);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => r.json.stage), ['second', 'first']);
    Object.values(rows[0].json).forEach((v) => assert.equal(typeof v, 'string'));
    const d = (await run(wf, 'Daily digest', [], ctx))[0].json;
    assert.equal(d.channel, '#ar-collections');
    assert.match(d.text, /Needs you \(1\)/);
    assert.match(d.text, /Summit Realty, INV-0990: USD 760\.00, 49 days overdue/);
    assert.match(d.text, /held back by the checker \(1\)/);
    assert.equal(JSON.parse(expr(wf, 'Slack: post digest', 'jsonBody', J(d), ctx)).channel, '#ar-collections');
  });
  await test('ar: replies are sorted, promises and disputes pause reminders, others only alert', async () => {
    ctx['Log for replies'] = ctx['Log rows'];
    ctx['Outlook: unread replies'] = [J({ value: [
      { id: 'm-1', subject: 'RE: Two open invoices', from: { emailAddress: { address: 'AP@acme-events.example', name: 'Dana Wills' } }, receivedDateTime: '2026-12-21T15:10:00Z',
        body: { contentType: 'text', content: 'Hi, we will pay both on Friday 26th.\n\nThanks, Dana\n\nOn Mon, Dec 21, 2026 Accounts wrote:\n> A quick note' } },
      { id: 'm-2', subject: 'Lunch?', from: { emailAddress: { address: 'friend@example.com', name: 'Friend' } }, body: { content: 'Hi' } },
    ] })];
    const reqs = await run(wf, 'Replies to sort', [], ctx);
    assert.equal(reqs.length, 1, 'only senders in the collections log');
    assert.ok(!/A quick note/.test(reqs[0].json.msg.text), 'quoted text removed');
    const acts = await run(wf, 'Act on reply', [answer({ intent: 'promise_to_pay', promised_date: '2026-12-26', invoice_numbers: ['INV-1022', 'INV-1041'], dispute_reason: null,
      summary: 'Dana says both invoices will be paid on Friday 26 December.' })], ctx);
    assert.equal(acts[0].json.hold.kind, 'promise');
    assert.equal(acts[0].json.hold.until, '2026-12-26');
    assert.equal(acts[0].json.hold.contact_id, 'c-acme');
    assert.match(acts[0].json.slack.text, /reminders paused until then/);
    assert.equal(expr(wf, 'Outlook: mark as read', 'url', acts[0], ctx), 'https://graph.microsoft.com/v1.0/me/messages/m-1');
    const s = ctx.Settings[0].json;
    const msg = reqs[0].json.msg;
    const dispute = L.actOnReply(msg, { ok: true, data: { intent: 'dispute', promised_date: null, invoice_numbers: ['INV-1041'], dispute_reason: '50 mugs arrived chipped', summary: 'Dana disputes INV-1041.' } }, ctx['Log rows'].map((r) => r.json), s, '2026-12-21');
    assert.equal(dispute.hold.kind, 'dispute');
    assert.match(dispute.slack.text, /DISPUTE/);
    const paid = L.actOnReply(msg, { ok: true, data: { intent: 'paid_already', promised_date: null, invoice_numbers: [], dispute_reason: null, summary: 'Paid by ACH on Friday.' } }, ctx['Log rows'].map((r) => r.json), s, '2026-12-21');
    assert.equal(paid.hold, null);
    assert.match(paid.slack.text, /check the bank feed/);
    assert.equal(L.actOnReply(msg, { ok: true, data: { intent: 'out_of_office', promised_date: null, invoice_numbers: [], dispute_reason: null, summary: 'OOO' } }, [], s, '2026-12-21').slack, null);
    assert.equal((await run(wf, 'Reply alerts', acts, ctx)).length, 1);
  });

  await test('the workflow file is wired correctly, switched off and holds no saved credential', () => {
    const wf = require('./workflow.json');
    const names = new Set(wf.nodes.map((n) => n.name));
    assert.equal(names.size, wf.nodes.length, 'step names are unique');
    assert.equal(wf.active, false);
    for (const [from, outputs] of Object.entries(wf.connections)) {
      assert.ok(names.has(from), 'unknown step ' + from);
      for (const target of outputs.main.flat()) assert.ok(names.has(target.node), 'unknown step ' + target.node);
    }
    for (const n of wf.nodes) for (const c of Object.values(n.credentials || {})) assert.equal(c.id, null, n.name + ' carries a saved credential');
  });

  console.log('\n' + passed + ' tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
