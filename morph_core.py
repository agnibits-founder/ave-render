"""Morph cut (dissolve) ke render frames ka asli kaam — akeli file: sirf numpy + opencv + PATH ka ffmpeg.

Laptop (editor.dissolve / editor.vcam) aur Modal ka container (farm "call" step "morph_core:build_full") dono yahi
chalate hain, isliye nateeja ek jaisa. User, 24 Nov 2026: "final export ka har kaam each and everything Modal pe" —
pehle export ke waqt yeh frames laptop pe bante the (raw decode + optical flow). `editor` ka koi import nahi: machine
pe sirf yeh file (farm_runner / farm_steps ke saath) hoti hai.
"""

from __future__ import annotations

import subprocess
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction

import numpy as np

FLOW_W = 480        # harkat (optical flow) itni chaudai pe naapte hain — preview aur render dono mein yahi, look ek jaisa
OCCL = 1.5         # harkat ka aage-peeche ka farak (FLOW_W wale pixel) isse upar = us jagah ghost ki jagah seedha badlo
DAMP = 1.0         # shaq wali jagah harkat kitni dabao (1 = poori 0, wahan khinchav nahi; 0 = purana look)
SNAP_LO, SNAP_HI = 8.0, 20.0  # khiskane ke baad dono frame ki roshni (Y, 8-bit) ka farak: LO se upar ghol kam, HI pe bilkul nahi
# farm_runner.NET_ARGS jaisa: raw R2 ke https link se padhte waqt connection toote to wahin se dobara, 60 s kuch na
# aaye to galti (warna tukda adhoora aur ffmpeg phir bhi exit 0)
NET_ARGS = ["-reconnect", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "30",
            "-rw_timeout", "60000000"]
BROKEN_INPUT = ("Error during demuxing",)


def net_args(args: list) -> list[str]:
    """Har `-i http(s)://…` se pehle NET_ARGS (local file pe nahi — wahan yeh option hai hi nahi)."""
    out: list[str] = []
    for i, a in enumerate(map(str, args)):
        if a == "-i" and i + 1 < len(args) and str(args[i + 1]).startswith(("http://", "https://")):
            out += NET_ARGS
        out.append(a)
    return out


def run(cmd: list) -> bytes:
    """ffmpeg chalao, stdout (raw frames) lautao. https input adhoora padha gaya ho to galti."""
    r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", *net_args(cmd)],
                       capture_output=True, check=True)
    err = r.stderr.decode("utf-8", "replace")
    if any(b in err for b in BROKEN_INPUT):
        raise RuntimeError(f"ffmpeg ne input adhoora padha: {err.strip()[-500:]}")
    return r.stdout


def fmt(pix: str) -> tuple[str, np.dtype, int]:
    """Ghol ke liye frame ka format: yuv 4:4:4 (teeno plane ek naap ke), range aur bit wahi jo video ka."""
    bits = 12 if "12" in pix else 10 if "10" in pix else 8
    proc = pix.replace("420", "444").replace("422", "444") if pix.startswith("yuv") else "yuv444p"
    if "444" not in proc:
        proc = "yuv444p"
    return proc, np.dtype("<u2" if bits > 8 else np.uint8), bits


