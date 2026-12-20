"""Farm ka remote runner: ek job (ya machine ke hisse ki kai jobs) cloud machine pe chalao (CLOUD_EXPORT_PLAN.md).

Sirf stdlib (Python 3.10+) — Modal container / GitHub machine pe hamara editor/ package nahi hota; yeh file aur
`farm_steps.py` (call steps, Agent D) saath bheji jaati hain. Windows pe bhi chalta hai (tests).

Job JSON (editor.farm.remote_job banata hai):
    {"id": "c0003", "steps": [Step...], "outputs": {"video": "{tmp}/v.mp4"},
     "inputs": {"<ID>": "https://...GET"},     # machine pe download -> <root>/<job>/in/<ID>
     "urls":   {"<ID>": "https://...GET"},     # badi file (raw / mic): ffmpeg seedha link se padhe ({url:ID})
     "puts":   {"video": "https://...PUT"},    # output R2 pe
     "result_put": "https://...PUT" | null}    # result JSON bhi R2 pe (GitHub: laptop wahin se padhta hai)

    python farm_runner.py job.json                                   # ek job
    python farm_runner.py --batch jobs.json --machine 3 --lanes 2    # GitHub: is machine ki jobs ("m" == 3)
Har job ke baad ek line: FARM_RESULT {"id":..., "ok":..., "secs":..., ...}
"""

from __future__ import annotations

import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

PLACEHOLDER = re.compile(r"\{(in|inf|url):([0-9a-f]{12}[^}]*)\}|\{tmp\}")  # editor.farm jaisa hi (test milata hai)
ROOT = "/tmp/ave" if os.name != "nt" else os.path.join(os.environ.get("TEMP", "."), "ave")
HERE = Path(__file__).resolve().parent
UA = "Mozilla/5.0 (X11; Linux x86_64) ave-farm"
BLOCK = 1024 * 1024
TRIES = 5
# Raw / mic machine pe download nahi hote: ffmpeg seedha presigned https se padhta hai ({url:ID}). Connection beech mein
# toote to ffmpeg 9 "Stream ends prematurely" + "Error during demuxing" likh ke exit 0 deta hai — tukda adhoora, aur
# aage ke step aakhri frame dohra ke ginti poori kar dete (ruki hui video, koi jaanch nahi pakadti). Atka hua
# connection kabhi khatam hi nahi hota (container ki seema tak paisa). Isliye har https input pe: toote to wahin se
# dobara jodo, 60 s kuch na aaye to galti (21 Nov 2026, local server se naapa)
NET_ARGS = ["-reconnect", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "30",
            "-rw_timeout", "60000000"]
BROKEN_INPUT = ("Error during demuxing",)  # dobara jodna bhi fail: ffmpeg phir bhi exit 0 — job fail gino
_locks: dict[str, threading.Lock] = {}
_glock = threading.Lock()


def filter_escape(path) -> str:
    """editor.farm.filter_escape jaisa: Windows path filter text ke andar."""
    return "'" + str(path).replace("\\", "/").replace(":", "\\:") + "'"


def resolve(text: str, tmp, files: dict, urls: dict) -> str:
    """editor.farm.resolve jaisa hi (machine pe). files: ID -> local path; urls: ID -> https."""
    def sub(m: re.Match) -> str:
        if m.group(0) == "{tmp}":
            return Path(tmp).as_posix()
        kind, fid = m.group(1), m.group(2)
        if kind == "url":
            return urls.get(fid) or str(files[fid])
        p = files[fid]
        return filter_escape(p) if kind == "inf" and sys.platform == "win32" else str(p)
    return PLACEHOLDER.sub(sub, text)


def _resolve_any(v, tmp, files, urls):
    if isinstance(v, str):
        return resolve(v, tmp, files, urls)
    if isinstance(v, list):
        return [_resolve_any(x, tmp, files, urls) for x in v]
    if isinstance(v, dict):
        return {k: _resolve_any(x, tmp, files, urls) for k, x in v.items()}
    return v


def used_ids(job: dict) -> set[str]:
    """Job ke steps mein kaunse IDs aate hain (sirf wahi download)."""
    return {m.group(2) for m in PLACEHOLDER.finditer(json.dumps(job.get("steps", []))) if m.group(2)}


