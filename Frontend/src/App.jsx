// App.jsx
import React, { useState, useEffect, useRef } from "react";
import "./index.css";

/*
  Full-featured merged App.jsx:
  - Passcode + banished alarm (PASSCODE constant)
  - Intro screen (Null Point) with fog/flicker
  - Coin HUD stored in localStorage with backend sync (if available)
  - Confirmation modal before spending coins
  - Fullscreen Review Modal (title + text + ≥1 image + ≥1 video) required to earn reward
  - Uses /config, /balance, /spend_generate, /submit_review if backend present; otherwise falls back
*/

export default function App() {
  // -------- CONFIG ----------
  const PASSCODE = "NullG0dOO1"; // change as needed
  const LOCAL_STORAGE_KEY = "nullpoint_balance";
  const LOCAL_LAST_GENERATED = "nullpoint_last_generated";

  // default costs/rewards (used if /config not reachable)
  const DEFAULT_CONFIG = {
    costs: { random: 10, spooky: 50, adventure: 50, holy: 50, death: 50, surprise: 70 },
    reward_for_journey: 30,
    max_files_per_review: 5,
  };

  // ---------------------------
  // App state
  // ---------------------------
  const [lat, setLat] = useState(19.2014865);
  const [lon, setLon] = useState(72.8211404);
  const [mode, setMode] = useState("random");
  const [samples, setSamples] = useState(3);
  const [points, setPoints] = useState([]);
  const [loading, setLoading] = useState(false);

  // auth & intro
  const [authOpen, setAuthOpen] = useState(true);
  const [authValue, setAuthValue] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [banished, setBanished] = useState(false);
  const [showIntro, setShowIntro] = useState(true);

  // alarm audio refs
  const audioCtxRef = useRef(null);
  const oscRef = useRef(null);
  const lfoRef = useRef(null);

  // config & coins
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [balance, setBalance] = useState(() => {
    const b = parseInt(localStorage.getItem(LOCAL_STORAGE_KEY));
    return Number.isFinite(b) ? b : 500;
  });

  // UI modals
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmCost, setConfirmCost] = useState(0);
  const [confirmMode, setConfirmMode] = useState(null);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  // review fields
  const [reviewTitle, setReviewTitle] = useState("");
  const [reviewText, setReviewText] = useState("");
  const [imageFiles, setImageFiles] = useState([]); // FileList -> array
  const [videoFiles, setVideoFiles] = useState([]);

  // last generated metadata for review (saved in localStorage)
  const [lastGeneratedMeta, setLastGeneratedMeta] = useState(() => {
    try {
      const raw = localStorage.getItem(LOCAL_LAST_GENERATED);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  });

  // helper: save balance locally and update state
  function persistBalance(newBal) {
    setBalance(newBal);
    try { localStorage.setItem(LOCAL_STORAGE_KEY, String(newBal)); } catch {}
  }

  // ---------------------------
  // startup: fetch config & balance from backend if available
  // ---------------------------
  useEffect(() => {
    // intro fade
    const t = setTimeout(() => setShowIntro(false), 3600);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    async function fetchConfigAndBalance() {
      try {
        const cfgResp = await fetch("/config"); // optional
        if (cfgResp.ok) {
          const cfg = await cfgResp.json();
          setConfig(cfg);
        }
      } catch (e) {
        // fallback to DEFAULT_CONFIG
      }

      try {
        const bResp = await fetch("/balance");
        if (bResp.ok) {
          const bd = await bResp.json();
          if (bd && typeof bd.balance === "number") {
            persistBalance(bd.balance);
          }
        }
      } catch (e) {
        // keep local balance
      }
    }
    fetchConfigAndBalance();
  }, []);

  // ---------------------------
  // Alarm (banish) functions (WebAudio)
  // ---------------------------
  function startAlarm() {
    try {
      if (audioCtxRef.current) return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;

      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = 200;

      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 5.5;

      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 60;

      // connect lfo to osc frequency for tremor
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      const gain = ctx.createGain();
      gain.gain.value = 0.12;

      // waveshaper mild distortion
      function makeDistortionCurve(amount = 20) {
        const n = 44100;
        const curve = new Float32Array(n);
        const deg = Math.PI / 180;
        for (let i = 0; i < n; ++i) {
          const x = (i * 2) / n - 1;
          curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
        }
        return curve;
      }
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeDistortionCurve(8);
      shaper.oversample = "2x";

      osc.connect(shaper);
      shaper.connect(gain);
      gain.connect(ctx.destination);

      lfo.start();
      osc.start();

      oscRef.current = osc;
      lfoRef.current = lfo;
    } catch (err) {
      console.warn("Alarm failed:", err);
    }
  }

  function stopAlarm() {
    try {
      if (!audioCtxRef.current) return;
      if (oscRef.current) try { oscRef.current.stop(); } catch {}
      if (lfoRef.current) try { lfoRef.current.stop(); } catch {}
      audioCtxRef.current.close?.();
    } catch (e) {
      console.warn("Stop alarm error", e);
    } finally {
      audioCtxRef.current = null;
      oscRef.current = null;
      lfoRef.current = null;
    }
  }

  // ---------------------------
  // Auth: tryUnlock
  // ---------------------------
  function tryUnlock(e) {
    e?.preventDefault?.();
    if (authValue === PASSCODE) {
      setUnlocked(true);
      setAuthOpen(false);
    } else {
      setBanished(true);
      setAuthOpen(false);
      startAlarm();
    }
  }

  // ---------------------------
  // Generate flow: show confirmation modal first (confirmOpen)
  // ---------------------------
  function onGenerateClick() {
    // Determine cost (from config or defaults)
    const modeKey = mode === "surprise" ? "surprise" : mode;
    const cost = (config && config.costs && (config.costs[modeKey] ?? config.costs.random)) ?? DEFAULT_CONFIG.costs[modeKey];
    setConfirmCost(cost);
    setConfirmMode(modeKey);
    setConfirmOpen(true);
  }

  async function confirmAndGenerate() {
    setConfirmOpen(false);
    // check balance
    if (balance < confirmCost) {
      alert(`Insufficient coins (${balance}). You need ${confirmCost} to do this.`);
      return;
    }

    setLoading(true);

    // call backend spend_generate if available; fallback: simple local generation + deduct
    try {
      const payload = { lat: parseFloat(lat), lon: parseFloat(lon), mode: confirmMode, samples: parseInt(samples) || 1 };
      let resp = null;
      try {
        resp = await fetch("/spend_generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        resp = null;
      }

      if (resp && resp.ok) {
        const body = await resp.json();
        setPoints(body.points || []);
        if (typeof body.balance === "number") persistBalance(body.balance);
        else persistBalance(balance - confirmCost);
        // store last generated for review
        const meta = { mode: confirmMode, samples: payload.samples, points: body.points || [] };
        setLastGeneratedMetaAndPersist(meta);
      } else {
        // fallback local generation + local deduct
        const generated = localGenerate(parseFloat(lat), parseFloat(lon), confirmMode, parseInt(samples || 1));
        setPoints(generated);
        persistBalance(balance - confirmCost);
        const meta = { mode: confirmMode, samples: parseInt(samples || 1), points: generated };
        setLastGeneratedMetaAndPersist(meta);
      }
    } catch (e) {
      alert("Generation failed: " + (e.message || e));
    } finally {
      setLoading(false);
    }

    // Open review modal (force user to review to earn reward)
    setReviewOpen(true);
  }

  // ---------------------------
  // Local generation fallback (same behaviour used earlier)
  // ---------------------------
  function localGenerate(latN, lonN, modeKey, samplesN) {
    const modeRadius = {
      random: 0.002,
      spooky: 0.005,
      adventure: 0.004,
      holy: 0.0015,
      death: 0.006,
      surprise: 0.006,
    };
    const r = modeRadius[modeKey] ?? 0.002;
    const pts = [];
    for (let i = 0; i < samplesN; i++) {
      const u = Math.random();
      const bearing = Math.random() * Math.PI * 2;
      const deltaLat = r * Math.cos(bearing);
      const deltaLon = (r * Math.sin(bearing)) / Math.cos((latN * Math.PI) / 180);
      const plat = latN + deltaLat;
      const plon = lonN + deltaLon;
      pts.push({ lat: plat, lon: plon, method: modeKey, link: `https://www.google.com/maps/search/?api=1&query=${plat},${plon}` });
    }
    return pts;
  }

  // persist last generated meta to localStorage
  function setLastGeneratedMetaAndPersist(meta) {
    setLastGeneratedMeta(meta);
    try { localStorage.setItem(LOCAL_LAST_GENERATED, JSON.stringify(meta)); } catch {}
  }

  // ---------------------------
  // Review submit - must include: title, text, >=1 image, >=1 video
  // ---------------------------
  async function handleReviewSubmit() {
    // validations
    if (!lastGeneratedMeta || !lastGeneratedMeta.points || lastGeneratedMeta.points.length === 0) {
      alert("No generated journey found. Generate coordinates first.");
      return;
    }
    if (!reviewTitle.trim()) { alert("Journey title required."); return; }
    if (!reviewText.trim()) { alert("Journey text required."); return; }
    if (!imageFiles || imageFiles.length < 1) { alert("Attach at least one image."); return; }
    if (!videoFiles || videoFiles.length < 1) { alert("Attach at least one video."); return; }

    setReviewSubmitting(true);

    // try backend submit_review
    const form = new FormData();
    form.append("journey_title", reviewTitle);
    form.append("journey_text", reviewText);
    const refPoint = lastGeneratedMeta.points[0];
    form.append("journey_lat", String(refPoint.lat));
    form.append("journey_lon", String(refPoint.lon));

    // append files (limit)
    const maxFiles = config?.max_files_per_review ?? DEFAULT_CONFIG.max_files_per_review;
    let total = 0;
    for (let f of imageFiles) {
      if (total >= maxFiles) break;
      form.append("files", f, f.name);
      total++;
    }
    for (let f of videoFiles) {
      if (total >= maxFiles) break;
      form.append("files", f, f.name);
      total++;
    }

    let usedBackend = false;
    try {
      const resp = await fetch("/submit_review", { method: "POST", body: form });
      if (resp.ok) {
        const body = await resp.json();
        // award from backend
        if (body && typeof body.balance === "number") {
          persistBalance(body.balance);
        } else if (body && typeof body.reward === "number") {
          persistBalance(balance + body.reward);
        } else {
          persistBalance(balance + (config?.reward_for_journey ?? DEFAULT_CONFIG.reward_for_journey));
        }
        usedBackend = true;
        alert(`Review submitted. Reward: ${body.reward ?? config.reward_for_journey ?? DEFAULT_CONFIG.reward_for_journey} coins.`);
      } else {
        const err = await resp.json().catch(() => null);
        alert(err?.detail || "Review submission failed on server. Falling back to local reward.");
      }
    } catch (e) {
      // fallback: locally accept and credit reward
      console.warn("Backend review failed, granting local reward", e);
    }

    if (!usedBackend) {
      persistBalance(balance + (config?.reward_for_journey ?? DEFAULT_CONFIG.reward_for_journey));
      alert(`Review accepted locally. Reward: ${config?.reward_for_journey ?? DEFAULT_CONFIG.reward_for_journey} coins.`);
    }

    // reset review form
    setReviewTitle(""); setReviewText(""); setImageFiles([]); setVideoFiles([]);
    setReviewOpen(false);
    setReviewSubmitting(false);
  }

  // ---------------------------
  // File input handlers (images/videos)
  // ---------------------------
  function onSelectImages(e) {
    const files = Array.from(e.target.files || []);
    setImageFiles(files);
  }
  function onSelectVideos(e) {
    const files = Array.from(e.target.files || []);
    setVideoFiles(files);
  }

  // ---------------------------
  // When banished toggles off, stop alarm
  // ---------------------------
  useEffect(() => {
    if (!banished) stopAlarm();
  }, [banished]);

  // ---------------------------
  // Helper: render coin HUD
  // ---------------------------
  function CoinHUD() {
    return (
      <div className="coin-hud">
        <div className="coin-glow">⍟</div>
        <div className="coin-value">{balance}</div>
      </div>
    );
  }

  // ---------------------------
  // JSX render
  // ---------------------------
  return (
    <div className="app">
      {/* AUTH OVERLAY */}
      {authOpen && (
        <div className="auth-overlay">
          <form className="auth-box" onSubmit={tryUnlock}>
            <h2>Enter Passcode</h2>
            <input
              autoFocus
              placeholder="Passcode"
              type="password"
              value={authValue}
              onChange={(e) => setAuthValue(e.target.value)}
            />
            <div className="auth-actions">
              <button type="submit" className="unlock-btn">Unlock</button>
            </div>
            <p className="auth-hint">This device is private. Enter the code to proceed.</p>
          </form>
        </div>
      )}

      {/* BANISHED SCREEN */}
      {banished && !authOpen && (
        <div className="banished-screen">
          <div className="banished-card">
            <h1>BANISHED</h1>
            <p>You are not permitted here. The alarm is playing.</p>
            <div className="banished-actions">
              <button onClick={() => { stopAlarm(); setBanished(false); setAuthOpen(true); setAuthValue(""); }}>Stop Alarm & Retry</button>
              <button onClick={() => { stopAlarm(); setBanished(false); }}>Stop Alarm</button>
            </div>
          </div>
        </div>
      )}

      {/* INTRO SCREEN */}
      {showIntro && !banished && (
        <div className="intro-screen fade-out">
          <h1 className="intro-title">Null Point</h1>
          <div className="fog-overlay"></div>
        </div>
      )}

      {/* COIN HUD */}
      <CoinHUD />

      {/* MAIN UI */}
      {unlocked && !banished && (
        <>
          <h1 className="main-title">Null Point — Beware</h1>

          <div className="controls-grid">
            <div className="control">
              <label>Latitude</label>
              <input type="number" value={lat} onChange={(e) => setLat(parseFloat(e.target.value))} />
            </div>

            <div className="control">
              <label>Longitude</label>
              <input type="number" value={lon} onChange={(e) => setLon(parseFloat(e.target.value))} />
            </div>

            <div className="control">
              <label>Mode</label>
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="random">random</option>
                <option value="spooky">spooky</option>
                <option value="adventure">adventure</option>
                <option value="holy">holy</option>
                <option value="death">death</option>
                <option value="surprise">🎲 Surprise Mode</option>
              </select>
            </div>

            <div className="control">
              <label>Samples</label>
              <input type="number" value={samples} min="1" max="20" onChange={(e) => setSamples(parseInt(e.target.value || 1))} />
            </div>
          </div>

          <div style={{display:"flex", gap:12, marginTop:14, alignItems:"center"}}>
            <button className="primary-btn" onClick={onGenerateClick} disabled={loading}>
              {loading ? "Working..." : "Generate Coordinates"}
            </button>

            <button className="secondary-btn" onClick={() => { setPoints([]); }}>
              Clear
            </button>

            <div style={{marginLeft:"auto", color:"#ffb8b8"}}>
              <div style={{fontSize:12}}>Cost (this mode)</div>
              <div style={{fontWeight:800, color:"#ff6666"}}>
                {(config?.costs?.[mode === "surprise" ? "surprise" : mode] ?? DEFAULT_CONFIG.costs[mode])} ⍟
              </div>
            </div>
          </div>

          <section style={{marginTop:18}}>
            <h2>Generated Points</h2>
            <ul className="points-list">
              {points.length === 0 && <li className="muted">No points yet — generate to start a journey.</li>}
              {points.map((p,i) => (
                <li key={i}>
                  <div>
                    <div className="pt-method">{p.method}</div>
                    <div className="pt-coords">{p.lat.toFixed(6)}, {p.lon.toFixed(6)}</div>
                  </div>
                  <div>
                    <a className="pt-link" href={p.link} target="_blank" rel="noreferrer">Open</a>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      {/* Locked note (if not unlocked and not banished) */}
      {!unlocked && !authOpen && !banished && (
        <div className="locked-note">
          <p>Access is locked. Enter the passcode to continue.</p>
          <button onClick={() => { setAuthOpen(true); setAuthValue(""); }}>Enter Passcode</button>
        </div>
      )}

      {/* -------------------------
          Confirm Modal (before spend)
         ------------------------- */}
      {confirmOpen && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Confirm Action</h3>
            <p>This action will cost <strong>{confirmCost} ⍟</strong>. Proceed?</p>
            <div style={{display:"flex", gap:10, marginTop:12}}>
              <button className="danger-btn" onClick={() => { setConfirmOpen(false); }}>Cancel</button>
              <button className="primary-btn" onClick={confirmAndGenerate}>Yes — Pay & Generate</button>
            </div>
          </div>
        </div>
      )}

      {/* -------------------------
          Review Modal (fullscreen)
         ------------------------- */}
      {reviewOpen && (
        <div className="modal-backdrop">
          <div className="modal-card large">
            <h2>Journey Review — Earn {config?.reward_for_journey ?? DEFAULT_CONFIG.reward_for_journey} ⍟</h2>

            <div className="review-grid">
              <div>
                <label>Title (required)</label>
                <input value={reviewTitle} onChange={(e) => setReviewTitle(e.target.value)} placeholder="Give this journey a title" />

                <label style={{marginTop:10}}>Your Story (required)</label>
                <textarea rows={5} value={reviewText} onChange={(e) => setReviewText(e.target.value)} placeholder="Describe what you saw..." />

                <label style={{marginTop:10}}>Attach Images (≥1 required)</label>
                <input type="file" accept="image/*" multiple onChange={onSelectImages} />

                <label style={{marginTop:10}}>Attach Videos (≥1 required)</label>
                <input type="file" accept="video/*" multiple onChange={onSelectVideos} />

                <div style={{display:"flex", gap:10, marginTop:12}}>
                  <button className="danger-btn" onClick={() => setReviewOpen(false)}>Cancel</button>
                  <button className="primary-btn" onClick={handleReviewSubmit} disabled={reviewSubmitting}>
                    {reviewSubmitting ? "Submitting..." : `Submit Review & Earn ${config?.reward_for_journey ?? DEFAULT_CONFIG.reward_for_journey} ⍟`}
                  </button>
                </div>
              </div>

              <div className="review-preview">
                <h4>Preview</h4>
                <div className="preview-box">
                  <div><strong>Generated:</strong></div>
                  {lastGeneratedMeta?.points?.length ? (
                    <div>
                      <div className="pt-coords">{lastGeneratedMeta.points[0].lat.toFixed(6)}, {lastGeneratedMeta.points[0].lon.toFixed(6)}</div>
                      <div style={{fontSize:12, color:"#aaa", marginTop:8}}>Mode: {lastGeneratedMeta.mode}</div>
                    </div>
                  ) : <div className="muted">No generated point found</div>}

                  <div style={{marginTop:12}}>
                    <strong>Images:</strong>
                    <div className="thumbs">
                      {imageFiles.length === 0 && <div className="muted">No images selected</div>}
                      {imageFiles.map((f, idx) => {
                        const url = URL.createObjectURL(f);
                        return <img key={idx} src={url} alt={f.name} className="thumb" />;
                      })}
                    </div>
                  </div>

                  <div style={{marginTop:12}}>
                    <strong>Videos:</strong>
                    <div className="thumbs">
                      {videoFiles.length === 0 && <div className="muted">No videos selected</div>}
                      {videoFiles.map((v, idx) => {
                        const url = URL.createObjectURL(v);
                        return <video key={idx} src={url} className="thumb video-thumb" controls />;
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}

    </div>
  );
}
