#!/usr/bin/env python3
"""Golden-dataset evaluation runner (platform_300 §13).

Runs eval/golden_qa.jsonl through the live backend's chat pipeline and scores
answers on expected-fact coverage + abstention correctness. Requires the
backend on :8798 and a registered+verified test user via env vars.

Usage:
  RAMA_EVAL_USER=... RAMA_EVAL_PASS=... python eval/run_golden.py [--limit N]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request

BASE = os.environ.get("RAMA_BASE", "http://127.0.0.1:8798")
GOLDEN = os.path.join(os.path.dirname(__file__), "golden_qa.jsonl")


def _req(path, method="GET", body=None, cookie=None, csrf=None):
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header("Content-Type", "application/json")
    if cookie:
        req.add_header("Cookie", f"rama_session={cookie}")
    if csrf:
        req.add_header("x-csrf-token", csrf)
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(req, data=data, timeout=300) as r:
        return json.loads(r.read())


def login(user: str, password: str):
    # register-or-login: try login first
    try:
        r = _req("/api/auth/login", "POST", {"username": user, "password": password})
    except Exception:
        r = _req("/api/auth/register", "POST", {
            "first_name": "Eval", "last_name": "Runner", "username": user,
            "email": f"{user}@eval.local", "password": password,
            "confirm_password": password})
    return r["csrf_token"], r.get("user", {})


def cookie_from_login(user: str, password: str):
    # urllib doesn't expose Set-Cookie; re-login capturing header
    req = urllib.request.Request(BASE + "/api/auth/login", method="POST",
                                 data=json.dumps({"username": user, "password": password}).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=30)
    except Exception:
        pass
    # fall back: session endpoint after login won't work without cookie; use /api/v3 login which also sets cookie
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()
    user = os.environ.get("RAMA_EVAL_USER", "eval_runner")
    pw = os.environ.get("RAMA_EVAL_PASS", "eval-password-12345")

    # v3 login returns csrf + sets cookie; use http.cookiejar for correctness
    import http.cookiejar
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

    def call(path, method="GET", body=None, csrf=None):
        req = urllib.request.Request(BASE + path, method=method,
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Content-Type": "application/json",
                                              **({"x-csrf-token": csrf} if csrf else {})})
        with opener.open(req, timeout=600) as r:
            return json.loads(r.read())

    try:
        r = call("/api/v3/account/login", "POST", {"username": user, "password": pw})
    except Exception:
        r = call("/api/v3/account/register", "POST", {
            "username": user, "email": f"{user}@eval.local", "password": pw,
            "confirm_password": pw, "first_name": "Eval", "last_name": "Runner"})
    csrf = r["csrf_token"]

    cases = [json.loads(l) for l in open(GOLDEN) if l.strip()]
    if args.limit:
        cases = cases[: args.limit]

    results = []
    for case in cases:
        q = case["question"]
        try:
            ans = call("/api/v3/chat/compare", "POST", {"question": q}, csrf=csrf)
            text = (ans.get("primary") or {}).get("answer", "")
        except Exception as exc:
            text, ans = "", {"error": str(exc)}
        low = text.lower()
        hits = [f for f in case.get("expected_facts", []) if f.lower() in low]
        coverage = len(hits) / max(1, len(case.get("expected_facts", [])))
        abstained = not text.strip() or any(w in low for w in ("cannot answer", "insufficient", "don't have enough"))
        ok = (abstained if case.get("unanswerable") else coverage >= 0.5)
        results.append({"question": q, "coverage": round(coverage, 2), "ok": ok,
                        "chars": len(text), "error": ans.get("error")})
        print(f"[{'PASS' if ok else 'FAIL'}] {q[:60]}  cov={coverage:.0%} chars={len(text)}")

    passed = sum(r["ok"] for r in results)
    print(f"\n{passed}/{len(results)} passed ({passed/len(results):.0%})")
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
