import { requireUser } from "../../lib/auth.js";
import * as f from "../../lib/finance.js";
import { addExpense, expenseAction, settleAction } from "../../lib/actions.js";
import { Spend, HBars } from "../../lib/charts.js";
import { Header } from "../../lib/ui.js";
import ReceiptInput from "../../lib/receipt-input.js";

const nice = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const date = (d) => nice.format(Date.parse(d));

export default async function Finance({ searchParams }) {
  const { user, db } = await requireUser();
  const { error, saved, drop } = await searchParams;
  const { users, expenses, settlements } = await f.load(db);
  const now = Date.now();
  const name = new Map(users.map((u) => [u.id, u.username]));

  const running = expenses.filter((e) => f.isRunning(e, now));
  const monthly = running.reduce((n, e) => n + f.perMonth(e), 0);
  const { months, categories } = f.spending(expenses, 12, now);
  const thisMonth = months.at(-1).total;
  const net = f.balances(expenses, settlements, now);
  const mine = net.get(user.id) ?? 0;
  const due = f.payments(net);
  const tips = f.tips(expenses, now);
  const dropped = [drop].flat().filter(Boolean).map(Number);
  const saving = running.filter((e) => dropped.includes(e.id)).reduce((n, e) => n + f.perMonth(e), 0);
  const groups = [
    ["Subscriptions", running],
    ["One-time costs", expenses.filter((e) => e.cycle === "once")],
    ["Stopped", expenses.filter((e) => e.cycle !== "once" && !f.isRunning(e, now))],
  ].filter(([, list]) => list.length);

  const Op = ({ id, op, children, className }) => (
    <form action={expenseAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="op" value={op} />
      <button className={className}>{children}</button>
    </form>
  );

  return (
    <>
      <Header user={user} title="Finance" />
      <main className="wide reports">
        {error && <p className="error" role="alert">{error}</p>}
        {saved && <p role="status" className="saved-note">Expense added</p>}

        <div className="kpis four">
          <div className="kpi"><span>Subscriptions per month</span><b>{f.money(monthly)}</b><small>{running.length} running</small></div>
          <div className="kpi"><span>That is per year</span><b>{f.money(monthly * 12)}</b><small>if nothing changes</small></div>
          <div className="kpi"><span>Spent this month</span><b>{f.money(thisMonth)}</b><small>including one-time costs</small></div>
          <div className={`kpi${mine < 0 ? " warn" : ""}`}><span>{mine < 0 ? "You owe" : "You are owed"}</span><b>{f.money(Math.abs(mine))}</b>
            <small>{mine === 0 ? "you are all square" : "see who below"}</small></div>
        </div>

        <details className="panel add" open={expenses.length === 0 || Boolean(error)}>
          <summary className="button">+ Add an expense</summary>
          <form action={addExpense} className="stack">
            <div className="fields">
              <label>What did you pay for?<input name="title" required maxLength={120} placeholder="Vercel subscription" /></label>
              <label>Amount
                <span className="money-in">
                  <select name="currency" defaultValue="SGD" aria-label="Currency">{f.CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
                  <input name="amount" required inputMode="decimal" placeholder="6.00" />
                </span>
                <small>Other currencies are converted to SGD at that day&apos;s rate.</small>
              </label>
              <label>How often<select name="cycle" defaultValue="monthly">
                {Object.entries(f.CYCLES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label>First paid on<input name="date" type="date" required defaultValue={f.today(now)} /></label>
              <label>Category<select name="category" defaultValue="Software">{f.CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label>Paid by<select name="paid_by" defaultValue={user.id}>{users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}</select></label>
              <label>Receipt or invoice (PDF or photo)<ReceiptInput /></label>
              <label>Note<input name="note" maxLength={500} placeholder="Optional" /></label>
            </div>
            <fieldset>
              <legend>Split between</legend>
              <small>Ticked people share it equally. To split unevenly, type each ticked person&apos;s amount.</small>
              <div className="people-pick">
                {users.map((u) => (
                  <div key={u.id} className="pick">
                    <label className="check"><input type="checkbox" name="who" value={u.id} defaultChecked />{u.username}</label>
                    <input name={`share:${u.id}`} inputMode="decimal" placeholder="equal" aria-label={`Custom amount for ${u.username}`} className="short" />
                  </div>
                ))}
              </div>
            </fieldset>
            <button>Save expense</button>
          </form>
        </details>

        {expenses.length === 0 ? (
          <section className="panel empty"><h3>No expenses yet</h3><p>Add your first one above, such as a hosting subscription. Totals, charts and tips appear here.</p></section>
        ) : (
          <>
            <div className="cols">
              <section className="panel"><h3>Spending <small>last 12 months</small></h3><Spend data={months} format={f.money} /></section>
              <section className="panel"><h3>Where it goes <small>last 12 months</small></h3>
                <ul className="hbars money">
                  {categories.map((c) => (
                    <li key={c.name}><span className="name">{c.name}</span>
                      <span className="track"><i style={{ width: `${(c.total / categories[0].total) * 100}%`, background: "#00968A" }} /></span>
                      <b>{f.money(c.total)}</b></li>
                  ))}
                </ul>
              </section>
            </div>

            <div className="cols">
              <section className="panel">
                <h3>Who owes whom</h3>
                {due.length === 0 ? <p className="muted">Everyone is square.</p> : (
                  <ul className="list">
                    {due.map((p) => (
                      <li key={`${p.from}-${p.to}`} className="owe">
                        <span className="what"><strong>{name.get(p.from)}</strong> pays <strong>{name.get(p.to)}</strong> {f.money(p.amount)}</span>
                        <form action={settleAction}>
                          <input type="hidden" name="from" value={p.from} />
                          <input type="hidden" name="to" value={p.to} />
                          <input type="hidden" name="amount" value={(p.amount / 100).toFixed(2)} />
                          <button className="ghost">Mark as paid</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                )}
                {settlements.length > 0 && (
                  <details className="table-toggle">
                    <summary>Payment history</summary>
                    <ul className="list">
                      {settlements.map((s) => (
                        <li key={s.id} className="owe">
                          <span className="what">{s.from} paid {s.to} {f.money(s.amount)}<small>{nice.format(s.created)}</small></span>
                          <form action={settleAction}><input type="hidden" name="undo" value={s.id} /><button className="ghost">Undo</button></form>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
              <section className="panel">
                <h3>Ways to save</h3>
                {tips.length === 0 ? <p className="muted">Nothing stands out right now. Tips appear when subscriptions overlap, go unchecked for 3 months, or spending jumps.</p> : (
                  <ul className="tips">
                    {tips.map((t) => (
                      <li key={t.title}><strong>{t.title}</strong><p>{t.text}</p>
                        {t.keep && <Op id={t.keep} op="keep" className="ghost">Yes, still using it</Op>}</li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {running.length > 0 && (
              <section className="panel">
                <h3>What if we cancel? <small>tick and see, nothing changes</small></h3>
                <form className="whatif">
                  {running.map((e) => (
                    <label key={e.id} className="check"><input type="checkbox" name="drop" value={e.id} defaultChecked={dropped.includes(e.id)} />
                      {e.title} <small>{f.money(f.perMonth(e))}/mo</small></label>
                  ))}
                  <button className="ghost">Show savings</button>
                </form>
                {dropped.length > 0 && (
                  <p className="verdict fine" role="status">You would save {f.money(saving)} a month, {f.money(saving * 12)} a year. New monthly total: {f.money(monthly - saving)}.</p>
                )}
              </section>
            )}

            {groups.map(([title, list]) => (
              <section key={title} className="panel">
                <h3>{title} <small>{list.length}</small></h3>
                {list.map((e) => (
                  <details key={e.id} className="expense">
                    <summary>
                      <span className="what"><strong>{e.title}</strong>
                        <small>{e.category} · paid by {e.payer} · {e.cycle === "once" ? date(e.started) : `since ${date(e.started)}`}{e.ended ? ` · stopped ${date(e.ended)}` : ""}</small></span>
                      {e.receipts.length > 0 && <small>{e.receipts.length} receipt{e.receipts.length > 1 ? "s" : ""}</small>}
                      <b>{e.currency !== "SGD" && <small>{f.foreign(e.original, e.currency)}</small>}{f.money(e.amount)}{e.cycle === "monthly" ? " / month" : e.cycle === "yearly" ? " / year" : ""}</b>
                    </summary>
                    <div className="expense-body">
                      {e.currency !== "SGD" && (
                        <p>Billed as {f.foreign(e.original, e.currency)}, converted at 1 {e.currency} = S${Number(e.rate.toFixed(e.rate < 0.1 ? 6 : 4))}.</p>
                      )}
                      <p>Split: {e.shares.map((s) => `${s.who} ${f.money(s.amount)}`).join(" · ")}{e.cycle !== "once" && " each time"}</p>
                      {e.note && <p className="muted">{e.note}</p>}
                      {e.receipts.length > 0 && (
                        <ul className="receipts">{e.receipts.map((r) => <li key={r.id}><a href={`/finance/receipt/${r.id}`}>{r.name}</a></li>)}</ul>
                      )}
                      <div className="actions">
                        <form action={expenseAction}>
                          <input type="hidden" name="id" value={e.id} />
                          <input type="hidden" name="op" value="receipt" />
                          <span><ReceiptInput required aria-label={`Receipt for ${e.title}`} /></span>
                          <button className="ghost">Upload receipt</button>
                        </form>
                        {f.isRunning(e, now) && <Op id={e.id} op="stop" className="ghost">Stop subscription</Op>}
                        <details className="confirm">
                          <summary>Delete</summary>
                          <Op id={e.id} op="delete" className="danger">Yes, delete it and its receipts</Op>
                        </details>
                      </div>
                    </div>
                  </details>
                ))}
              </section>
            ))}
          </>
        )}
      </main>
    </>
  );
}
