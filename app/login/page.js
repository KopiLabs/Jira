import Link from "next/link";
import { authenticate } from "../../lib/actions.js";

export default async function Login({ searchParams }) {
  const { error, new: isNew } = await searchParams;
  const other = isNew ? ["Have an account?", "Log in", "/login"] : ["New here?", "Sign up", "/login?new=1"];
  return (
    <main className="auth">
      <nav>
        <span className="brand"><img src="/icon.svg" alt="" width="36" height="36" />Corkboard</span>
        <span>{other[0]} <Link href={other[2]}><strong>{other[1]}</strong></Link></span>
      </nav>
      <div className="stage">
        <i /><i /><i />
        <section className="ticket">
          <h1>{isNew ? "Join your team" : "Welcome back"}</h1>
          <p>{isNew ? "Set up your account and start moving work." : "Log in to pick up where you left off."}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <form action={authenticate} className="stack">
            <input type="hidden" name="mode" value={isNew ? "register" : "login"} />
            <label>Username <input name="username" required autoComplete="username" /></label>
            <label>Password <input name="password" type="password" required minLength={8}
              autoComplete={isNew ? "new-password" : "current-password"} /></label>
            {isNew && <label>Invite code <input name="invite" /></label>}
            <button>{isNew ? "Create account" : "Log in"}</button>
          </form>
          <p className="foot">{isNew ? "Ask a teammate for the invite code." : "Forgot your password? Ask whoever runs your Corkboard."}</p>
        </section>
      </div>
    </main>
  );
}
