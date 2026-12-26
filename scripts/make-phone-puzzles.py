"""Picks the puzzles that ship with the phone version of Coach.

Input: a shard of https://huggingface.co/datasets/Lichess/chess-puzzles (CC0), as parquet.
Usage: python3 scripts/make-phone-puzzles.py train-00000-of-00003.parquet

Every theme gets puzzles at every level from 500 to 2100, so that sessions on one theme
don't run dry, and the levels most people play at get a few more of everything.
"""

import json
import random
import sys
from collections import defaultdict
from pathlib import Path

import pyarrow.compute as pc
import pyarrow.parquet as pq

OUT = Path(__file__).parent.parent / "src/phone/data/puzzles.json"
# The themes Coach offers (PICKABLE_THEMES in CoachPuzzles.tsx).
THEMES = """fork pin skewer hangingPiece trappedPiece discoveredAttack doubleCheck deflection
attraction clearance interference xRayAttack intermezzo quietMove defensiveMove zugzwang
capturingDefender mateIn1 mateIn2 mateIn3 backRankMate smotheredMate kingsideAttack
queensideAttack exposedKing sacrifice advancedPawn promotion endgame rookEndgame pawnEndgame
bishopEndgame knightEndgame queenEndgame""".split()
STEP = 100
PER_CELL = 24
MIXED_PER_LEVEL = 120

table = pq.read_table(
    sys.argv[1],
    columns=["PuzzleId", "FEN", "Moves", "Rating", "RatingDeviation", "Popularity", "NbPlays", "Themes"],
)
good = pc.and_(
    pc.and_(pc.greater_equal(table["Popularity"], 90), pc.greater_equal(table["NbPlays"], 500)),
    pc.and_(
        pc.less(table["RatingDeviation"], 90),
        pc.and_(pc.greater_equal(table["Rating"], 500), pc.less(table["Rating"], 2100)),
    ),
)
rows = table.filter(good).to_pylist()
random.seed(1)
random.shuffle(rows)

cells = defaultdict(int)
mixed = defaultdict(int)
picked = []
for r in rows:
    level = r["Rating"] // STEP
    themes = r["Themes"] if isinstance(r["Themes"], list) else r["Themes"].split()
    wanted = [t for t in themes if t in THEMES and cells[t, level] < PER_CELL]
    if not wanted and mixed[level] >= MIXED_PER_LEVEL:
        continue
    if not wanted:
        mixed[level] += 1
    for t in themes:
        cells[t, level] += 1
    picked.append((r["PuzzleId"], r["FEN"], r["Moves"], r["Rating"], themes))

names = sorted({t for p in picked for t in p[4]})
picked.sort(key=lambda p: (p[3], p[0]))
OUT.parent.mkdir(exist_ok=True)
OUT.write_text(
    json.dumps(
        {"themes": names, "puzzles": [[*p[:4], [names.index(t) for t in p[4]]] for p in picked]},
        separators=(",", ":"),
    )
)
print(len(picked), "puzzles,", OUT.stat().st_size // 1024, "KB")
thin = sorted((n, t, lv * STEP) for (t, lv), n in cells.items() if t in THEMES and n < 8)
print("thin cells:", len(thin), thin[:12])
