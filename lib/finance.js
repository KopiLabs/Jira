// Team expenses. Money is stored as whole cents so splits always add up.
// A repeating expense is one row; its charges are worked out from the start date, so nothing has to run on a schedule.
import { rows, one, UserError, MAX_FILE } from "./core.js";

export const CATEGORIES = ["Hosting", "Software", "Domains", "Marketing", "Equipment", "Office", "Travel", "Food", "Other"];
export const CYCLES = { monthly: "Every month", yearly: "Every year", once: "One time" };
const DAY = 86_400_000;
const RECEIPT_TYPES = /\.(pdf|png|jpe?g|webp|heic)$/i;

// Everything is kept and shown in Singapore dollars. Bills in another currency are converted when they are added.
export const CURRENCIES = ["SGD", "USD", "MYR", "EUR", "GBP", "AUD", "JPY", "CNY", "HKD", "IDR", "INR", "THB", "PHP"];
const number = (cents) => (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (cents) => `${cents < 0 ? "-" : ""}S$${number(cents)}`;
export const foreign = (cents, currency) => `${currency} ${number(cents)}`;

// How many SGD one unit of `currency` was worth on `day`, from the European Central Bank's daily rates.
export async function fetchRate(currency, day) {
  const response = await fetch(`https://api.frankfurter.dev/v1/${day}?base=${currency}&symbols=SGD`, { signal: AbortSignal.timeout(8000) });
  return (await response.json()).rates.SGD;
}
export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

const cents = (v) => {
  const s = String(v ?? "").trim().replace(/[$,]/g, "");
  return /^\d{1,9}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN;
};
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

// Equal parts; the leftover cents go one each to the first people, so the parts add up to the total.
export const splitEvenly = (total, n) => Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0));

// The days an expense has been charged, up to `now`. A monthly charge on the 31st falls on the last day of shorter months.
export function charges(e, now = Date.now()) {
  const until = e.ended && e.ended < today(now) ? e.ended : today(now);
  if (e.cycle === "once") return e.started <= until ? [e.started] : [];
  const [y, m, d] = e.started.split("-").map(Number);
  const step = e.cycle === "yearly" ? 12 : 1;
  const list = [];
  for (let k = 0; k < 600; k += step) {
    const last = new Date(Date.UTC(y, m - 1 + k + 1, 0)).getUTCDate();
    const day = new Date(Date.UTC(y, m - 1 + k, Math.min(d, last))).toISOString().slice(0, 10);
    if (day > until) break;
    list.push(day);
  }
  return list;
}

export const isRunning = (e, now = Date.now()) => e.cycle !== "once" && !(e.ended && e.ended <= today(now));
export const perMonth = (e) => (e.cycle === "monthly" ? e.amount : e.cycle === "yearly" ? Math.round(e.amount / 12) : 0);

const checkFile = (name, data) => {
  if (!RECEIPT_TYPES.test(name)) throw new UserError("Receipts must be a PDF or a photo (png, jpg, webp, heic).");
  if (data.length > MAX_FILE) throw new UserError("Files can be up to 2 MB.");
};

