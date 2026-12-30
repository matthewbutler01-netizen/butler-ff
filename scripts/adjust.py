"""Second stage of the weekly projection: a small linear model per position that corrects model.py's first estimate
with recent expected points (usage), scoring form, snap share, matchup and last season.

Coefficients live in scripts/adjust.json and are fitted by scripts/train_adjust.py on LAST season only, so projections
for this season's past weeks (Report Card, backtest) never use this season's results. No betting inputs.
"""
import json, math, os

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "adjust.json")
FEATURES = ["base", "xp", "xp3", "form", "form3", "snap3", "snap1", "matchup", "home", "tgt_share", "prev", "depth", "env", "trend"]
AVAIL = {"": 1.0, "Q": 0.92, "D": 0.15}
LO, HI = 2.0, 4.0            # below LO points the first estimate stands; the correction phases in up to HI


def ppr(c):
    return (c["pass_yd"] * 0.04 + c["pass_td"] * 4 - c["int"] * 2 + c["rush_yd"] * 0.1 + c["rush_td"] * 6
            + c["rec"] + c["rec_yd"] * 0.1 + c["rec_td"] * 6 - c["fum"] * 2)


def _line(h):
    return (h[0] * 0.04 + h[1] * 4 - h[2] * 2 + h[3] * 0.1 + h[4] * 6 + h[5] + h[6] * 0.1 + h[7] * 6 - h[8] * 2)


def _recent(by_week, week, f):
    return [f(by_week[k]) for k in sorted(by_week, key=int) if int(k) < week]


def _wmean(v, d):
    if not v:
        return None
    w = [d ** (len(v) - 1 - i) for i in range(len(v))]
    return sum(a * b for a, b in zip(v, w)) / sum(w)


def features(p, week, off_f, def_f):
    """Feature list for one player dict from model.py; everything comes from weeks before `week`."""
    base, a = ppr(p["wk"]["c"]), AVAIL.get(p["tag"], 0.0)
    pts = _recent(p["h"], week, _line)
    xp = _recent(p["xp"], week, lambda x: x[0])
    sn = _recent(p["sn"], week, float)
    num = lambda v: 0.0 if v is None or (isinstance(v, float) and math.isnan(v)) else float(v)
    pts_or = lambda v: base if v is None else v * a
    d = p["dc"][-1:] if p["dc"] else ""
    return [base, pts_or(_wmean(xp, 0.85)), pts_or(_wmean(xp[-3:], 1)), pts_or(_wmean(pts, 0.9)), pts_or(_wmean(pts[-3:], 1)),
            num(_wmean(sn[-3:], 1)), num(sn[-1] if sn else None), p["wk"]["m"], 1.0 if p["wk"]["home"] else 0.0, num(p["ts"]),
            pts_or(_line(p["pv"]) if p["pv"] else None), float(d) if d.isdigit() else 5.0,
            off_f[p["t"]] * def_f[p["wk"]["opp"]], num(p["tr"])]


def load():
    with open(PATH) as f:
        m = json.load(f)
    assert m["features"] == FEATURES, "adjust.json was fitted with other features: run scripts/train_adjust.py"
    return m["pos"]


def apply(p, model, week, off_f, def_f):
    """Scale this week's projected stat line so its PPR total matches the corrected projection."""
    if not p["wk"]["opp"] or p["p"] not in model:
        return
    x = features(p, week, off_f, def_f)
    base = x[0]
    if base <= LO:
        return
    m = model[p["p"]]
    new = m["b0"] + sum(b * v for b, v in zip(m["b"], x))
    share = min(1.0, (base - LO) / (HI - LO))
    f = min(1.75, max(0.5, 1 + share * (new / base - 1)))
    p["wk"]["c"] = {k: round(v * f, 2) for k, v in p["wk"]["c"].items()}
