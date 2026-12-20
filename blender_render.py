"""Blender se asli CGI (paani, barf, sheesha, raytraced roshni) ki image sequence, bina UI ke.

  python -m editor.blender_render <scene_script.py> --out <dir> [--frames a-b] [--fps 30] [--res 1920x1080]
         [--engine eevee|cycles] [--samples N] [--alpha] [--mblur 0.5] [--mp4 out.mp4] [--where auto|cloud|laptop]

Motion blur (--mblur S, S = shutter, frame ka hissa; 0.5 = film jaisa 180°): Blender har frame ke beech ke pal
(sub-frame) bhi banata hai — update(scene, t) ko tab t = (frame + frame_subframe) / fps milta hai (aadha frame bhi),
isliye update() se chalti cheezein bhi blur hoti hain. Final render (editor.cg3d) pe chalu, preview pe marzi.

Kahan: settings.json "render_cloud" chalu + laptop pe ~4 min se zyada ka kaam = GitHub (editor.cloud_render,
16 machines, frames baant ke); test frames aur chhote kaam laptop pe. GitHub fail = laptop pe (jo frames na aayein).

Andar: blender -b --factory-startup --python-exit-code 1 -P editor/blender_render.py -- --inner ...
Yahi file Blender ke andar dobara chalti hai (bpy wala hissa, neeche): pehle scene script (khaali factory scene pe),
phir render settings (fps, res, engine, samples, output) yahan se, taaki script inhe galti se na badle.

Scene script ko milta hai: ARGS (dict: fps, w, h, frames, engine, alpha), FPS, W, H. Woh chahe to likhe:
  FRAMES = (0, 269)            --frames na diya ho to yahi range (warna 0..3 s)
  def update(scene, t): ...    har frame se pehle (t = frame / fps, seconds); keyframes bhi chalte hain
Frames 0 se ginte hain, naam 0000.jpg (ya --alpha pe 0000.png RGBA). HTML ka frame i = Blender ka frame i (same fps).
Blender: settings.json "blender" (path) ya tools/blender/blender.exe. Docs: graphics_kit/BLENDER.md
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SETTINGS = ROOT / "settings.json"
ENGINES = ("eevee", "cycles")
# naape hue (1080p, laptop): eevee 16 ~4.3 s, 32 ~7 s, 64 ~14 s/frame; cycles CPU 16 + denoise ~87 s, 64 ~190 s
SAMPLES = {"eevee": 32, "cycles": 16}


# ---------------------------------------------------------------- bahar wala hissa (venv ka Python)

def parse_frames(s: str) -> tuple[int, int]:
    """'0-11' -> (0, 11), dono shaamil. '7' -> (7, 7)."""
    m = re.fullmatch(r"\s*(\d+)\s*(?:[-:]\s*(\d+))?\s*", str(s))
    if not m:
        raise ValueError(f"frames samajh nahi aaya: {s!r} (aise likho: 0-269)")
    a = int(m.group(1))
    b = int(m.group(2)) if m.group(2) is not None else a
    if b < a:
        raise ValueError(f"frames ulte: {s!r} (pehla <= doosra)")
    return a, b


def parse_res(s: str) -> tuple[int, int]:
    """'1920x1080' -> (1920, 1080)."""
    m = re.fullmatch(r"\s*(\d+)\s*[xX*]\s*(\d+)\s*", str(s))
    if not m:
        raise ValueError(f"res samajh nahi aaya: {s!r} (aise likho: 1920x1080)")
    w, h = int(m.group(1)), int(m.group(2))
    if not (16 <= w <= 8192 and 16 <= h <= 8192):
        raise ValueError(f"res {w}x{h} seema se bahar (16..8192)")
    return w, h


def _arg(fn):
    """argparse ke liye: ValueError ka apna sandesh dikhe."""
    def f(s):
        try:
            return fn(s)
        except ValueError as e:
            raise argparse.ArgumentTypeError(str(e)) from None
    f.__name__ = fn.__name__
    return f


def find_blender(settings: Path = SETTINGS) -> Path:
    """settings.json "blender" (relative ho to project ke hisaab se), warna tools/blender/blender(.exe)."""
    p = None
    try:
        p = json.loads(settings.read_text(encoding="utf-8")).get("blender")
    except (OSError, ValueError):
        pass
    if p:
        p = Path(p)
        p = p if p.is_absolute() else ROOT / p
    else:
        p = ROOT / "tools" / "blender" / ("blender.exe" if os.name == "nt" else "blender")
        if not p.exists() and shutil.which("blender"):
            p = Path(shutil.which("blender"))
    if not p.exists():
        raise SystemExit(f"Blender nahi mila: {p} (settings.json mein \"blender\" do ya tools/blender/ mein rakho)")
    return p


def build_cmd(blender: Path, script: Path, out: Path, frames: tuple[int, int] | None = None, fps: int = 30,
              res: tuple[int, int] = (1920, 1080), engine: str = "eevee", alpha: bool = False,
              samples: int | None = None, step: int = 1, mblur: float = 0.0) -> list[str]:
    if engine not in ENGINES:
        raise ValueError(f"engine {engine!r}: sirf {', '.join(ENGINES)}")
    cmd = [str(blender), "-b", "--factory-startup", "--python-exit-code", "1", "-P", str(Path(__file__).resolve()),
           "--", "--inner", "--scene", str(Path(script).resolve()), "--out", str(Path(out).resolve()),
           "--fps", str(int(fps)), "--res", f"{res[0]}x{res[1]}", "--engine", engine]
    if frames is not None:
        cmd += ["--frames", f"{frames[0]}-{frames[1]}"]
    if step > 1:
        cmd += ["--step", str(int(step))]
    if samples is not None:
        cmd += ["--samples", str(int(samples))]
    if alpha:
        cmd.append("--alpha")
    if mblur > 0:
        cmd += ["--mblur", mblur_arg(mblur)]
    return cmd


def mblur_arg(s: float) -> str:
    """Shutter ko chhota pakka text ('0.5'): Modal/GitHub ke job mein bhi yahi jaata hai."""
    return f"{float(s):.4g}"


def scene_frames(script: Path, fps: int = 30, res: tuple[int, int] = (1920, 1080)) -> tuple[int, int] | None:
    """--frames na diya ho to script ki FRAMES line (andar wala hi niyam: na ho to 0..3 s). Samajh na aaye: None."""
    txt = Path(script).read_text(encoding="utf-8", errors="replace")
    m = re.search(r"^FRAMES\s*=\s*([^#\n]+)", txt, re.M)
    if not m:
        return 0, 3 * fps - 1
    # apni scene script: FRAMES = (0, 269), (0, 9 * FPS - 1) ya (0, NFR - 1) jahan upar NFR = 123 (seedhi line)
    ns = {"FPS": fps, "W": res[0], "H": res[1], "round": round, "int": int, "max": max, "min": min}
    for name, expr in re.findall(r"^([A-Z_][A-Z0-9_]*)\s*=\s*([^#\n]+)", txt[:m.start()], re.M):
        if name in ("FPS", "W", "H"):  # bahar se aate hain (globals().get(...) jaisi line chhodo)
            continue
        try:
            v = eval(expr, {"__builtins__": {}}, ns)  # noqa: S307
        except Exception:
            continue
        if isinstance(v, (int, float, tuple)):
            ns[name] = v
    try:
        v = eval(m.group(1), {"__builtins__": {}}, ns)  # noqa: S307
        a, b = int(v[0]), int(v[1])
    except Exception:
        return None
    return (a, b) if 0 <= a <= b else None


# laptop pe kitna lagega: pehle naapa hua (isi script ka), warna section 4 ki table (BLENDER.md), pixels/samples se
SPF_BASE = {"eevee": 7.0, "cycles": 87.0}  # 1080p, default samples
SPF_FILE = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "ave-cloud" / "blender_spf.json"
CLOUD_MIN_S = 240  # laptop pe is se kam ka kaam: GitHub ka shuru hona (~2.5 min) hi zyada (test frames laptop pe)


def _spf_all() -> dict:
    try:
        return json.loads(SPF_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def laptop_spf(script: Path, engine: str, res: tuple[int, int], samples: int | None) -> tuple[float, bool]:
    """(s/frame, naapa_hua). Isi script + engine ka naap kisi aur res/samples pe ho to pixels x samples se."""
    smp = samples or SAMPLES[engine]
    px = res[0] * res[1]
    for e in reversed(_spf_all().get(str(Path(script).resolve()).lower(), [])):
        if e.get("engine") == engine and e.get("spf"):
            return e["spf"] * (px / (e["w"] * e["h"])) * (smp / e["samples"]), True
    return SPF_BASE[engine] * (px / (1920 * 1080)) * (smp / SAMPLES[engine]), False


def _spf_save(script: Path, engine: str, res: tuple[int, int], samples: int | None, times: list[float]) -> None:
    if not times:
        return
    t = times[1:] if engine == "eevee" and len(times) > 1 else times  # Eevee ka pehla frame: shader compile
    d = _spf_all()
    key = str(Path(script).resolve()).lower()
    d[key] = [e for e in d.get(key, []) if (e.get("engine"), e.get("w"), e.get("h")) != (engine, res[0], res[1])][-5:]
    d[key].append({"engine": engine, "w": res[0], "h": res[1], "samples": samples or SAMPLES[engine],
                   "spf": round(sum(t) / len(t), 3)})
    try:
        SPF_FILE.parent.mkdir(parents=True, exist_ok=True)
        SPF_FILE.write_text(json.dumps(d, indent=1), encoding="utf-8")
    except OSError:
        pass


def cloud_on(settings: Path = SETTINGS) -> bool:
    try:
        return bool(json.loads(settings.read_text(encoding="utf-8")).get("render_cloud"))
    except (OSError, ValueError):
        return False


NAMES = {"modal": "Modal (GPU)", "github": "GitHub"}


def modal_on() -> bool:
    try:
        from editor import modal_blender
    except ImportError:
        return False
    return modal_blender.ready()


def export_order() -> tuple[str, ...]:
    """editor.farm.cloud_order jaisa: cloud export (cut --cloud-only) mein Export ke button wale raaste ("modal",
    "github"); khaali = export nahi. Yeh file Modal / GitHub machine pe akeli bhi jaati hai: editor import nahi."""
    return tuple(x.strip() for x in os.environ.get("AVE_CLOUD_ORDER", "").split(",") if x.strip())


def no_laptop() -> bool:
    """Cloud export (user, 24 Nov 2026): sirf button wale cloud — kuch bhi laptop pe nahi (chhota bacha hissa bhi)."""
    order = export_order()
    return bool(order) and "laptop" not in order


def modal_only() -> bool:
    """Export mein sirf Modal ka button on (GitHub band)."""
    return export_order() == ("modal",)


def where_to(script: Path, n: int, engine: str, res: tuple[int, int], samples: int | None,
             where: str = "auto") -> tuple[list[str], str]:
    """(raaste kram se, kyun); khaali = laptop. auto: Cycles + Modal chalu = Modal, phir GitHub (render_cloud),
    aakhir mein laptop; laptop pe CLOUD_MIN_S se kam ka kaam laptop pe hi. where: modal / cloud (GitHub) / laptop.
    Cloud export (no_laptop): sirf Export ke button wale raaste, chhota kaam bhi laptop pe nahi."""
    if where == "laptop":
        return [], "laptop pe (kaha gaya)"
    spf, measured = laptop_spf(script, engine, res, samples)
    est = n * spf
    guess = f"laptop pe ~{est / 60:.0f} min ({spf:.1f} s/frame {'naapa hua' if measured else 'andaza'})"
    order, strict = export_order(), no_laptop()
    gh = ["github"] if cloud_on() and (not strict or "github" in order) else []
    md = not strict or "modal" in order
    if where == "cloud":
        return ["github"], guess + " — GitHub pe (kaha gaya)"
    if where == "modal":
        plan = (["modal"] if md else []) + gh
    else:
        plan = (["modal"] if engine == "cycles" and modal_on() and md else []) + gh
        if not plan:
            return [], guess + " — settings mein render_cloud/render_modal band"
        if est < CLOUD_MIN_S and not strict:
            return [], guess + " — chhota kaam, laptop pe hi jaldi"
    tail = " (export: laptop nahi)" if strict else " → laptop"
    return plan, guess + " — " + " → ".join(NAMES[p] for p in plan) + tail


def video_cmd(seq: Path, first: int, fps: int, dst: Path, alpha: bool) -> list[str]:
    """Sequence -> video. --alpha + .mov = ProRes 4444 (alpha samet); baaki x264 (alpha nahi)."""
    ext = "png" if alpha else "jpg"
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-framerate", str(fps), "-start_number", str(first),
           "-i", str(Path(seq) / f"%04d.{ext}")]
    if alpha and dst.suffix.lower() == ".mov":
        return cmd + ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", str(dst)]
    return cmd + ["-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p",
                  "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-movflags", "+faststart", str(dst)]


def run(script: Path, out: Path, frames: tuple[int, int] | None = None, fps: int = 30,
        res: tuple[int, int] = (1920, 1080), engine: str = "eevee", alpha: bool = False,
        samples: int | None = None, mp4: Path | None = None, where: str = "auto", mblur: float = 0.0,
        allow_laptop: bool = True) -> dict:
    """Blender chalao, progress dikhao. Lautata hai {frames, first, last, s_per_frame, seconds, out, video, where}.
    where: auto (render_cloud chalu + bada kaam = GitHub, warna laptop), cloud, laptop. GitHub fail = laptop pe.
    mblur: motion blur ka shutter (0 = band). allow_laptop=False (final export ka 1080p, editor.cg3d): poora bada
    kaam laptop pe kabhi nahi (i3 pe ghante) — cloud band / kuch na bane to RuntimeError; chhoota hissa laptop pe."""
    script, out = Path(script), Path(out)
    if not script.is_file():
        raise SystemExit(f"scene script nahi mila: {script}")
    out.mkdir(parents=True, exist_ok=True)
    if where != "laptop":
        rng = frames or scene_frames(script, fps, res)
        if rng is None:
            print("Blender: script ki FRAMES samajh nahi aayi (--frames do to GitHub pe ja sakta hai) — laptop pe",
                  flush=True)
        else:
            plan, why = where_to(script, rng[1] - rng[0] + 1, engine, res, samples, where)
            print(f"Blender: {why}", flush=True)
            if plan:
                r = _remote(plan, script, out, rng, fps, res, engine, alpha, samples, mblur, allow_laptop)
                if r is not None:
                    return _finish(r, out, fps, alpha, mp4)
    if not allow_laptop:
        if no_laptop():
            raise RuntimeError(f"{' / '.join(export_order())} pe nahi bana — export mein laptop pe nahi chalaya")
        rng = frames or scene_frames(script, fps, res) or (0, 3 * fps - 1)
        est = (rng[1] - rng[0] + 1) * laptop_spf(script, engine, res, samples)[0]
        if est >= CLOUD_MIN_S:
            raise RuntimeError(f"cloud pe nahi bana, laptop pe ~{est / 60:.0f} min lagte — laptop pe nahi chalaya")
    r = _laptop(script, out, frames, fps, res, engine, alpha, samples, mblur=mblur)
    _spf_save(script, engine, res, samples, r.pop("times"))
    return _finish(r, out, fps, alpha, mp4)


def _backend(name: str):
    if name == "modal":
        from editor import modal_blender
        return modal_blender.render
    from editor import cloud_render
    return cloud_render.render_blender


def _remote(plan: list[str], script: Path, out: Path, rng: tuple[int, int], fps: int, res: tuple[int, int],
            engine: str, alpha: bool, samples: int | None, mblur: float = 0.0, allow_laptop: bool = True
            ) -> dict | None:
    """plan ke raaste kram se (Modal, GitHub). Pehla raasta poora range; agla sirf woh hissa jo pichhle se nahi aaya
    (machine m ka: a+m, a+m+M, ...; ek hi raasta ho to usi pe ek baar dobara — Eevee GitHub pe thoda alag dikhta
    hai, laptop ke frame beech mein jhilmilate; akele Modal pe ek GPU gira ho to uska hissa dobara). Bacha hua
    laptop pe — allow_laptop=False ho aur bacha hissa laptop pe CLOUD_MIN_S se lamba ho to RuntimeError (1080p
    Cycles ke 30 frame i3 pe ghanton: chupchaap nahi). Kuch bhi na bane: None (laptop poora)."""
    t0 = time.time()
    a, b = rng
    want = set(range(a, b + 1))
    got: set[int] = set()
    times: list[float] = []
    M, used = None, []
    for be in plan + (plan if len(plan) == 1 else []):  # akela raasta (GitHub ya Modal): ek baar dobara
        if not want - got:
            break
        parts = [(rng, 1)] if M is None else [((a + m, b), M) for m in sorted({(f - a) % M for f in want - got})]
        for r, st in parts:
            if st > 1:
                print(f"Blender: frames {r[0]}.. (har {st} wala) nahi aaye — {NAMES[be]} pe", flush=True)
            try:
                c = _backend(be)(script, out, r, fps, res, engine, alpha, samples, step=st, mblur=mblur)
            except Exception as e:  # credit / net / login / script ki galti: agla raasta
                print(f"Blender {NAMES[be]} pe nahi hua ({e})", flush=True)
                continue
            new = c["got"] & want
            got |= new
            times += c["times"]
            if new and be not in used:
                used.append(be)
            if M is None and new:
                M = c["machines"]
    if not got:
        print("Blender: kahin bhi koi frame nahi bana — laptop pe", flush=True)
        return None
    left = want - got
    if left and not allow_laptop and no_laptop():  # cloud export: chhota bacha hissa bhi laptop pe nahi
        raise RuntimeError(f"{len(left)} frames {' / '.join(export_order())} pe (koshish ke baad bhi) nahi bane — "
                           f"laptop pe nahi chalaya")
    if left and not allow_laptop:
        est = len(left) * laptop_spf(script, engine, res, samples)[0]
        if est >= CLOUD_MIN_S:
            raise RuntimeError(f"{len(left)} frames cloud pe nahi bane, laptop pe ~{est / 60:.0f} min lagte — laptop pe "
                               f"nahi chalaya")
    for m in sorted({(f - a) % M for f in want - got}):
        fs = sorted(f for f in want - got if (f - a) % M == m)
        print(f"Blender: {len(fs)} frames abhi bhi nahi — laptop pe bana raha hoon", flush=True)
        if fs == list(range(a + m, b + 1, M)):
            _laptop(script, out, (a + m, b), fps, res, engine, alpha, samples, step=M, mblur=mblur)
        else:
            for f in fs:
                _laptop(script, out, (f, f), fps, res, engine, alpha, samples, mblur=mblur)
    spf = sum(times) / len(times) if times else 0.0
    total = time.time() - t0
    where = "+".join(used) or "laptop"
    print(f"Ban gaya ({' + '.join(NAMES[u] for u in used)}): {len(want)} frames, {spf:.2f} s/frame ek machine pe, "
          f"kul {total:.0f} s", flush=True)
    return {"frames": len(want), "first": a, "last": b, "s_per_frame": round(spf, 3), "seconds": round(total, 1),
            "out": out, "where": where}


def _finish(r: dict, out: Path, fps: int, alpha: bool, mp4: Path | None) -> dict:
    r["video"] = None
    if mp4:
        mp4 = Path(mp4)
        if alpha and mp4.suffix.lower() != ".mov":
            print("  dhyan: --alpha ki transparency mp4 mein nahi aati (.mov do to ProRes 4444)", flush=True)
        subprocess.run(video_cmd(out, r["first"], fps, mp4, alpha), check=True)
        r["video"] = mp4
        print(f"  video: {mp4}", flush=True)
    return r


def _laptop(script: Path, out: Path, frames: tuple[int, int] | None, fps: int, res: tuple[int, int], engine: str,
            alpha: bool, samples: int | None, step: int = 1, mblur: float = 0.0) -> dict:
    cmd = build_cmd(find_blender(), script, out, frames, fps, res, engine, alpha, samples, step, mblur)
    print(f"Blender ({engine}, {res[0]}x{res[1]}, {fps} fps{f', motion blur {mblur:g}' if mblur > 0 else ''}): "
          f"{script.name} -> {out}", flush=True)
    t0 = time.time()
    tail: deque[str] = deque(maxlen=60)
    times: list[float] = []
    rng_box: list = [None]  # Blender batata hai: (pehla, aakhri, step)
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                         errors="replace", bufsize=1)
    try:
        code = _follow(p, tail, times, rng_box)
    finally:
        if p.poll() is None:  # Ctrl+C / galti: Blender peeche na chalta rahe
            p.kill()
    rng = rng_box[0]
    if code or not times or rng is None:
        print("\n".join(tail), flush=True)
        raise SystemExit(f"Blender fail (code {code}): upar ki aakhri lines dekho")
    total = time.time() - t0
    spf = sum(times) / len(times)
    print(f"Ban gaya: {len(times)} frames, {spf:.2f} s/frame (render), kul {total:.0f} s (Blender khulna samet)",
          flush=True)
    return {"frames": len(times), "first": rng[0], "last": rng[1], "s_per_frame": round(spf, 3),
            "seconds": round(total, 1), "out": out, "where": "laptop", "times": times}


def _follow(p, tail, times, rng_box) -> int:
    """Blender ki output padho: AVE lines progress, errors dikhao, baaki chup (tail mein)."""
    for line in p.stdout:
        line = line.rstrip()
        tail.append(line)
        if line.startswith("AVE range "):
            v = list(map(int, line.split()[2:5]))
            a, b, st = v[0], v[1], (v[2] if len(v) > 2 else 1)
            rng_box[0] = (a, b, st)
            print(f"  frames {a}-{b} ({len(range(a, b + 1, st))}{f', har {st} wala' if st > 1 else ''})", flush=True)
        elif line.startswith("AVE frame "):
            f, sec = int(line.split()[2]), float(line.split()[3])
            times.append(sec)
            rng = rng_box[0]
            n = len(range(rng[0], rng[1] + 1, rng[2])) if rng else 0
            left = (n - len(times)) * (sum(times) / len(times))
            print(f"  frame {f:04d}  {sec:.2f} s  ({len(times)}/{n}, ~{left:.0f} s baaki)", flush=True)
        elif line.startswith("AVE "):
            print("  " + line[4:], flush=True)
        elif re.search(r"Error|Traceback|Exception", line) and "WARNING" not in line:  # CUDA/HIP na hona: shor
            print("  blender: " + line, flush=True)
    return p.wait()


def cli(argv: list[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(prog="python -m editor.blender_render", description=__doc__.split("\n")[0])
    ap.add_argument("scene", type=Path, help="bpy scene script (.py)")
    ap.add_argument("--out", type=Path, required=True, help="frames ka folder")
    ap.add_argument("--frames", type=_arg(parse_frames), default=None, help="a-b, dono shaamil (0 se)")
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--res", type=_arg(parse_res), default=(1920, 1080))
    ap.add_argument("--engine", choices=ENGINES, default="eevee")
    ap.add_argument("--samples", type=int, default=None, help=f"default {SAMPLES}")
    ap.add_argument("--alpha", action="store_true", help="PNG RGBA, transparent background")
    ap.add_argument("--mblur", type=float, default=0.0,
                    help="motion blur: shutter (frame ka hissa), 0.5 = film jaisa; 0 = band (default)")
    ap.add_argument("--mp4", type=Path, default=None, help="sequence se video bhi (.mov + --alpha = ProRes 4444)")
    ap.add_argument("--where", choices=("auto", "modal", "cloud", "laptop"), default="auto",
                    help="auto: bada kaam = Modal GPU (Cycles, render_modal) -> GitHub (render_cloud) -> laptop")
    a = ap.parse_args(argv)
    if a.fps < 1 or a.fps > 240:
        ap.error("--fps 1..240")
    if a.samples is not None and a.samples < 1:
        ap.error("--samples >= 1")
    if not 0 <= a.mblur <= 2:
        ap.error("--mblur 0..2 (0.5 aam)")
    return a


def main(argv: list[str] | None = None) -> None:
    for st in (sys.stdout, sys.stderr):  # Blender ki koi line console ke code page mein na ho to crash nahi
        if hasattr(st, "reconfigure"):
            st.reconfigure(errors="replace")
    a = cli(argv)
    run(a.scene, a.out, a.frames, a.fps, a.res, a.engine, a.alpha, a.samples, a.mp4, a.where, a.mblur)


# ---------------------------------------------------------------- andar wala hissa (Blender ka Python, bpy)

def inner_args(argv: list[str]) -> argparse.Namespace:
    """build_cmd ke '--' ke baad wale args (Blender ke andar yahi padhe jaate hain)."""
    ap = argparse.ArgumentParser(prog="blender_render --inner")
    ap.add_argument("--inner", action="store_true")
    ap.add_argument("--scene", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--res", type=_arg(parse_res), default=(1920, 1080))
    ap.add_argument("--engine", choices=ENGINES, default="eevee")
    ap.add_argument("--frames", type=_arg(parse_frames), default=None)
    ap.add_argument("--step", type=int, default=1)  # GitHub: machine m sirf a+m, a+m+M, ... banati hai
    ap.add_argument("--samples", type=int, default=None)
    ap.add_argument("--alpha", action="store_true")
    ap.add_argument("--mblur", type=float, default=0.0)
    return ap.parse_args(argv)


def kit_path() -> Path | None:
    """b3d kit (graphics_kit/blender/b3d) ka folder laptop pe; cloud pe kit scene ke folder mein hi aata hai
    (cloud_render.pack_scene), wahan None."""
    p = Path(__file__).resolve().parent.parent / "graphics_kit" / "blender"
    return p if (p / "b3d").is_dir() else None


def _inner(argv: list[str]) -> None:
    import bpy  # noqa: PLC0415 (sirf Blender ke andar milta hai)

    a = inner_args(argv)
    w, h = a.res

    # 1) scene script (us ka apna folder import path mein, taaki woh apne helper le sake; phir b3d kit)
    script = Path(a.scene)
    sys.path.insert(0, str(script.parent))
    if kit_path() and str(kit_path()) not in sys.path:
        sys.path.insert(1, str(kit_path()))
    g = {"__name__": "__ave_scene__", "__file__": str(script), "FPS": a.fps, "W": w, "H": h,
         "ARGS": {"fps": a.fps, "w": w, "h": h, "frames": a.frames, "engine": a.engine, "alpha": a.alpha,
                  "mblur": a.mblur}}
    exec(compile(script.read_text(encoding="utf-8"), str(script), "exec"), g)  # noqa: S102 (apni scene script)
    sc = bpy.context.scene

    # 2) range: --frames > script ka FRAMES > 0..3 s
    fr = a.frames or (tuple(g["FRAMES"]) if g.get("FRAMES") is not None else None)
    if fr is None:
        fr = (0, 3 * a.fps - 1)
        print(f"AVE dhyan: --frames / FRAMES nahi, 0-{fr[1]} (3 s) bana raha hoon", flush=True)
    sc.frame_start, sc.frame_end, sc.frame_step = int(fr[0]), int(fr[1]), max(1, int(a.step))

    # 3) render settings (script ke baad: yahi chalein)
    r = sc.render
    r.fps, r.fps_base = a.fps, 1.0
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
    r.use_file_extension = True
    r.use_overwrite = True
    r.film_transparent = bool(a.alpha)
    im = r.image_settings
    if a.alpha:
        im.file_format, im.color_mode, im.color_depth, im.compression = "PNG", "RGBA", "8", 15
    else:
        im.file_format, im.color_mode, im.quality = "JPEG", "RGB", 92
    r.filepath = str(Path(a.out) / "####")
    samples = a.samples or SAMPLES[a.engine]
    if a.engine == "eevee":
        ids = [e.identifier for e in r.bl_rna.properties["engine"].enum_items]
        r.engine = "BLENDER_EEVEE" if "BLENDER_EEVEE" in ids else "BLENDER_EEVEE_NEXT"
        sc.eevee.taa_render_samples = samples
        dev = "GPU"
    else:
        r.engine = "CYCLES"
        dev = _cycles_device(bpy)  # "GPU OPTIX" / "GPU CUDA" / "CPU"
        sc.cycles.device = dev.split()[0]
        sc.cycles.samples = samples
        sc.cycles.use_adaptive_sampling = True
        sc.cycles.use_denoising = True
        try:
            sc.cycles.denoiser = "OPENIMAGEDENOISE"
        except TypeError:
            pass
    if a.mblur > 0:
        _motion_blur(sc, a.mblur)
    print(f"AVE {r.engine} {dev}, {samples} samples, {w}x{h}, {a.fps} fps"
          f"{f', motion blur {a.mblur:g}' if a.mblur > 0 else ''}", flush=True)
    print(f"AVE range {sc.frame_start} {sc.frame_end} {sc.frame_step}", flush=True)

    # 4) har frame: update(scene, t) + time. Motion blur pe Blender frame ke beech ke pal bhi set karta hai
    # (frame_subframe 0..1): t usi pal ka, taaki update() se chalti cheezein bhi blur hon
    upd = g.get("update")
    if callable(upd):
        def pre(scene, *_):
            upd(scene, (scene.frame_current + scene.frame_subframe) / a.fps)
        bpy.app.handlers.frame_change_pre.append(pre)
    clock = {}

    def start(scene, *_):
        clock["t"] = time.perf_counter()

    def wrote(scene, *_):
        print(f"AVE frame {scene.frame_current} {time.perf_counter() - clock.get('t', time.perf_counter()):.3f}",
              flush=True)

    bpy.app.handlers.render_pre.append(start)
    bpy.app.handlers.render_write.append(wrote)
    bpy.ops.render.render(animation=True)


def _motion_blur(sc, shutter: float) -> None:
    """Motion blur chalu: shutter frame ke beech (center: frame ka pal hi beech mein, labels ka 2D pass usi pal pe
    tikta hai). Cycles: object/camera ki chaal (transform) blur; Eevee: kai time-steps."""
    r = sc.render
    r.use_motion_blur = True
    r.motion_blur_shutter = float(shutter)
    for owner in (r, getattr(sc, "cycles", None)):  # Blender version ke hisaab se kahin ek jagah
        try:
            owner.motion_blur_position = "CENTER"
            break
        except (AttributeError, TypeError):
            continue
    try:
        sc.eevee.motion_blur_steps = max(int(sc.eevee.motion_blur_steps), 4)
    except AttributeError:
        pass


def _cycles_device(bpy) -> str:
    """GPU mile to GPU (OptiX/CUDA/HIP/oneAPI), warna CPU. Laptop (Intel UHD) pe CPU hi."""
    try:
        cp = bpy.context.preferences.addons["cycles"].preferences
    except KeyError:
        return "CPU"
    for kind in ("OPTIX", "CUDA", "HIP", "ONEAPI"):
        try:
            cp.compute_device_type = kind
            cp.get_devices()
        except (TypeError, AttributeError):
            continue
        gpus = [d for d in cp.devices if d.type != "CPU"]
        if gpus:
            for d in cp.devices:
                d.use = d.type != "CPU"
            return f"GPU {kind}"
    try:
        cp.compute_device_type = "NONE"
    except TypeError:
        pass
    return "CPU"


if __name__ == "__main__":
    if "--inner" in sys.argv:
        _inner(sys.argv[sys.argv.index("--") + 1:])
    else:
        main()
