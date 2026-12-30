"""Fit scripts/adjust.json on one finished season. Run once a year, before the new season starts.

Usage: SEASON=2025 scripts/fetch_data.sh && python3 scripts/train_adjust.py data 2025
Each week 2-17 is projected by model.py from earlier weeks only (correction off), then a ridge regression per position
maps those projections and usage signals to the PPR points players scored. Players who didn't play are left out.
"""
import json, os, subprocess, sys, tempfile
import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import adjust

DATA, SEASON = sys.argv[1], int(sys.argv[2])
wk = pd.read_csv(f"{DATA}/week.csv", low_memory=False)
wk = wk[(wk.season == SEASON) & (wk.season_type == "REG")]
act = {(r.player_id, r.week): float(r.fantasy_points_ppr) for r in wk.itertuples()}
rows = {}
for W in range(2, 18):
    with tempfile.TemporaryDirectory() as tmp:
        dst = os.path.join(tmp, "d.json")
        subprocess.run([sys.executable, "-I", os.path.join(HERE, "model.py"), DATA, dst], check=True, stdout=subprocess.DEVNULL,
                       env=dict(os.environ, SEASON=str(SEASON), BT_LAST_WEEK=str(W - 1), M_ADJUST="0"))
        D = json.load(open(dst))
    for p in D["players"]:
        if p["wk"]["opp"] and (p["id"], W) in act:
            x = adjust.features(p, W, D["meta"]["offF"], D["meta"]["defF"])
            if x[0] >= 3:
                rows.setdefault(p["p"], []).append((W, x, act[(p["id"], W)]))

def ridge(X, y, lam):
    mu, sd = X.mean(0), X.std(0) + 1e-9
    Z = (X - mu) / sd
    b = np.linalg.solve(Z.T @ Z + lam * np.eye(Z.shape[1]), Z.T @ (y - y.mean())) / sd
    return b, y.mean() - b @ mu

out = {}
for pos, r in sorted(rows.items()):
    W, X, y = np.array([a[0] for a in r]), np.array([a[1] for a in r]), np.array([a[2] for a in r])
    def cv(lam):   # leave one week out
        e = 0.0
        for w in set(W):
            b, b0 = ridge(X[W != w], y[W != w], lam)
            e += ((X[W == w] @ b + b0 - y[W == w]) ** 2).sum()
        return e
    lam = min(np.logspace(0, 4, 17), key=cv)
    b, b0 = ridge(X, y, lam)
    out[pos] = {"b0": round(float(b0), 5), "b": [round(float(v), 6) for v in b], "n": len(y), "lambda": round(float(lam), 1)}
    print(pos, len(y), "player-games, lambda", round(float(lam), 1))
json.dump({"season": SEASON, "features": adjust.FEATURES, "pos": out}, open(adjust.PATH, "w"), indent=1)
