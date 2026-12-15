#!/usr/bin/env bash
# Download everything recorded about signed-in users into ~/immi-users/:
#   users.jsonl  email, first seen, last seen, days active, sign-ins
#   usage.jsonl  per account per day: which views / features, how many times
#   snaps.jsonl  latest profile summary per account (age, scores, occupation...)
#   asks.jsonl   every AI 咨询 question with its answer, sources and checks
# Then prints a short summary. Rows are keyed by the account hash (user:<sub>,
# snap:<sub>, use:<sub>:<day>), so they join on <sub>.
# workers.dev, not api.ausimmitool.com: the JCU firewall intercepts the new domain.
# Needs the admin token in ~/.immi-admin-token. Never commit ~/immi-users.
set -euo pipefail
API=https://immi-occupation-match.yyxr75.workers.dev/admin/export
OUT=~/immi-users
mkdir -p "$OUT"; chmod 700 "$OUT"
TOK=$(tr -d '\n' < ~/.immi-admin-token)

for kind in users usage snaps asks; do
  : > "$OUT/$kind.jsonl"
  cursor=""
  while :; do
    page=$(curl -s -X POST "$API" -H "Origin: https://ausimmitool.com" \
             -H "authorization: Bearer $TOK" -d "{\"kind\":\"$kind\",\"cursor\":\"$cursor\"}")
    python3 -c 'import json,sys
d = json.load(sys.stdin)
if not d.get("ok"): sys.exit("export failed: " + str(d))
for r in d["rows"]: print(json.dumps(r, ensure_ascii=False))' <<<"$page" >> "$OUT/$kind.jsonl"
    cursor=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["cursor"] or "")' <<<"$page")
    [ -z "$cursor" ] && break
  done
done

python3 - "$OUT" <<'PY'
import json, sys, collections, os
out = sys.argv[1]
load = lambda k: [json.loads(l) for l in open(os.path.join(out, k + ".jsonl"), encoding="utf-8") if l.strip()]
users, usage, snaps, asks = (load(k) for k in ("users", "usage", "snaps", "asks"))
print(f"{len(users)} users, {len(snaps)} profiles, {len(asks)} AI questions -> {out}")
tot = collections.Counter()
for u in usage:
    tot.update({k: v for k, v in u.items() if k != "key"})
if tot:
    print("feature use:", ", ".join(f"{k} {v}" for k, v in tot.most_common(12)))
occ = collections.Counter(str(s.get("profile", {}).get("目标职业")) for s in snaps)
if occ:
    print("target occupations:", ", ".join(f"{k} {v}" for k, v in occ.most_common(8)))
PY