def morph(a: np.ndarray, b: np.ndarray, bits: int) -> np.ndarray:
    """Morph cut jaisa ghol (user, 18 Nov 2026: seedhe cross-dissolve mein "frame hallucination" — sar/kandhe do
    jagah, ghost). a = pichhle shot ke frame, b = agle ke, dono (F, 3, H, W) yuv 4:4:4. Har frame mein a aur b ke
    beech ki harkat (optical flow, DIS) naapte hain aur dono ko beech ki jagah khiska ke ghulate hain (Super SloMo ka
    seedha andaaza): sar ek jagah se doosri jagah sarakta dikhta hai, do baar nahi. Ghulna dheere shuru, dheere khatam."""
    import cv2
    f, _, H, W = a.shape
    s = max(1, round(W / FLOW_W))
    w, h = W // s, H // s
    gy, gx = np.mgrid[0:H, 0:W].astype(np.float32)
    sy, sx = np.mgrid[0:h, 0:w].astype(np.float32)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)

    def unsure(f01, f10):
        """Jahan harkat ka naap aage-peeche mel nahi khata (tez haath, chhupi/khuli jagah): 0..1."""
        back = cv2.remap(f10, sx + f01[..., 0], sy + f01[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        e = np.hypot(*(f01 + back).transpose(2, 0, 1))
        return cv2.GaussianBlur(cv2.dilate(np.clip((e - OCCL) / OCCL, 0, 1), np.ones((5, 5), np.uint8)), (9, 9), 0)

    def small(y):
        return cv2.resize((y >> (bits - 8)).astype(np.uint8) if bits > 8 else y, (w, h), interpolation=cv2.INTER_AREA)

    def up(fl):
        u = cv2.resize(fl, (W, H), interpolation=cv2.INTER_LINEAR)
        u[..., 0] *= W / w
        u[..., 1] *= H / h
        return u

    out = np.empty_like(a)
    for j in range(f):
        x = (j + 0.5) / f
        t = x * x * (3 - 2 * x)  # smoothstep
        ga, gb = small(a[j, 0]), small(b[j, 0])
        f01, f10 = dis.calc(ga, gb, None), dis.calc(gb, ga, None)  # a(p) ~ b(p + f01(p))
        m = np.maximum(unsure(f01, f10), unsure(f10, f01)) if OCCL else None
        if OCCL and DAMP:
            # galat harkat se khinchi/do-hari cheez (logo, baanh ka kinara) na bane: shaq wali jagah harkat 0 —
            # wahan bina khinche pichhla frame, phir seedha agla (9 Dec 2026, jod 1833 ka doubled logo)
            keep = (1 - DAMP * np.clip(m * 2, 0, 1))[..., None]
            f01, f10 = f01 * keep, f10 * keep
        ft0 = up(-(1 - t) * t * f01 + t * t * f10)  # beech ke frame se a tak
        ft1 = up((1 - t) ** 2 * f01 - t * (1 - t) * f10)  # beech ke frame se b tak
        pa, pb = (cv2.remap(np.ascontiguousarray(v[j].transpose(1, 2, 0)), gx + fl[..., 0], gy + fl[..., 1],
                            cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) for v, fl in ((a, ft0), (b, ft1)))
        # mel na khaane wali jagah do-do haath na dikhen: wahan aadhe tak pichhla, phir agla (baaki jagah dheere ghule).
        # 2 frame mein ghol ke dekha (9 Dec 2026): bade haath ke farak pe aadhe-paardarshi haath = ghost, user ka
        # "hallucination" — ek frame ka seedha badlav hi saaf hai.
        if not OCCL:
            mix = (1 - t) * pa.astype(np.float32) + t * pb.astype(np.float32)
        else:
            # 9 Dec 2026 (user: "morph cut ka frame bigda huwa", teen jod): sirf harkat ka shaq kaafi nahi — khiskane
            # ke baad bhi jahan dono frame mel nahi khaate (haath alag jagah, aankh band/khuli, munh) wahan ghol =
            # khinchi naak, aadha-paardarshi haath. Wahan ghol nahi: aadhe tak pichhla asli frame, phir agla asli
            # (bina khinche), pakka (sakht) kinara; jahan mel khaata hai wahan pehle jaisa khiska ke ghol.
            k = np.float32(2 ** (bits - 8))
            ra, rb = (cv2.GaussianBlur(cv2.resize(np.ascontiguousarray(p[..., 0], np.float32) / k, (w, h),
                                                  interpolation=cv2.INTER_AREA), (5, 5), 0) for p in (pa, pb))
            sm = np.maximum(m, np.clip((np.abs(ra - rb) - SNAP_LO) / (SNAP_HI - SNAP_LO), 0, 1))
            sm = np.clip(cv2.GaussianBlur(cv2.dilate(sm, np.ones((5, 5), np.uint8)), (9, 9), 0) * 2.5, 0, 1)
            sn = cv2.resize(sm, (W, H), interpolation=cv2.INTER_LINEAR)[..., None]
            real = (b[j] if t > 0.5 else a[j]).transpose(1, 2, 0).astype(np.float32)
            mix = sn * real + (1 - sn) * ((1 - t) * pa.astype(np.float32) + t * pb.astype(np.float32))
        out[j] = (mix + 0.5).astype(a.dtype).transpose(2, 0, 1)
    return out


def tree(ts: list[str]) -> str:
    """a+b+... — ffmpeg ek expression mein bahut '+' nahi leta (cut.select_expr jaisa)."""
    if len(ts) <= 8:
        return "+".join(ts)
    mid = len(ts) // 2
    return f"({tree(ts[:mid])})+({tree(ts[mid:])})"


def _pair(video: str, fps: str, f: int, B1: int, A2: int, pts0: int, w: int, h: int, pix: str):
    """Jod (B1 = pichhle hisse ke baad ka pehla raw frame, A2 = agle ka pehla) ke dono taraf f/2-f/2 frame, render
    ke frame grid pe (setpts-pehla frame, fps), 4:4:4: (a, b, bits) — dono (f, 3, h, w)."""
    rate, half = Fraction(fps), f // 2
    proc, dt, bits = fmt(pix)
    args, chains = [], []
    for n, (at, lbl) in enumerate(((B1, "a"), (A2, "b"))):
        args += ["-ss", f"{max(float((at - half) / rate) - 1.5, 0):.6f}", "-i", video]
        chains.append(f"[{n}:v]setpts=PTS-{pts0},fps={fps},trim=start_pts={at - half}:end_pts={at + half},"
                      f"setpts=N/({fps})/TB[{lbl}]")
    data = run(["-copyts", *args, "-filter_complex", f"{';'.join(chains)};[a][b]concat=n=2:v=1:a=0[o]",
                "-map", "[o]", "-an", "-fps_mode", "passthrough", "-pix_fmt", proc, "-f", "rawvideo", "-"])
    if len(data) != 2 * f * 3 * h * w * dt.itemsize:
        raise RuntimeError(f"morph: jod {B1}/{A2} ke {f} frame nahi bane ({len(data)} bytes)")
    fa, fb = np.split(np.frombuffer(data, dt).reshape(-1, 3, h, w), 2)
    return fa, fb, bits


def build_pair(video: str, out: str, *, fps: str, frames: int, B1: int, A2: int, pts0: int, w: int, h: int,
               pix: str) -> None:
    """Ek jod ke `frames` ghule frames, poore size pe — frame j time j/fps pe (editor.vcam ke segment ki clip inhe
    jod pe blend karti hai). video local raasta ya https (Modal pe R2 ka link)."""
    fa, fb, bits = _pair(video, fps, int(frames), int(B1), int(A2), pts0, w, h, pix)
    proc = fmt(pix)[0]
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", proc,
                    "-s", f"{w}x{h}", "-framerate", str(Fraction(fps)), "-i", "-", "-c:v", "libx264",
                    "-preset", "veryfast", "-crf", "12", "-bf", "0", "-pix_fmt", pix, "-an", "-f", "mp4", str(out)],
                   input=morph(fa, fb, bits).tobytes(), capture_output=True, check=True)


