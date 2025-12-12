# randonautica_backend.py
"""
Randonautica backend with coin economy, journey reviews, media uploads.
"""

import os
import math
import random
import json
import shutil
from typing import List, Optional
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, Query, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ---------------------- CONFIG ----------------------
CONFIG = {
    "costs": {
        "random": 10,
        "spooky": 50,
        "adventure": 50,
        "holy": 50,
        "death": 50,
        "surprise": 70
    },
    "reward_for_journey": 30,
    "max_files_per_review": 5,

    "uploads_dir": "uploads",
    "coins_file": "coins.json",
    "journeys_file": "journeys.json",

    "max_samples": 20
}

Path(CONFIG["uploads_dir"]).mkdir(parents=True, exist_ok=True)

# ---------------------- STORAGE HELPERS ----------------------
def read_json(path: str, default):
    try:
        if not os.path.exists(path):
            return default
        with open(path, "r") as f:
            return json.load(f)
    except:
        return default

def write_json(path: str, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, path)

# Init coins
if not os.path.exists(CONFIG["coins_file"]):
    write_json(CONFIG["coins_file"], {"balance": 500})

# Init journeys
if not os.path.exists(CONFIG["journeys_file"]):
    write_json(CONFIG["journeys_file"], [])

# ---------------------- FASTAPI ----------------------
app = FastAPI(title="Randonautica Coins Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------- UTILS ----------------------
def get_balance():
    return read_json(CONFIG["coins_file"], {"balance": 0})["balance"]

def set_balance(b):
    write_json(CONFIG["coins_file"], {"balance": b})

def add_balance(amount):
    new = get_balance() + amount
    set_balance(new)
    return new

EARTH = 6371000.0

def random_point_simple(lat, lon, radius_deg, u, bearing):
    dlat = radius_deg * math.cos(bearing)
    dlon = radius_deg * math.sin(bearing) / max(0.000001, math.cos(math.radians(lat)))
    return lat + dlat, lon + dlon

# ---------------------- MODELS ----------------------
class GenerateReq(BaseModel):
    lat: float
    lon: float
    mode: str
    samples: int

class CoinResp(BaseModel):
    balance: int

# ---------------------- ENDPOINTS ----------------------
@app.get("/config")
async def config_endpoint():
    return {
        "costs": CONFIG["costs"],
        "reward": CONFIG["reward_for_journey"],
        "max_files": CONFIG["max_files_per_review"]
    }

@app.get("/balance", response_model=CoinResp)
async def balance():
    return {"balance": get_balance()}

@app.post("/spend_generate")
async def spend_generate(req: GenerateReq):
    mode = req.mode.lower()
    samples = max(1, min(req.samples, CONFIG["max_samples"]))

    if mode not in CONFIG["costs"]:
        raise HTTPException(400, "Invalid mode")

    cost = CONFIG["costs"][mode]
    bal = get_balance()

    if bal < cost:
        raise HTTPException(402, f"Not enough coins. Need {cost}, You have {bal}")

    # deduct
    set_balance(bal - cost)

    radius_map = {
        "random": 0.002,
        "spooky": 0.005,
        "adventure": 0.004,
        "holy": 0.0015,
        "death": 0.006,
        "surprise": 0.006
    }

    r = radius_map[mode]

    points = []
    for _ in range(samples):
        u = random.random()
        b = random.random() * 2 * math.pi
        plat, plon = random_point_simple(req.lat, req.lon, r, u, b)
        points.append({
            "lat": plat,
            "lon": plon,
            "method": mode,
            "link": f"https://www.google.com/maps/search/?api=1&query={plat},{plon}"
        })

    return {"points": points, "balance": get_balance(), "cost": cost}

@app.post("/submit_review")
async def submit_review(
    journey_title: str = Form(...),
    journey_text: str = Form(...),
    journey_lat: float = Form(...),
    journey_lon: float = Form(...),
    files: Optional[List[UploadFile]] = File(None)
):
    if not journey_title.strip():
        raise HTTPException(400, "Title required")

    if not journey_text.strip():
        raise HTTPException(400, "Text required")

    files = files or []
    if len(files) == 0:
        raise HTTPException(400, "At least 1 image & 1 video required")

    images = []
    videos = []
    saved = []

    journeys = read_json(CONFIG["journeys_file"], [])
    jid = len(journeys) + 1
    ts = datetime.utcnow().strftime("%Y%m%d%H%M%S")

    jdir = os.path.join(CONFIG["uploads_dir"], f"journey_{jid}_{ts}")
    os.makedirs(jdir, exist_ok=True)

    for f in files:
        fname = f.filename
        ctype = f.content_type

        ext = os.path.splitext(fname)[1] or ".dat"

        newname = f"{len(saved) + 1}_{fname}"
        dest = os.path.join(jdir, newname)

        with open(dest, "wb") as out:
            shutil.copyfileobj(f.file, out)

        saved.append({"path": dest, "type": ctype})

        if ctype.startswith("image"):
            images.append(dest)
        if ctype.startswith("video"):
            videos.append(dest)

    if len(images) < 1 or len(videos) < 1:
        shutil.rmtree(jdir)
        raise HTTPException(400, "Must include at least 1 IMAGE and 1 VIDEO")

    entry = {
        "id": jid,
        "title": journey_title,
        "text": journey_text,
        "lat": journey_lat,
        "lon": journey_lon,
        "files": saved,
        "images": len(images),
        "videos": len(videos),
        "timestamp": datetime.utcnow().isoformat()
    }

    journeys.append(entry)
    write_json(CONFIG["journeys_file"], journeys)

    reward = CONFIG["reward_for_journey"]
    new_bal = add_balance(reward)

    return {
        "status": "ok",
        "reward": reward,
        "balance": new_bal,
        "journey_id": jid
    }

@app.get("/journeys")
async def all_journeys():
    return read_json(CONFIG["journeys_file"], [])

# Run Server
if __name__ == "__main__":
    import uvicorn
    uvicorn.run("randonautica_backend:app", host="0.0.0.0", port=8000, reload=True)