def _retry(fn, what: str):
    err = None
    for i in range(TRIES):
        try:
            return fn()
        except (OSError, http.client.HTTPException) as e:  # URLError / HTTPError / timeout sab OSError
            err = e
            if isinstance(e, urllib.error.HTTPError) and e.code in (400, 401, 403, 404):
                break  # link galat / expire: dobara se kuch nahi badlega
            time.sleep(min(2 ** i, 20))
    raise RuntimeError(f"{what}: {err}")


def fetch(url: str, dst: Path) -> int:
    """url -> dst (pehle .part, phir rename). Bytes lautata hai."""
    dst = Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    part = dst.with_name(dst.name + ".part")

    def go() -> int:
        n = 0
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=120) as r, open(part, "wb") as f:
            while True:
                b = r.read(BLOCK)
                if not b:
                    break
                f.write(b)
                n += len(b)
        os.replace(part, dst)
        return n
    return _retry(go, f"download {dst.name}")


def put(path: Path, url: str) -> int:
    """path ko presigned PUT link pe (R2). Bytes lautata hai."""
    path = Path(path)
    size = path.stat().st_size

    def go() -> int:
        with open(path, "rb") as f:
            req = urllib.request.Request(url, data=f, method="PUT", headers={
                "Content-Length": str(size), "Content-Type": "application/octet-stream", "User-Agent": UA})
            with urllib.request.urlopen(req, timeout=300) as r:
                r.read()
        return size
    return _retry(go, f"upload {path.name}")


class _Slice:
    """File ka [offset, offset+length) hissa, urllib ke body ke liye (poora RAM mein nahi)."""

    def __init__(self, f, offset: int, length: int):
        self.f, self.left = f, length
        f.seek(offset)

    def read(self, n: int = -1) -> bytes:
        if self.left <= 0:
            return b""
        b = self.f.read(self.left if n is None or n < 0 else min(n, self.left))
        self.left -= len(b)
        return b


def put_range(path: Path, offset: int, length: int, url: str) -> int:
    """File ka ek hissa presigned PUT pe (R2 ek PUT mein 5 GB se zyada nahi leta: bada final hisson mein)."""
    path = Path(path)

    def go() -> int:
        with open(path, "rb") as f:
            req = urllib.request.Request(url, data=_Slice(f, offset, length), method="PUT", headers={
                "Content-Length": str(length), "Content-Type": "application/octet-stream", "User-Agent": UA})
            with urllib.request.urlopen(req, timeout=300) as r:
                r.read()
        return length
    return _retry(go, f"upload {path.name} [{offset}+{length}]")


def put_bytes(data: bytes, url: str) -> None:
    def go() -> None:
        req = urllib.request.Request(url, data=data, method="PUT", headers={
            "Content-Length": str(len(data)), "Content-Type": "application/json", "User-Agent": UA})
        with urllib.request.urlopen(req, timeout=60) as r:
            r.read()
    _retry(go, "result upload")


def ffmpeg_bin() -> str:
    return os.environ.get("AVE_FFMPEG") or "ffmpeg"


def net_args(args: list[str]) -> list[str]:
    """Har `-i http(s)://…` se pehle NET_ARGS (input ke options: agle -i pe lagte hain). Local files pe nahi —
    yeh options sirf http ke hain, doosre input pe ffmpeg "Option not found" deta."""
    out: list[str] = []
    for i, a in enumerate(args):
        if a == "-i" and i + 1 < len(args) and str(args[i + 1]).startswith(("http://", "https://")):
            out += NET_ARGS
        out.append(a)
    return out


