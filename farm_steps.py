"""Farm ke "call" steps (editor.farm Step(kind="call", fn=..., kw=...)) — cloud machine pe runner ke saath jaata hai.

Sirf stdlib (subprocess / json / re) + PATH pe ffmpeg: Linux (Modal / GitHub) aur Windows (laptop) dono pe chale.
`editor` package ka koi import nahi — machine pe sirf yahi file hoti hai.
"""

from __future__ import annotations

import json
import re
import subprocess

# editor.loudness jaise hi (wahan se kw mein aate hain; default yahi taaki file akeli bhi chale)
MARGIN_DB = 0.8
TOLERANCE_DB = 0.3


def _ffmpeg(*args) -> None:
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)], check=True)


def measure(path: str, af: str = "") -> dict:
    """editor.loudness.measure jaisa: {"i": LUFS, "tp": dBTP, "lra": LU} — af diya ho to us filter ke baad."""
    chain = f"{af}," if af else ""
    p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-vn", "-af",
                        f"{chain}loudnorm=print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
    data = json.loads(re.findall(r"\{[^{}]*\}", p.stderr)[-1])
    return {"i": float(data["input_i"]), "tp": float(data["input_tp"]), "lra": float(data["input_lra"])}


def loudness_chain(gain_db: float, peak: float, sr: int, margin: float = MARGIN_DB) -> str:
    """editor.loudness._chain jaisa (test barabari jaanchta hai): 4x pe gain + true-peak limiter, wapas sr."""
    limit = 10 ** ((peak - margin) / 20)
    return (f"aresample={sr * 4},volume={gain_db:.2f}dB,"
            f"alimiter=limit={limit:.4f}:attack=3:release=60:level=disabled,aresample={sr}")


def loudness(src: str, dst: str, target: float = -14.0, peak: float = -1.0, sr: int = 48000, samples: int = 0,
             bitrate: str = "192k", margin: float = MARGIN_DB, tolerance: float = TOLERANCE_DB,
             report: str = "") -> dict:
    """editor.loudness.normalize wala niyam, sirf awaaz pe: src (PCM/FLAC) naapo -> gain = target - I -> gain +
    limiter ke baad dobara naapo -> farq tolerance se zyada to utna aur -> dst (AAC). samples > 0: dst theek
    itne samples (apad/atrim — lambai video se mile). report: naap ki json (laptop pe print ke liye).
    Lautao: {"before", "after", "gain"} (normalize jaisa)."""
    before = measure(src)
    gain = target - before["i"]
    after = measure(src, loudness_chain(gain, peak, sr, margin))
    if abs(target - after["i"]) > tolerance:  # limiter ne jo dabaya, utna aur
        gain += target - after["i"]
    pad = f",apad=whole_len={samples},atrim=end_sample={samples}" if samples else ""
    _ffmpeg("-i", src, "-vn", "-af", loudness_chain(gain, peak, sr, margin) + pad, "-c:a", "aac", "-b:a", bitrate, dst)
    done = measure(dst)
    if done["tp"] > peak:
        # AAC ne tez transient pe chhat paar ki: purane raaste mein awaaz kai AAC peedhi se guzri thi (upar ki
        # frequency pehle hi kam) to overshoot ~0.3 dB; yahan PCM se seedha ek AAC — andriod-vs-flutter pe 1.5 dB
        # naapa (-0.3 dBTP). Chhat utni neeche karke ek baar dobara, taaki true peak hadd ke andar (normalize ka maqsad)
        margin += done["tp"] - peak + 0.1
        _ffmpeg("-i", src, "-vn", "-af", loudness_chain(gain, peak, sr, margin) + pad, "-c:a", "aac", "-b:a", bitrate,
                dst)
        done = measure(dst)
    out = {"before": before, "after": done, "gain": round(gain, 2), "margin": round(margin, 2)}
    if report:
        with open(report, "w", encoding="utf-8") as f:
            json.dump(out, f)
    return out
