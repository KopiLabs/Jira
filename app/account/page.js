import { requireUser } from "../../lib/auth.js";
import { savePassword } from "../../lib/actions.js";
import { Header } from "../../lib/ui.js";

export default async function Account({ searchParams }) {
  const { user } = await requireUser();
  const { error, saved } = await searchParams;
  return (
    <>
      <Header user={user} title="Account" />
      <main>
        <h2>Change password</h2>
        {error && <p className="error" role="alert">{error}</p>}
        {saved && <p role="status">Password changed. Other devices are signed out.</p>}
        <form action={savePassword} className="stack panel">
          <label>Current password<input name="current" type="password" required autoComplete="current-password" /></label>
          <label>New password<input name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
          <button>Change password</button>
        </form>
      </main>
    </>
  );
}