def build_full(video: str, out: str, *, fps: str, frames: int, act: list, pts0: int, w: int, h: int, pix: str,
               workers: int = 4) -> None:
    """Asli video se har jod ke `frames` ghule frames, render ke hi frame grid pe (setpts-pehla frame, fps), ek file
    `out` mein: pehla frame time 0 pe (khaali), phir jod k ka frame j time (S_k + j - 0.25) / fps pe — render ka
    blend wahi frame uthata hai (apne time se pehle wala sabse taaza). act: har jod [hissa, B1, A2, S]
    (editor.dissolve.active); pts0: video ka pehla pts; w, h, pix: video ka naap aur pix_fmt. video local raasta ya
    https (Modal pe R2 ka presigned link — sirf jod ke aas-paas ke bytes padhe jaate hain)."""
    f = int(frames)
    rate = Fraction(fps)
    proc = fmt(pix)[0]

    def patch(x) -> bytes:
        _, B1, A2, _ = x
        fa, fb, bits = _pair(video, fps, f, B1, A2, pts0, w, h, pix)
        return morph(fa, fb, bits).tobytes()

    terms = [f"between(N,{1 + k * f},{k * f + f})*({s - k * f - 1.25})" for k, (*_, s) in enumerate(act)]
    tb = 4 * rate.numerator  # chauthai frame ka khiskaav poore number mein
    enc = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", proc,
                            "-s", f"{w}x{h}", "-framerate", str(rate), "-i", "-",
                            "-vf", f"settb=1/{tb},setpts='(N+{tree(terms)})*{4 * rate.denominator}+0.5'",
                            "-fps_mode", "passthrough", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12",
                            "-bf", "0", "-pix_fmt", pix, "-an", "-f", "mp4", str(out)], stdin=subprocess.PIPE)
    try:
        with ThreadPoolExecutor(workers) as ex:
            for b in range(0, len(act), workers):  # thode-thode karke: 1080p ke frames RAM mein dher na lagein
                for k, data in enumerate(ex.map(patch, act[b:b + workers])):
                    if b + k == 0:
                        enc.stdin.write(data[:len(data) // f])  # time 0 ka frame (kabhi dikhta nahi)
                    enc.stdin.write(data)
    finally:
        enc.stdin.close()
        enc.wait()
    if enc.returncode:
        raise RuntimeError("dissolve: frames ki file nahi bani")
