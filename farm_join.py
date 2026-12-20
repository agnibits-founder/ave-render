"""Raat bhar export ka aakhri stage (GitHub machine pe): video ke tukde + awaaz jodo -> final.mp4 + status.json, R2 pe.

editor.cloud_export._run ke aakhri hisse jaisa hi (wahan laptop pe hota tha): har tukde ke frame plan jitne, awaaz ki
lambai, `concat -c copy` + awaaz mux + faststart (movie timescale video track wala), jod ke baad frame / awaaz / pts
ke faasle ki jaanch. Koi tukda na mile / galat ho to status.json mein wajah (kaunsa stage / job, uski galti — pichhle
stages ke result JSON se) aur galat tukdon ki keys (laptop "Dobara" pe unhe mita ke wahi job dobara chalaye).

Sirf stdlib; ffmpeg / ffprobe machine pe. night_runner.py isse chalata hai (`run(job)`); laptop pe tests bhi.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import farm_runner as fr  # noqa: E402

ROOT = Path("/tmp/ave/join") if os.name != "nt" else Path(os.environ.get("TEMP", ".")) / "ave_join"
AUDIO_TOL_S = 0.05     # awaaz video se itna hi alag (cloud_export jaisa)
FINAL_TOL_S = 0.1
PUT_MAX = 4_500_000_000   # R2: ek PUT 5 GiB tak; isse badi final hisson mein (final_puts)
PIECE = 4_000_000_000     # har hissa (laptop download pe kram se jodta hai)


def ffprobe_bin() -> str:
    return os.environ.get("AVE_FFPROBE") or "ffprobe"


def count_frames(p: Path) -> int:
    out = subprocess.run([ffprobe_bin(), "-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries",
                          "stream=nb_read_packets", "-of", "csv=p=0", str(p)], capture_output=True, text=True,
                         check=True).stdout
    return int(out.strip().split(",")[0])


def stream_s(p: Path, kind: str) -> float:
    d = json.loads(subprocess.run([ffprobe_bin(), "-v", "error", "-show_entries", "stream=codec_type,duration",
                                   "-of", "json", str(p)], capture_output=True, text=True, check=True).stdout)
    for s in d.get("streams", []):
        if s.get("codec_type") == kind:
            return float(s.get("duration") or 0)
    return 0.0


def timestamps(p: Path) -> dict:
    """cloud_export.timestamps jaisa: video packets ke pts ek jaise faasle pe?"""
    d = json.loads(subprocess.run([ffprobe_bin(), "-v", "error", "-show_entries",
                                   "packet=pts,stream_index:stream=index,codec_type", "-of", "json", str(p)],
                                  capture_output=True, text=True, check=True).stdout)
    vi = next(s["index"] for s in d["streams"] if s["codec_type"] == "video")
    pts = sorted(int(k["pts"]) for k in d["packets"] if k["stream_index"] == vi and k.get("pts") is not None)
    steps = {b - a for a, b in zip(pts, pts[1:])}
    return {"uniform": len(steps) <= 1, "steps": sorted(steps)[:6], "frames": len(pts)}


def results(job: dict) -> list[dict]:
    """Saare jobs ke result JSON (R2 se) — fail wale, stage ke kram se (pehle stage ki galti = asli wajah)."""
    out = []
    for jid, url in (job.get("results") or {}).items():
        meta = (job.get("meta") or {}).get(jid, {})
        try:
            tmp = ROOT / "_res" / f"{jid}.json"
            fr.fetch(url, tmp)
            r = json.loads(tmp.read_text(encoding="utf-8"))
        except (RuntimeError, OSError, ValueError):
            r = {"ok": None, "error": "result nahi aaya (job chala hi nahi / beech mein ruka)"}
        out.append({"id": jid, "ok": r.get("ok"), "error": str(r.get("error") or "")[:600],
                    "stage": meta.get("stage", "?"), "level": meta.get("level", 0)})
    return sorted([r for r in out if not r["ok"]], key=lambda r: (r["level"], r["ok"] is None, r["id"]))


def run(job: dict) -> dict:
    """Jodo + jaancho + bhejo. Lautata result (status.json bhi isi se PUT hota hai)."""
    t0 = time.time()
    res = {"id": job.get("id", "join"), "kind": "join", "ok": False, "error": "", "t_start": t0}
    status: dict = {"state": "failed", "when": time.time()}
    work = ROOT / str(job.get("id", "join"))
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True, exist_ok=True)
    try:
        parts, missing, bad = [], [], []
        for k, p in enumerate(job["parts"]):
            dst = work / f"p{k:04d}.mp4"
            try:
                fr.fetch(p["get"], dst)
                parts.append((p, dst))
            except RuntimeError as e:
                missing.append({"id": p["id"], "why": str(e)[:200]})
        audio = work / "audio.m4a"
        try:
            fr.fetch(job["audio"]["get"], audio)
        except RuntimeError as e:
            missing.append({"id": job["audio"]["id"], "why": str(e)[:200]})
        if missing:
            fails = results(job)
            status.update({"stage": fails[0]["stage"] if fails else "jod", "failed": fails[:12],
                           "missing": missing[:12]})
            first = fails[0] if fails else None
            raise RuntimeError(f"{len(missing)} tukde nahi bane" + (
                f" — pehli galti: {first['stage']} ({first['id']}): {first['error'][:300]}" if first else ""))
        for p, dst in parts:
            n = count_frames(dst)
            if n != int(p["frames"]):
                bad.append({"id": p["id"], "key": p.get("key"), "frames": n, "want": int(p["frames"])})
        a_s = stream_s(audio, "audio")
        if abs(a_s - float(job["final_s"])) > AUDIO_TOL_S:
            bad.append({"id": job["audio"]["id"], "key": job["audio"].get("key"), "seconds": a_s,
                        "want": float(job["final_s"])})
        if bad:
            status.update({"stage": "jaanch", "bad": bad})
            raise RuntimeError(f"{len(bad)} tukde plan se alag: " + ", ".join(
                f"{b['id']} ({b.get('frames', b.get('seconds'))} vs {b['want']})" for b in bad[:4]))
        lst = work / "parts.txt"
        lst.write_text("".join(f"file '{d.as_posix()}'\n" for _, d in parts), encoding="utf-8")
        out = work / "final.mp4"
        r = subprocess.run([fr.ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0",
                            "-i", str(lst), "-i", str(audio), "-map", "0:v:0", "-map", "1:a:0", "-c", "copy",
                            "-movie_timescale", str(int(job["timescale"])), "-movflags", "+faststart", str(out)],
                           capture_output=True, text=True)
        if r.returncode:
            status["stage"] = "jod"
            raise RuntimeError(f"jod (ffmpeg): {r.stderr.strip()[-1200:]}")
        n_out, a_out, ts = count_frames(out), stream_s(out, "audio"), timestamps(out)
        if n_out != int(job["total_frames"]) or abs(a_out - float(job["final_s"])) > FINAL_TOL_S or not ts["uniform"]:
            status["stage"] = "jod"
            raise RuntimeError(f"jod ke baad {n_out} frame / awaaz {a_out:.2f} s / pts faasle {ts['steps']}, plan "
                               f"{job['total_frames']} / {float(job['final_s']):.2f} s")
        size = out.stat().st_size
        t_up = time.time()
        pieces = 0
        if size <= PUT_MAX or not job.get("final_puts"):
            fr.put(out, job["put"])
        else:  # 4 Dec 2026: 5.5 ghante ki final > 5 GB, R2 ka ek PUT 400 deta tha — hisson mein (laptop jodta hai)
            urls = job["final_puts"]
            pieces = -(-size // PIECE)
            if pieces > len(urls):
                raise RuntimeError(f"final {size / 1e9:.1f} GB: {pieces} hisse chahiye, links sirf {len(urls)}")
            for i in range(pieces):
                fr.put_range(out, i * PIECE, min(PIECE, size - i * PIECE), urls[i])
        status = {"state": "done", "when": time.time(), "frames": n_out, "final_s": round(a_out, 3), "size": size,
                  "key": job.get("final_key"), "pieces": pieces, "piece_size": PIECE if pieces else 0}
        if job.get("loudness"):  # awaaz job ki loudness.normalize jaisi report (laptop download pe chhaapta hai)
            try:
                lp = work / "loudness.json"
                fr.fetch(job["loudness"], lp)
                status["loudness"] = json.loads(lp.read_text(encoding="utf-8"))
            except (RuntimeError, OSError, ValueError):
                pass
        res.update({"ok": True, "frames": n_out, "size": size, "t_up": round(time.time() - t_up, 1)})
    except Exception as e:  # noqa: BLE001 — har galti status.json mein
        res["error"] = f"{type(e).__name__}: {e}"[-2000:]
        status["why"] = res["error"]
    finally:
        shutil.rmtree(work, ignore_errors=True)
    status["secs"] = round(time.time() - t0, 1)
    try:
        if job.get("status_put"):
            fr.put_bytes(json.dumps(status).encode(), job["status_put"])
    except RuntimeError as e:
        res["error"] = (res["error"] + f" | status upload: {e}").strip(" |")
        res["ok"] = False
    res["secs"] = round(time.time() - t0, 1)
    return res


if __name__ == "__main__":  # laptop pe jaanch: python farm_join.py job.json
    print(json.dumps(run(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))))