def info() -> dict:
    """Machine ki jaankari: ffmpeg version, https chalta hai ya nahi, core."""
    d = {"cores": os.cpu_count(), "host": socket.gethostname()}
    try:
        d["ffmpeg"] = subprocess.run([ffmpeg_bin(), "-version"], capture_output=True, text=True,
                                     timeout=30).stdout.splitlines()[0]
        prot = subprocess.run([ffmpeg_bin(), "-hide_banner", "-protocols"], capture_output=True, text=True,
                              timeout=30).stdout.split()
        d["https"] = "https" in prot
    except (OSError, IndexError, subprocess.SubprocessError) as e:
        d["ffmpeg"], d["https"] = f"? ({e})", False
    try:  # Linux: cgroup ki asli CPU seema (Modal: cpu=(c, c))
        q, per = open("/sys/fs/cgroup/cpu.max").read().split()[:2]
        d["cgroup_cpus"] = None if q == "max" else round(int(q) / int(per), 2)
    except (OSError, ValueError):
        pass
    return d


def _cached(fid: str, url: str, root: Path) -> tuple[Path, int]:
    """Ek machine pe ek input ek hi baar download (kai jobs / lanes ek saath maangein to bhi)."""
    with _glock:
        lock = _locks.setdefault(fid, threading.Lock())
    dst = root / "_cache" / fid
    with lock:
        if dst.is_file():
            return dst, 0
        return dst, fetch(url, dst)


