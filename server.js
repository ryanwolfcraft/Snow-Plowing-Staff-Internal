const express = require('express'), fs = require('fs'), path = require('path'), crypto = require('crypto'), PDFDocument = require('pdfkit'), webpush = require('web-push');
const app = express();
app.use(express.json({ limit: '100kb' }));

const MGMT_CODE = process.env.MGMT_CODE || '8129';
const BUSINESS = process.env.BUSINESS_NAME || 'Snow Plowing Services';
const DIR = process.env.DATA_DIR || path.join(__dirname, 'data'); // point at a Railway volume
fs.mkdirSync(DIR, { recursive: true });
const FILE = path.join(DIR, 'db.json');
let db = { staff: [], customers: [], jobs: [], invoices: [] };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch {}
const save = () => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); fs.renameSync(FILE + '.tmp', FILE); };
const uid = () => crypto.randomBytes(6).toString('hex');
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);

// ---- push notifications (staff + management only; customers are never messaged) ----
db.subs = db.subs || []; db.notifs = db.notifs || [];
if (!db.vapid) { db.vapid = webpush.generateVAPIDKeys(); save(); }
const VAPID_PUB = process.env.VAPID_PUBLIC || db.vapid.publicKey, VAPID_PRIV = process.env.VAPID_PRIVATE || db.vapid.privateKey;
webpush.setVapidDetails('mailto:' + (process.env.VAPID_EMAIL || 'admin@example.com'), VAPID_PUB, VAPID_PRIV);
const TZ = process.env.TIMEZONE || 'America/New_York';
async function notify(match, title, body) {
  let sent = 0;
  await Promise.all(db.subs.filter(match).map(s => webpush.sendNotification(s.sub, JSON.stringify({ title, body, url: '/' }), { TTL: 3600, urgency: 'high' })
    .then(() => sent++).catch(e => { if (e.statusCode === 404 || e.statusCode === 410) db.subs = db.subs.filter(x => x !== s); })));
  save(); return sent;
}
const toStaff = id => s => s.role === 'staff' && s.staffId === id, toMgmt = s => s.role === 'mgmt';
// job-start reminders (business-local time)
setInterval(() => {
  const now = new Date().toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16);
  db.jobs.forEach(j => { if (j.status === 'scheduled' && !j.reminded && j.staffId && (j.date + ' ' + j.time) <= now) { j.reminded = true; notify(toStaff(j.staffId), '⏰ Time to go!', `${j.clientName} — ${j.time}${j.location ? ' · ' + j.location : ''}`); } });
  save();
}, 60000);

// ---- sessions + brute-force limiter ----
const sessions = new Map(), fails = new Map();
const blocked = ip => { const f = fails.get(ip); return f && Date.now() - f.t < 600000 && f.n >= 8; };
const bad = ip => { const f = fails.get(ip); fails.set(ip, { n: f && Date.now() - f.t < 600000 ? f.n + 1 : 1, t: Date.now() }); };
const newSession = s => { const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, { ...s, exp: Date.now() + 12 * 3600e3 }); return t; };
const auth = role => (req, res, next) => {
  const s = sessions.get((req.headers.authorization || '').replace('Bearer ', ''));
  if (!s || s.exp < Date.now() || s.role !== role) return res.status(401).json({ error: 'Not authorized' });
  req.s = s; next();
};
const mgr = auth('mgmt'), stf = auth('staff');
const any = (req, res, next) => { const s = sessions.get((req.headers.authorization || '').replace('Bearer ', '')); if (!s || s.exp < Date.now()) return res.status(401).json({ error: 'Not authorized' }); req.s = s; next(); };

