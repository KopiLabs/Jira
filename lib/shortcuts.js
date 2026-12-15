"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

// C new issue, B board, L backlog, H home, / search. Ignored while typing.
export default function Shortcuts({ base }) {
  const router = useRouter();
  useEffect(() => {
    function onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (e.target.closest?.("input, textarea, select, [contenteditable=true]")) return;
      const key = e.key.toLowerCase();
      if (key === "/") {
        e.preventDefault();
        return document.querySelector(".top input")?.focus();
      }
      const to = { h: "/", c: base && `${base}/new`, b: base, l: base && `${base}/backlog` }[key];
      if (to) router.push(to);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, base]);
  return null;
}