def _link(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists():
        dst.unlink()
    try:
        os.link(src, dst)
    except OSError:
        shutil.copy2(src, dst)


def _steps_module(lib: Path | None):
    d = str(lib or HERE)
    if d not in sys.path:
        sys.path.insert(0, d)
    import farm_steps  # noqa: PLC0415 — Agent D ka module, sirf call step pe chahiye
    return farm_steps


def _lib_module(name: str, lib: Path | None):
    """Call step ki doosri file (jaise morph_core — numpy / opencv wala kaam), machine pe lib mein (laptop: editor/)."""
    import importlib  # noqa: PLC0415
    d = str(lib or HERE)
    if d not in sys.path:
        sys.path.insert(0, d)
    return importlib.import_module(name)


def run_job(job: dict, root=None, lib: Path | None = None, keep: bool = False, extra: dict | None = None) -> dict:
    """Ek job: inputs laao -> steps -> outputs PUT. Galti pe bhi result dict (ok=False, error).
    extra: result mein saath (jaise machine ka info) — result_put se laptop tak."""
    t0 = time.time()
    root = Path(root or ROOT)
    jid = str(job["id"])
    tmp = root / jid
    res = {"id": jid, "ok": False, "error": "", "t_start": t0, "secs": 0.0, "t_in": 0.0, "t_run": 0.0,
           "t_out": 0.0, "steps": [], "mb_in": 0.0, "mb_out": 0.0, "cores": os.cpu_count()}
    res.update(extra or {})
    try:
        shutil.rmtree(tmp, ignore_errors=True)
        (tmp / "in").mkdir(parents=True)
        need = used_ids(job)
        inputs = {k: v for k, v in (job.get("inputs") or {}).items() if k in need}
        urls = dict(job.get("urls") or {})
        missing = need - set(inputs) - set(urls)
        if missing:
            raise RuntimeError(f"inputs ke link nahi: {sorted(missing)}")
        files: dict[str, Path] = {}
        got = 0

        def one(item):
            fid, url = item
            src, n = _cached(fid, url, root)
            _link(src, tmp / "in" / fid)
            return fid, n
        if inputs:
            with ThreadPoolExecutor(min(8, len(inputs))) as ex:
                for fid, n in ex.map(one, inputs.items()):
                    files[fid] = tmp / "in" / fid
                    got += n
        res["t_in"], res["mb_in"] = round(time.time() - t0, 2), round(got / 1e6, 2)
        t1 = time.time()
        for i, st in enumerate(job["steps"]):
            ts = time.time()
            st = _resolve_any(st, tmp, files, urls)
            for name, content in (st.get("texts") or {}).items():
                (tmp / name).parent.mkdir(parents=True, exist_ok=True)
                (tmp / name).write_text(content, encoding="utf-8")
            kind = st.get("kind", "ffmpeg")
            if kind == "ffmpeg":
                r = subprocess.run([ffmpeg_bin(), "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
                                    *net_args([str(a) for a in st.get("args") or []])], capture_output=True,
                                   text=True, errors="replace")
                if r.returncode:
                    raise RuntimeError(f"step {i} ffmpeg code {r.returncode}: {(r.stderr or '').strip()[-1500:]}")
                if any(b in (r.stderr or "") for b in BROKEN_INPUT):  # exit 0 par input poora nahi padha gaya
                    raise RuntimeError(f"step {i} ffmpeg ne input adhoora padha: {(r.stderr or '').strip()[-1500:]}")
            elif kind == "call":  # "fn" = farm_steps ka function, ya "module:function" (lib ki doosri file)
                mod, _, name = str(st["fn"]).rpartition(":")
                getattr(_lib_module(mod, lib) if mod else _steps_module(lib), name)(**(st.get("kw") or {}))
            else:
                raise RuntimeError(f"step {i}: kind? {kind}")
            res["steps"].append(round(time.time() - ts, 2))
        res["t_run"] = round(time.time() - t1, 2)
        t2 = time.time()
        outs = {name: Path(resolve(p, tmp, files, urls)) for name, p in (job.get("outputs") or {}).items()}
        for name, p in outs.items():
            if not p.is_file() or p.stat().st_size == 0:
                raise RuntimeError(f"output nahi bana: {name} ({p.name})")
        puts = job.get("puts") or {}
        sent = 0
        if puts:
            with ThreadPoolExecutor(min(4, len(outs) or 1)) as ex:
                sent = sum(ex.map(lambda kv: put(kv[1], puts[kv[0]]), [(n, p) for n, p in outs.items()
                                                                        if n in puts]))
        res["outputs"] = {n: str(p) for n, p in outs.items()}
        res["sizes"] = {n: p.stat().st_size for n, p in outs.items()}
        res["t_out"], res["mb_out"] = round(time.time() - t2, 2), round(sent / 1e6, 2)
        res["ok"] = True
    except Exception as e:  # har galti result mein (laptop agle backend pe bhejta hai)
        res["error"] = f"{type(e).__name__}: {e}"[-2000:]
    finally:
        res["secs"] = round(time.time() - t0, 2)
        if not keep:
            shutil.rmtree(tmp, ignore_errors=True)
    if job.get("result_put"):
        try:
            put_bytes(json.dumps(res).encode(), job["result_put"])
        except RuntimeError as e:
            res["error"] = (res["error"] + f" | result upload: {e}").strip(" |")
    return res


def run_batch(jobs: list[dict], lanes: int = 2, root=None, lib: Path | None = None,
              extra: dict | None = None) -> list[dict]:
    """Kai jobs, `lanes` ek saath (bade pehle — machine jaldi khaali)."""
    jobs = sorted(jobs, key=lambda j: -float(j.get("cost_s") or 0))
    out = []

    def one(j):
        r = run_job(j, root, lib, extra=extra)
        print("FARM_RESULT " + json.dumps(r), flush=True)
        return r
    with ThreadPoolExecutor(max(1, lanes)) as ex:
        out = list(ex.map(one, jobs))
    return out


def main() -> int:
    import argparse
    ap = argparse.ArgumentParser(description="AVE farm runner")
    ap.add_argument("job", nargs="?", help="ek job ki JSON file")
    ap.add_argument("--batch", help="jobs.json (list); --machine wali jobs chalengi")
    ap.add_argument("--machine", type=int, default=0)
    ap.add_argument("--lanes", type=int, default=2)
    ap.add_argument("--root", default=None)
    a = ap.parse_args()
    d = info()
    print("FARM_INFO " + json.dumps(d), flush=True)
    if a.batch:
        jobs = [j for j in json.load(open(a.batch, encoding="utf-8")) if int(j.get("m", 0)) == a.machine]
        print(f"machine {a.machine}: {len(jobs)} jobs, {a.lanes} ek saath, {d.get('cores')} core", flush=True)
        rs = run_batch(jobs, a.lanes, a.root, extra={"info": d, "machine": a.machine})
        return 1 if any(not r["ok"] for r in rs) else 0
    if not a.job:
        ap.error("job.json ya --batch do")
    r = run_job(json.load(open(a.job, encoding="utf-8")), a.root)
    print("FARM_RESULT " + json.dumps(r), flush=True)
    return 0 if r["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