app.get('/api/staff-names', (req, res) => res.json(db.staff.map(s => ({ id: s.id, name: s.name }))));
app.post('/api/login/mgmt', (req, res) => {
  if (blocked(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 10 minutes.' });
  if (str(req.body.code) !== MGMT_CODE) { bad(req.ip); return res.status(401).json({ error: 'Incorrect code' }); }
  res.json({ token: newSession({ role: 'mgmt' }) });
});
app.post('/api/login/staff', (req, res) => {
  if (blocked(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 10 minutes.' });
  const s = db.staff.find(x => x.id === req.body.staffId);
  if (!s || s.pin !== str(req.body.pin)) { bad(req.ip); return res.status(401).json({ error: 'Incorrect name or PIN' }); }
  res.json({ token: newSession({ role: 'staff', staffId: s.id }), name: s.name });
});

// ---- management ----
app.get('/api/data', mgr, (req, res) => res.json({ staff: db.staff, customers: db.customers, jobs: db.jobs, invoices: db.invoices, notifs: db.notifs.slice(-30).reverse(),
  alertStaff: [...new Set(db.subs.filter(s => s.role === 'staff').map(s => s.staffId))], mgmtDevices: db.subs.filter(toMgmt).length }));
app.get('/api/push/key', (req, res) => res.json({ key: VAPID_PUB }));
app.post('/api/push/subscribe', any, (req, res) => {
  const sub = req.body; if (!sub || !sub.endpoint) return res.status(400).json({ error: 'Bad subscription' });
  db.subs = db.subs.filter(x => x.sub.endpoint !== sub.endpoint); db.subs.push({ role: req.s.role, staffId: req.s.staffId || '', sub }); save(); res.json({ ok: true });
});
app.post('/api/notify', mgr, async (req, res) => {
  const t = str(req.body.target, 20), title = str(req.body.title, 60), body = str(req.body.body, 200);
  if (!title || !body) return res.status(400).json({ error: 'Title and message are required' });
  const m = t === 'all' ? (s => s.role === 'staff') : t === 'mgmt' ? toMgmt : toStaff(t);
  const sent = await notify(m, title, body);
  const who = t === 'all' ? 'All staff' : t === 'mgmt' ? 'Management' : (db.staff.find(x => x.id === t) || {}).name || 'Staff';
  db.notifs.push({ id: uid(), at: new Date().toISOString(), title, body, who, sent }); db.notifs = db.notifs.slice(-100); save();
  res.json({ sent });
});

const staffFields = b => {
  const o = { name: str(b.name, 80), phone: str(b.phone, 40), email: str(b.email, 120), pin: str(b.pin, 4), color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#3b82f6' };
  if (!o.name) throw new Error('Name is required');
  if (!/^\d{4}$/.test(o.pin)) throw new Error('PIN must be exactly 4 digits');
  return o;
};
const wrap = fn => (req, res) => { try { res.json(fn(req) ?? { ok: true }); save(); } catch (e) { res.status(400).json({ error: e.message }); } };

app.post('/api/staff', mgr, wrap(r => { const s = { id: uid(), ...staffFields(r.body) }; db.staff.push(s); return s; }));
app.put('/api/staff/:id', mgr, wrap(r => { const s = db.staff.find(x => x.id === r.params.id); if (!s) throw new Error('Not found'); Object.assign(s, staffFields(r.body)); return s; }));
app.delete('/api/staff/:id', mgr, wrap(r => { db.subs = db.subs.filter(x => x.staffId !== r.params.id); db.staff = db.staff.filter(x => x.id !== r.params.id); db.jobs.forEach(j => { if (j.staffId === r.params.id) j.staffId = ''; }); }));

const custFields = b => { const o = { name: str(b.name, 80), phone: str(b.phone, 40), email: str(b.email, 120) }; if (!o.name) throw new Error('Name is required'); return o; };
app.post('/api/customers', mgr, wrap(r => { const c = { id: uid(), ...custFields(r.body) }; db.customers.push(c); return c; }));
app.put('/api/customers/:id', mgr, wrap(r => { const c = db.customers.find(x => x.id === r.params.id); if (!c) throw new Error('Not found'); Object.assign(c, custFields(r.body)); return c; }));
app.delete('/api/customers/:id', mgr, wrap(r => { db.customers = db.customers.filter(x => x.id !== r.params.id); }));

const jobFields = b => {
  const o = { clientName: str(b.clientName, 80), staffId: str(b.staffId, 20), date: str(b.date, 10), time: str(b.time, 5), location: str(b.location, 200), notes: str(b.notes, 500) };
  if (!o.clientName) throw new Error('Client name is required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date) || !/^\d{2}:\d{2}$/.test(o.time)) throw new Error('Date and time are required');
  o.customerId = (db.customers.find(c => c.name.toLowerCase() === o.clientName.toLowerCase()) || {}).id || '';
  return o;
};
app.post('/api/jobs', mgr, wrap(r => { const j = { id: uid(), status: 'scheduled', ...jobFields(r.body) }; db.jobs.push(j); if (j.staffId) notify(toStaff(j.staffId), '📋 New job assigned', `${j.clientName} — ${j.date} at ${j.time}`); return j; }));
app.put('/api/jobs/:id', mgr, wrap(r => {
  const j = db.jobs.find(x => x.id === r.params.id); if (!j) throw new Error('Not found');
  const old = j.staffId + j.date + j.time; Object.assign(j, jobFields(r.body));
  if (j.staffId && old !== j.staffId + j.date + j.time) { j.reminded = false; notify(toStaff(j.staffId), '📝 Job updated', `${j.clientName} — ${j.date} at ${j.time}`); }
  if (['scheduled', 'working', 'done'].includes(r.body.status)) setStatus(j, r.body.status);
  return j;
}));
app.delete('/api/jobs/:id', mgr, wrap(r => { db.jobs = db.jobs.filter(x => x.id !== r.params.id); db.invoices = db.invoices.filter(i => i.jobId !== r.params.id || i.status !== 'draft'); }));

function setStatus(j, status) {
  j.status = status;
  if (status === 'working' && !j.startedAt) { j.startedAt = new Date().toISOString(); notify(toMgmt, '🚜 Job started', j.clientName); }
  if (status === 'done') {
    j.doneAt = new Date().toISOString(); notify(toMgmt, '✅ Job done', `${j.clientName} — invoice is ready for a price`);
    if (!db.invoices.some(i => i.jobId === j.id)) db.invoices.push({ id: uid(), jobId: j.id, number: 1001 + db.invoices.length, clientName: j.clientName, price: null, status: 'draft', createdAt: j.doneAt });
  }
}

// ---- invoices ----
app.post('/api/invoices/:id/download', mgr, (req, res) => {
  const inv = db.invoices.find(i => i.id === req.params.id); if (!inv) return res.status(404).json({ error: 'Not found' });
  const price = Number(req.body.price ?? inv.price);
  if (!(price > 0)) return res.status(400).json({ error: 'Enter a price first' });
  if (inv.status === 'draft') { inv.price = Math.round(price * 100) / 100; inv.status = 'sent'; inv.sentAt = new Date().toISOString(); save(); }
  const job = db.jobs.find(j => j.id === inv.jobId) || {};
  const cust = db.customers.find(c => c.id === job.customerId);
  const doc = new PDFDocument({ margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Invoice-${inv.number}.pdf"`);
  doc.pipe(res);
  doc.fontSize(22).text(BUSINESS).moveDown(0.3).fontSize(16).text(`Invoice #${inv.number}`).moveDown();
  doc.fontSize(11).text(`Date: ${new Date(inv.createdAt).toLocaleDateString()}`).text(`Bill to: ${inv.clientName}`);
  if (cust && cust.email) doc.text(cust.email);
  doc.moveDown().text(`Service: Snow plowing${job.date ? ' on ' + job.date : ''}`);
  if (job.location) doc.text(`Location: ${job.location}`);
  doc.moveDown().fontSize(16).text(`Total due: $${inv.price.toFixed(2)}`);
  doc.end();
});
app.put('/api/invoices/:id/paid', mgr, wrap(r => {
  const inv = db.invoices.find(i => i.id === r.params.id); if (!inv) throw new Error('Not found');
  if (inv.status === 'draft') throw new Error('Download the invoice first');
  const paid = r.body.paid !== false; inv.status = paid ? 'paid' : 'sent'; inv.paidAt = paid ? new Date().toISOString() : null;
}));

// ---- staff ----
app.get('/api/me/jobs', stf, (req, res) => {
  const me = db.staff.find(s => s.id === req.s.staffId); if (!me) return res.status(401).json({ error: 'Account removed' });
  res.json({ name: me.name, color: me.color, jobs: db.jobs.filter(j => j.staffId === me.id) });
});
app.put('/api/me/jobs/:id', stf, wrap(r => {
  const j = db.jobs.find(x => x.id === r.params.id && x.staffId === r.s.staffId); if (!j) throw new Error('Job not found');
  if (!['working', 'done'].includes(r.body.status)) throw new Error('Invalid status');
  if (j.status === 'done') throw new Error('Job already completed');
  if (r.body.note) j.staffNote = str(r.body.note, 500);
  setStatus(j, r.body.status); return j;
}));

app.use(express.static(path.join(__dirname, 'public')));
app.listen(process.env.PORT || 3000, () => console.log('Plow dashboard running'));
