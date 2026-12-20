"""Raat bhar export (editor.overnight) ka machine wala runner — GitHub Actions ki har machine (leg) yahi chalati hai.

Sirf stdlib (Python 3.10+); saath ki files: farm_runner.py (farm jobs, links / upload), farm_join.py (jod),
blender_render.py (Blender ke andar), 3D labels ke liye numpy + pillow (workflow pip se laata hai). Repo (branch) mein:
night.json = {"legs": {leg: {"kind", "jobs": [id..], "lanes"}}, "jobs": {id: payload}}, scenes/<naam>/ (pack_scene),
kit/b3d (label pass).

    python3 night_runner.py <leg>

Job kism (payload "kind"):
  farm    editor.farm Job (farm_runner.run_job) — morph / vcam / video ke tukde / awaaz / intro
  blender ek 3D graphic ke frames ka hissa (first, first+step, ... <= b) -> .tar R2 pe (PUT)
  post3d  ek 3D graphic: sab hisson ke .tar -> jo frame na aaye woh yahin Blender se -> jaanch -> label pass ->
          H.264 (editor.cg3d._encode jaisa) -> mp4 R2 pe
  join    tukde + awaaz jodo (farm_join) -> final.mp4 + status.json
Har job ka result JSON (ok / error / secs) "result_put" pe — laptop (editor.overnight status) wahin se dekhta hai.
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tarfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import farm_runner as fr  # noqa: E402

VM = Path("/tmp/ave") if os.name != "nt" else Path(os.environ.get("TEMP", ".")) / "ave_vm"
BLENDER = Path(os.path.expanduser("~/blender/blender"))
GITHUB_JOB_S = 6 * 3600          # GitHub ek job ko itne mein maar deta hai
SAFE_TAIL_S = 25 * 60            # us se itna pehle Blender roko: bane frames upload ho jaayein (aadhe nahi khote)
JPEG_END = b"\xff\xd9"


def _jpeg_ok(p: Path) -> bool:
    """Poora likha JPEG? (Blender ko beech mein roka to aakhri file aadhi ho sakti hai)"""
    try:
        with open(p, "rb") as f:
            f.seek(-2, os.SEEK_END)
            return p.stat().st_size > 1000 and f.read(2) == JPEG_END
    except OSError:
        return False


def _link(dst: Path, src: Path) -> None:
    """dst -> src (symlink; na bane to copy)."""
    if dst.is_symlink() or dst.is_file():
        dst.unlink()
    elif dst.is_dir():
        shutil.rmtree(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.symlink(src, dst, target_is_directory=src.is_dir())
    except OSError:
        (shutil.copytree if src.is_dir() else shutil.copy2)(src, dst)


def _vm(scene: str) -> Path:
    """pack_scene ne scene ke raaste /tmp/ave/scene/... pe likhe hain: yahi folder is graphic ka scene banao."""
    VM.mkdir(parents=True, exist_ok=True)
    _link(VM / "scene", (HERE / scene).resolve())
    _link(VM / "blender_render.py", HERE / "blender_render.py")
    return VM


def blender_cmd(job: dict, out: Path, frames: tuple[int, int], step: int) -> list[str]:
    """cloud_render.RUN_BLENDER jaisa hi Blender command (Cycles, final)."""
    cmd = [str(BLENDER), "-b", "--factory-startup", "--python-exit-code", "1", "-P", str(VM / "blender_render.py"),
           "--", "--inner", "--scene", str(VM / "scene" / job["script"]), "--out", str(out), "--fps",
           str(job["fps"]), "--res", job["res"], "--engine", job.get("engine", "cycles"),
           "--frames", f"{frames[0]}-{frames[1]}", "--step", str(max(1, step))]
    if job.get("samples"):
        cmd += ["--samples", str(job["samples"])]
    if job.get("mblur"):
        cmd += ["--mblur", str(job["mblur"])]
    return cmd


def render_frames(job: dict, out: Path, frames: tuple[int, int], step: int, deadline: float) -> list[float]:
    """Blender chalao; deadline (time.time()) pe roko — jo frames poore bane wahi rehte hain. Lautao s/frame."""
    _vm(job["scene"])
    out.mkdir(parents=True, exist_ok=True)
    times: list[float] = []
    p = subprocess.Popen(blender_cmd(job, out, frames, step), cwd=str(VM), stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, text=True, errors="replace")
    import threading

    def guard() -> None:
        while p.poll() is None:
            if time.time() > deadline:
                print("samay ki seema: Blender roka (bane frames bhej raha hoon)", flush=True)
                p.kill()
                return
            time.sleep(5)
    threading.Thread(target=guard, daemon=True).start()
    for line in p.stdout:
        if line.startswith("AVE frame "):
            try:
                times.append(float(line.split()[3]))
            except (IndexError, ValueError):
                pass
        if not line.startswith("Fra:"):  # Cycles ki har sample wali line: shor
            print(line, end="", flush=True)
    p.wait()
    for f in out.glob("*.jpg"):
        if not _jpeg_ok(f):
            f.unlink()
    return times


def run_blender(job: dict, t_leg: float) -> dict:
    """Ek 3D graphic ke frames ka hissa -> tar -> R2."""
    t0 = time.time()
    res = {"id": job["id"], "kind": "blender", "ok": False, "error": "", "t_start": t0}
    try:
        seq = VM / "frames" / job["id"]
        shutil.rmtree(seq, ignore_errors=True)
        deadline = t_leg + GITHUB_JOB_S - SAFE_TAIL_S
        times = render_frames(job, seq, (job["first"], job["b"]), job["step"], deadline)
        want = list(range(job["first"], job["b"] + 1, job["step"]))
        names = sorted(f.name for f in seq.glob("*.jpg"))
        tar = VM / f"{job['id']}.tar"
        with tarfile.open(tar, "w") as t:
            for n in names:
                t.add(seq / n, arcname=n)
        fr.put(tar, job["put"])
        tar.unlink(missing_ok=True)
        res.update({"frames": len(names), "want": len(want), "spf": round(sum(times) / len(times), 2) if times else None})
        res["ok"] = bool(names)  # kuch frames bane: baaki post3d khud banata hai
        if not names:
            res["error"] = "ek bhi frame nahi bana (Blender log dekho)"
        elif len(names) < len(want):
            res["note"] = f"{len(want) - len(names)} frames nahi bane — post3d banayega"
    except Exception as e:  # noqa: BLE001 — galti result mein
        res["error"] = f"{type(e).__name__}: {e}"[-2000:]
    res["secs"] = round(time.time() - t0, 1)
    return res


# --- 3D: frames -> jaanch -> labels -> mp4 (editor.cg3d.check_frames / _encode jaisa) ---

def check_frames(raw: Path, a: int, b: int) -> None:
    """editor.cg3d.check_frames jaisa: har frame khule, sab kaale nahi, koi akela frame padosiyon se bahut alag nahi."""
    import numpy as np  # noqa: PLC0415
    from PIL import Image  # noqa: PLC0415
    lum = []
    for f in range(a, b + 1):
        try:
            with Image.open(raw / f"{f:04d}.jpg") as im:
                im.draft("L", (160, 90))
                lum.append(float(np.asarray(im.convert("L"), dtype=np.float32).mean()))
        except Exception as ex:  # noqa: BLE001
            raise RuntimeError(f"frame {f} kharab hai ({ex})") from None
    if max(lum) < 2.0:
        raise RuntimeError("sab frames kaale hain (render toota)")
    for i in range(1, len(lum) - 1):
        x, y, z = lum[i - 1], lum[i], lum[i + 1]
        thr = max(10.0, 0.35 * max(x, z))
        if abs(y - x) > thr and abs(y - z) > thr and abs(x - z) < thr / 2:
            raise RuntimeError(f"frame {a + i} padosi frames se bahut alag ({y:.0f} vs {x:.0f}/{z:.0f}): kaala / kharab")


def load_shot(scene: Path):
    """editor.cg3d.load_shot jaisa: scene ka folder + kit sys.path mein, shot.py naye module mein."""
    for p in (str(HERE / "kit"), str(scene)):
        if p in sys.path:
            sys.path.remove(p)
        sys.path.insert(0, p)
    spec = importlib.util.spec_from_file_location("ave_shot", scene / "shot.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules["ave_shot"] = mod
    spec.loader.exec_module(mod)
    return mod


def encode_cmd(comp: Path, first: int, fps: int, layout: str, out: Path) -> list[str]:
    """editor.cg3d._encode ka ffmpeg (jpg full range -> TV range, layout metadata)."""
    return [fr.ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-y", "-framerate", str(fps), "-start_number",
            str(first), "-i", str(comp / "%04d.jpg"), "-vf", "scale=in_range=pc:out_range=tv,format=yuv420p",
            "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-color_range", "tv",
            "-movflags", "+faststart", "-metadata", f"comment=layout={layout}", str(out)]


def run_post3d(job: dict, t_leg: float) -> dict:
    t0 = time.time()
    res = {"id": job["id"], "kind": "post3d", "ok": False, "error": "", "t_start": t0}
    try:
        work = VM / "post" / job["id"]
        shutil.rmtree(work, ignore_errors=True)
        raw, comp = work / "raw", work / "comp"
        raw.mkdir(parents=True)
        a, b = job["a"], job["b"]
        got_tars = 0
        for i, url in enumerate(job["tars"]):
            tar = work / f"{i}.tar"
            try:
                fr.fetch(url, tar)
            except RuntimeError as e:  # woh hissa gira (404): uske frames yahin banenge
                print(f"hissa {i} nahi mila ({str(e)[:120]}) — uske frames yahin", flush=True)
                continue
            got_tars += 1
            with tarfile.open(tar) as t:
                for m in t.getmembers():
                    if m.isfile() and m.name.endswith(".jpg") and "/" not in m.name and m.name[:-4].isdigit():
                        t.extract(m, raw)
            tar.unlink()
        for f in raw.glob("*.jpg"):
            if not _jpeg_ok(f):
                f.unlink()
        missing = [f for f in range(a, b + 1) if not (raw / f"{f:04d}.jpg").is_file()]
        res["tars"], res["missing"] = got_tars, len(missing)
        if missing:
            print(f"{len(missing)} frames nahi aaye — yahin bana raha hoon", flush=True)
            if not BLENDER.is_file():
                raise RuntimeError(f"{len(missing)} frames nahi bane aur is machine pe Blender nahi")
            runs, s = [], missing[0]
            for x, y in zip(missing, missing[1:] + [None]):
                if y != x + 1:
                    runs.append((s, x))
                    s = y
            deadline = t_leg + GITHUB_JOB_S - SAFE_TAIL_S
            for r in runs:
                render_frames(job["render"], raw, r, 1, deadline)
            missing = [f for f in range(a, b + 1) if not (raw / f"{f:04d}.jpg").is_file()]
            if missing:
                raise RuntimeError(f"{len(missing)} frames dobara bhi nahi bane (pehla {missing[0]})")
        check_frames(raw, a, b)
        scene = (HERE / job["scene"]).resolve()
        _vm(job["scene"])  # shot.py ke raaste /tmp/ave/scene/... pe
        shot = load_shot(VM / "scene")
        from b3d import labels  # noqa: PLC0415 (kit/ sys.path mein)
        t1 = time.time()
        labels.run(raw, comp, shot, int(job["fps"]), workers=max(2, (os.cpu_count() or 4)))
        res["t_labels"] = round(time.time() - t1, 1)
        mp4 = work / "out.mp4"
        r = subprocess.run(encode_cmd(comp, a, int(job["fps"]), job["layout"], mp4), capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError(f"encode: {r.stderr.strip()[-1500:]}")
        fr.put(mp4, job["put"])
        res["size"] = mp4.stat().st_size
        res["ok"] = True
        shutil.rmtree(work, ignore_errors=True)
        del scene
    except Exception as e:  # noqa: BLE001
        res["error"] = f"{type(e).__name__}: {e}"[-2000:]
    res["secs"] = round(time.time() - t0, 1)
    return res


def _send_result(job: dict, res: dict) -> None:
    if job.get("result_put"):
        try:
            fr.put_bytes(json.dumps(res).encode(), job["result_put"])
        except RuntimeError as e:
            res["error"] = (res.get("error", "") + f" | result upload: {e}").strip(" |")
    print("NIGHT_RESULT " + json.dumps(res), flush=True)


WAIT_POLL_S = 20


def _ready(url: str) -> bool:
    """R2 pe woh result JSON aa gaya? (presigned GET; pehla byte hi)"""
    import urllib.error
    import urllib.request
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"Range": "bytes=0-0"}), timeout=30) as r:
            return r.status in (200, 206)
    except (urllib.error.URLError, OSError, ValueError):
        return False


def wait_for(urls: list[str], budget_s: float, t_leg: float, poll_s: float = WAIT_POLL_S) -> list[str]:
    """Do GitHub accounts (editor.overnight): doosre account ke kaam ke result R2 pe aane tak ruko — `needs:` ek repo
    ke andar hi chalta hai. Fail hua kaam bhi result likhta hai, to intezaar khatam. Seema (budget_s) tak na aaye to
    aage badho (input na mila to yeh kaam bhi fail likhega, jod batayega). Lautao jo nahi aaye."""
    left = list(urls)
    if not left:
        return []
    n0 = len(left)
    print(f"doosre account ke {n0} kaam ka intezaar (R2)…", flush=True)
    while True:
        left = [u for u in left if not _ready(u)]
        if not left:
            print(f"intezaar khatam ({time.time() - t_leg:.0f}s)", flush=True)
            return []
        if time.time() - t_leg > budget_s:
            print(f"intezaar ki seema: {len(left)}/{n0} ke result nahi aaye — aage chal raha hoon", flush=True)
            return left
        time.sleep(poll_s)


def run_leg(leg: str, plan: dict) -> int:
    t_leg = time.time()
    info = fr.info()
    print("NIGHT_INFO " + json.dumps(info), flush=True)
    spec = plan["legs"][leg]
    jobs = [plan["jobs"][j] for j in spec["jobs"]]
    kind = spec["kind"]
    print(f"leg {leg}: {kind}, {len(jobs)} job, {info.get('cores')} core", flush=True)
    missing = wait_for(spec.get("wait") or [], float(spec.get("wait_s") or GITHUB_JOB_S - SAFE_TAIL_S), t_leg)
    if kind == "wait":  # is account ka is stage mein kaam nahi: sirf doosre ka intezaar (agla stage samay pe)
        return 1 if missing else 0
    if kind == "farm":
        rs = fr.run_batch(jobs, int(spec.get("lanes", 2)), extra={"info": info, "leg": leg})
        return 1 if any(not r["ok"] for r in rs) else 0
    bad = 0
    for job in jobs:
        if kind == "blender":
            res = run_blender(job, t_leg)
        elif kind == "post3d":
            res = run_post3d(job, t_leg)
        elif kind == "join":
            import farm_join  # noqa: PLC0415
            res = farm_join.run(job)
        else:
            res = {"id": job.get("id"), "ok": False, "error": f"kind? {kind}"}
        res["leg"] = leg
        _send_result(job, res)
        bad += not res.get("ok")
    return 1 if bad else 0


def main() -> int:
    leg = sys.argv[1]
    plan = json.loads((HERE / "night.json").read_text(encoding="utf-8"))
    return run_leg(leg, plan)


if __name__ == "__main__":
    sys.exit(main())
