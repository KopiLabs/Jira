import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "./db.js";
import * as core from "./core.js";

export async function currentUser() {
  const token = (await cookies()).get("session")?.value;
  return token ? core.sessionUser(await getDb(), token) : undefined;
}

// Call at the top of every page and action.
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return { user, db: await getDb() };
}

export async function signIn(userId) {
  const { token, expires } = await core.createSession(await getDb(), userId);
  const secure = (await headers()).get("x-forwarded-proto") === "https";
  (await cookies()).set("session", token, { httpOnly: true, sameSite: "lax", secure, path: "/", expires });
}