// f: { title, amount, currency, cycle, date, category, paid_by, who: [ids], shares: { id: "1.50" }, note }
export async function addExpense(db, userId, f, file, { getRate = fetchRate } = {}) {
  const title = String(f.title ?? "").trim().slice(0, 120);
  if (!title) throw new UserError("Say what you paid for.");
  const amount = cents(f.amount);
  if (!(amount > 0)) throw new UserError("Enter an amount like 6 or 6.50.");
  if (!isDate(f.date)) throw new UserError("Pick the date it was paid.");
  const cycle = f.cycle in CYCLES ? f.cycle : "once";
  const category = CATEGORIES.includes(f.category) ? f.category : "Other";
  const users = new Set((await rows(db, "SELECT id FROM users")).map((u) => u.id));
  const payer = Number(f.paid_by);
  if (!users.has(payer)) throw new UserError("Pick who paid.");
  const who = [...new Set((f.who ?? []).map(Number))].filter((id) => users.has(id));
  if (!who.length) throw new UserError("Pick at least one person to split with.");

  // custom shares: either leave all empty (equal split) or fill in every chosen person
  const typed = who.map((id) => String(f.shares?.[id] ?? "").trim());
  let parts = splitEvenly(amount, who.length);
  if (typed.some(Boolean)) {
    parts = typed.map((v) => (v === "0" ? 0 : cents(v)));
    if (parts.some(Number.isNaN)) throw new UserError("Fill in an amount for every person, or leave them all empty.");
    const sum = parts.reduce((a, b) => a + b, 0);
    if (sum !== amount) throw new UserError(`The shares add up to ${(sum / 100).toFixed(2)}, not ${(amount / 100).toFixed(2)}.`);
  }
  if (file) checkFile(file.name, file.data);

  const currency = CURRENCIES.includes(f.currency) ? f.currency : "SGD";
  let rate = 1;
  if (currency !== "SGD") {
    const day = f.date < today() ? f.date : today(); // no rates exist for days that haven't happened
    rate = await getRate(currency, day).catch(() => 0);
    if (!(rate > 0)) throw new UserError("Couldn't get the exchange rate. Try again, or enter the amount in SGD.");
  }
  // convert the total, then hand out its cents in the same proportions so the parts still add up
  const total = Math.round(amount * rate);
  const converted = parts.map((v) => Math.floor((v * total) / amount));
  let left = total - converted.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % parts.length) if (parts[i]) { converted[i]++; left--; }

  const r = await db.execute({
    sql: `INSERT INTO expenses (title, amount, cycle, started, category, paid_by, note, created_by, reviewed, created, currency, original, rate)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    args: [title, total, cycle, f.date, category, payer, String(f.note ?? "").trim().slice(0, 500), userId, Date.now(), Date.now(), currency, amount, rate],
  });
  const id = Number(r.rows[0].id);
  await db.batch(who.map((uid, i) => ({ sql: "INSERT INTO shares (expense_id, user_id, amount) VALUES (?, ?, ?)", args: [id, uid, converted[i]] })), "write");
  if (file) await addReceipt(db, id, file);
  return id;
}

export async function addReceipt(db, expenseId, { name, data }) {
  if (!(await one(db, "SELECT 1 FROM expenses WHERE id = ?", expenseId))) throw new UserError("That expense is gone.");
  checkFile(name, data);
  const { n } = await one(db, "SELECT COUNT(*) AS n FROM receipts WHERE expense_id = ?", expenseId);
  if (n >= 24) throw new UserError("An expense can hold 24 receipts.");
  await db.execute({ sql: "INSERT INTO receipts (expense_id, name, data, created) VALUES (?, ?, ?, ?)", args: [expenseId, String(name).slice(-120), data, Date.now()] });
}

// Stops future charges and keeps the ones already made.
export const stopExpense = (db, id, now = Date.now()) =>
  db.execute({ sql: "UPDATE expenses SET ended = ? WHERE id = ? AND cycle != 'once' AND ended IS NULL", args: [today(now), id] });
export const keepExpense = (db, id, now = Date.now()) => db.execute({ sql: "UPDATE expenses SET reviewed = ? WHERE id = ?", args: [now, id] });
export const removeExpense = (db, id) =>
  db.batch(["shares", "receipts"].map((t) => ({ sql: `DELETE FROM ${t} WHERE expense_id = ?`, args: [id] }))
    .concat({ sql: "DELETE FROM expenses WHERE id = ?", args: [id] }), "write");

export async function settle(db, { from, to, amount }) {
  const value = cents(amount);
  const known = await rows(db, "SELECT id FROM users WHERE id IN (?, ?)", Number(from), Number(to));
  if (known.length !== 2 || !(value > 0)) throw new UserError("Pick two different people and an amount.");
  await db.execute({ sql: "INSERT INTO settlements (from_id, to_id, amount, created) VALUES (?, ?, ?, ?)", args: [Number(from), Number(to), value, Date.now()] });
}
export const removeSettlement = (db, id) => db.execute({ sql: "DELETE FROM settlements WHERE id = ?", args: [id] });

export async function load(db) {
  const users = await rows(db, "SELECT id, username FROM users ORDER BY username");
  const name = new Map(users.map((u) => [u.id, u.username]));
  const shares = await rows(db, "SELECT expense_id, user_id, amount FROM shares ORDER BY user_id");
  const receipts = await rows(db, "SELECT id, expense_id, name FROM receipts ORDER BY id");
  const expenses = (await rows(db, "SELECT * FROM expenses ORDER BY created DESC, id DESC")).map((e) => ({
    ...e,
    payer: name.get(e.paid_by) ?? "someone",
    shares: shares.filter((s) => s.expense_id === e.id).map((s) => ({ ...s, who: name.get(s.user_id) ?? "someone" })),
    receipts: receipts.filter((r) => r.expense_id === e.id),
  }));
  const settlements = (await rows(db, "SELECT * FROM settlements ORDER BY id DESC LIMIT 100"))
    .map((s) => ({ ...s, from: name.get(s.from_id) ?? "someone", to: name.get(s.to_id) ?? "someone" }));
  return { users, expenses, settlements };
}

// Above zero: the others owe this person. Below zero: this person owes.
export function balances(expenses, settlements, now = Date.now()) {
  const net = new Map();
  const add = (id, v) => net.set(id, (net.get(id) ?? 0) + v);
  for (const e of expenses) {
    const times = charges(e, now).length;
    for (const s of e.shares) {
      add(e.paid_by, s.amount * times);
      add(s.user_id, -s.amount * times);
    }
  }
  for (const s of settlements) {
    add(s.from_id, s.amount);
    add(s.to_id, -s.amount);
  }
  return net;
}

// The fewest "A pays B" payments that square everyone up.
export function payments(net) {
  const owe = [...net].filter(([, v]) => v < 0).map(([id, v]) => ({ id, v: -v })).sort((a, b) => b.v - a.v);
  const owed = [...net].filter(([, v]) => v > 0).map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
  const out = [];
  for (let i = 0, j = 0; i < owe.length && j < owed.length; ) {
    const amount = Math.min(owe[i].v, owed[j].v);
    out.push({ from: owe[i].id, to: owed[j].id, amount });
    owe[i].v -= amount;
    owed[j].v -= amount;
    if (!owe[i].v) i++;
    if (!owed[j].v) j++;
  }
  return out;
}

// Spending in each of the last `count` months, and by category over the same time.
export function spending(expenses, count = 12, now = Date.now()) {
  const d = new Date(now);
  const months = Array.from({ length: count }, (_, i) => {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (count - 1 - i), 1));
    return { key: m.toISOString().slice(0, 7), label: new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(m), total: 0 };
  });
  const byKey = new Map(months.map((m) => [m.key, m]));
  const categories = new Map();
  for (const e of expenses) {
    for (const day of charges(e, now)) {
      const month = byKey.get(day.slice(0, 7));
      if (!month) continue;
      month.total += e.amount;
      categories.set(e.category, (categories.get(e.category) ?? 0) + e.amount);
    }
  }
  return { months, categories: [...categories].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total) };
}

// Plain suggestions from the team's own numbers. They are prompts to check, not promises of a saving.
export function tips(expenses, now = Date.now()) {
  const running = expenses.filter((e) => isRunning(e, now));
  const monthly = running.reduce((n, e) => n + perMonth(e), 0);
  const out = [];
  const groups = Map.groupBy(running.filter((e) => e.category !== "Other"), (e) => e.category);
  for (const [category, list] of groups) {
    if (list.length < 2) continue;
    out.push({ title: `${list.length} ${category.toLowerCase()} subscriptions`,
      text: `${list.map((e) => e.title).join(", ")} cost ${money(list.reduce((n, e) => n + perMonth(e), 0))} a month together. Can one of them cover the others?` });
  }
  const stale = running.filter((e) => now - e.reviewed > 90 * DAY);
  for (const e of stale) {
    out.push({ title: `Still using ${e.title}?`, keep: e.id,
      text: `Nobody has confirmed it in 3 months. Stopping it would save ${money(perMonth(e) * 12)} a year.` });
  }
  const big = [...running].sort((a, b) => perMonth(b) - perMonth(a))[0];
  if (big && running.length > 1 && perMonth(big) > monthly / 2) {
    out.push({ title: `${big.title} is ${Math.round((perMonth(big) / monthly) * 100)}% of your monthly bill`,
      text: "Check whether a smaller plan or a cheaper alternative would do. It is the change that would matter most." });
  }
  const yearlyable = running.filter((e) => e.cycle === "monthly" && e.amount >= 500);
  if (yearlyable.length) {
    out.push({ title: "Check yearly billing",
      text: `Many services charge less if you pay yearly. Look at the pricing page of ${yearlyable.map((e) => e.title).join(", ")} (now ${money(yearlyable.reduce((n, e) => n + e.amount * 12, 0))} a year).` });
  }
  const { months } = spending(expenses, 3, now);
  const [, previous, current] = months;
  if (previous.total && current.total > previous.total * 1.2) {
    out.push({ title: "Spending is up this month", text: `${money(current.total)} so far, against ${money(previous.total)} last month.` });
  }
  return out;
}
