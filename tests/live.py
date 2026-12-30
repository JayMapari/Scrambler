"""Opt-in checks against the local combined server. Never print tokens or response bodies."""
import argparse
import json
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, HTTPRedirectHandler, ProxyHandler, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--gemini", action="store_true", help="Send two synthetic Gemini requests")
    parser.add_argument("--cognito", action="store_true", help="Verify SCRAMBLER_TEST_ACCESS_TOKEN")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    opener = build_opener(NoRedirect, ProxyHandler({}))

    def check(path, payload=None, token=None, expected=200):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        req = Request(origin + path, data=json.dumps(payload).encode() if payload else None, headers=headers)
        try:
            with opener.open(req, timeout=60) as response:
                status = response.status
                result = json.load(response) if path != "/" else response.read()
        except HTTPError as error:
            status, result = error.code, None
        except (URLError, OSError, ValueError) as error:
            raise SystemExit(f"{path} failed ({type(error).__name__})") from None
        print(path, status, flush=True)
        if status != expected:
            raise SystemExit(f"Expected HTTP {expected}")
        return result

    if b'id="root"' not in check("/"):
        raise SystemExit("Missing frontend")
    check("/healthz")
    check("/readyz")
    if "/api/v1/projects" not in check("/openapi.json")["paths"]:
        raise SystemExit("Missing project API")
    check("/api/v1/projects", expected=401)
    token = None
    if args.cognito:
        token = os.environ.get("SCRAMBLER_TEST_ACCESS_TOKEN")
        if not token:
            raise SystemExit("Supply a short-lived Cognito test access token in the environment")
        check("/api/v1/me", token=token)
        check("/api/v1/projects", token=token)
    if args.gemini:
        requirement = "Guests can browse products without signing in."
        source = requirement + " No online payments."
        draft = check("/api/v1/analysis", {"source": source}, token)
        criterion = check("/api/v1/criterion", {"requirement": requirement}, token)
        if not criterion.get("text", "").strip():
            raise SystemExit("Missing criterion")
        items = draft["items"]
        if not any(i["status"] != "Excluded" and "Guests" in i["source"] for i in items):
            raise SystemExit("Guest browsing was not preserved")
        if not any(i["status"] == "Excluded" and "payments" in i["source"] for i in items):
            raise SystemExit("Payment exclusion was not separated")
        print("Guest access, payment exclusion and criterion draft passed")


if __name__ == "__main__":
    main()
