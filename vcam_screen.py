"""LED screen ki parat (editor.vcam ka "set" / "world" segment): har frame ka RGBA, kai thread mein. Alag file isliye
ki GitHub machine pe bhi chale (sirf numpy + opencv) — editor.vcam poora import karna cut / transcript / popups tak
khinchta hai. editor.vcam inhe isi naam se aage deta hai.

world: har frame do parat ek ke neeche ek (w x (RH + h)): upar TV wali parat (set jaisi, _screen_box ke size pe,
background pe — plate ki chaal ke saath), neeche poori frame ki "duniya" (output ke px mein, plate ke baad). Duniya
TV ke parde (set pose mein jahan dikhta hai) se poori 1920x1080 tak phailti hai (smootherstep); poori pe graphic 1:1.
"""
from __future__ import annotations

import math
import os
import subprocess
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

SCREEN_MARGIN = 0.12   # screen ki parat (glow, parchhai, farsh pe aks) ka hissa screen se itna (chaudai) bahar tak
BEZEL = 0.006          # screen ka kaala frame (chaudai ka hissa)
GLOW = 0.35            # screen ki roshni deewar pe
REFLECT = 0.11         # farsh pe screen ka aks


WORLD_FADE = 0.12      # world: duniya ki parat phailne ke pehle itne hisse mein dikhne lagti hai (TV ke parde ke upar)


def p_value(i: int, n: int, rin: int, rout: int) -> float:
    """p_expr jaisa hi, Python mein (screen ki parat ke liye). rout = 0: wapas nahi (world "cut" — aakhir tak)."""
    x = min(i / rin, (n - 1 - i) / rout) if rout > 0 else i / rin
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


def smoother(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return x * x * x * (x * (6 * x - 15) + 10)


def world_g(i: int, world: dict) -> float:
    """world: frame i pe duniya kitni phaili (0 = TV ka parda, 1 = poori frame). gs = phailna shuru, gn = kitne frame
    mein, ge = simatna shuru (None = "cut": aakhir tak poori)."""
    gs, gn, ge = int(world["gs"]), max(1, int(world["gn"])), world.get("ge")
    x = (i - gs) / gn
    if ge is not None:
        x = min(x, (int(ge) + gn - i) / gn)
    return smoother(x)


def _screen_box(screen: dict, w: int, h: int) -> tuple[int, int, int, int]:
    """Screen ki parat background pe kahan: (x, y, chaudai, unchai) — screen + glow ki jagah, neeche frame tak
    (farsh pe aks). Even px (yuv420 ke rang ke block)."""
    q = np.array(screen["quad"], float) * (w, h)
    m = SCREEN_MARGIN * w
    x0 = max(0, int(math.floor((q[:, 0].min() - m) / 2)) * 2)
    x1 = min(w // 2 * 2, int(math.ceil((q[:, 0].max() + m) / 2)) * 2)
    y0 = max(0, int(math.floor((q[:, 1].min() - m) / 2)) * 2)
    return x0, y0, x1 - x0, h // 2 * 2 - y0


def screen_frames(screen: dict, graphic: Path, offset: float, w: int, h: int, n: int, rin: int, rout: int, fps,
                  world: dict | None = None):
    """Har frame ki screen parat (RGBA bytes, _screen_box ke size pe, seedha alpha): parchhai, deewar pe roshni,
    farsh pe aks, kaala frame, parda (graphic chalta hua), halki chamak. P = 0 pe poori khaali (aam composite).
    world (editor.vcam.world_plan): frame lamba w x (RH + h) — upar TV ki parat (RW x RH), neeche duniya (w x h);
    graphic segment ke pehle frame se chalta (lead 0), TV ki baaki cheezein (glow, aks, frame) duniya phailte gayab."""
    import cv2

    x0, y0, RW, RH = _screen_box(screen, w, h)
    q = (np.array(screen["quad"], np.float32) * (w, h) - (x0, y0)).astype(np.float32)
    unit = np.float32([[0, 0], [1, 0], [1, 1], [0, 1]])
    hq = cv2.getPerspectiveTransform(unit, q)
    qw, qh = float(np.linalg.norm(q[1] - q[0])), float(np.linalg.norm(q[3] - q[0]))
    ex, ey = BEZEL * w / qw, BEZEL * w / qh
    qi = cv2.perspectiveTransform(np.float32([[[ex, ey], [1 - ex, ey], [1 - ex, 1 - ey], [ex, 1 - ey]]]), hq)[0]

    def poly(pts: np.ndarray, size: tuple[int, int] | None = None) -> np.ndarray:
        m = np.zeros(size or (RH, RW), np.uint8)
        cv2.fillConvexPoly(m, np.round(pts * 16).astype(np.int32), 255, cv2.LINE_AA, 4)
        return m.astype(np.float32) / 255

    mo, mi = poly(q), poly(qi)
    dy = max(1, round(0.012 * h))
    shadow = np.zeros_like(mo)
    shadow[dy:] = mo[:-dy]
    shadow = cv2.GaussianBlur(shadow, (0, 0), 0.01 * w) * 0.45
    rim = np.clip(mo - np.vstack([np.zeros((2, RW), np.float32), mo[:-2]]), 0, 1)  # upar ke kinaare ki patti
    bezel_c = np.float32([12, 12, 14]) / 255 + 0.22 * rim[..., None]
    base_c = np.float32([8, 8, 10]) / 255
    yy, xx = np.mgrid[0:RH, 0:RW].astype(np.float32)
    qx0, qy0 = q[:, 0].min(), q[:, 1].min()
    u = (xx - qx0) / qw * 0.7 + (yy - qy0) / qh * 0.3
    sheen = 0.06 * np.exp(-((u - 0.32) / 0.1) ** 2) * mi
    # farsh pe aks: farsh ki lakeer ke neeche ulta, screen ke aks se 0.15 h tak dheere gayab
    fr = float(screen["floor"]) * h - y0
    y_rb = 2 * float(screen["floor"]) * h - float(q[:, 1].max() + y0)
    rows = np.arange(RH)
    src = np.round(2 * fr - rows).astype(int)
    ok = (rows > fr) & (src >= 0) & (src < RH)
    fade = np.where(ok, REFLECT * np.clip(1 - np.maximum(0, rows + y0 - y_rb) / (0.15 * h), 0, 1), 0)
    keep = np.flatnonzero(fade > 0)
    r0, r1 = (int(keep[0]), int(keep[-1]) + 1) if len(keep) else (0, 0)
    fade = fade.astype(np.float32)[:, None]
    pad = math.ceil(0.004 * w * 4)  # blur ki pahunch
    # graphic parde ke size pe, kram se (screen on hone ke saath shuru)
    gw = max(2, round(float(np.linalg.norm(qi[1] - qi[0])) / 2) * 2)
    gh = max(2, round(float(np.linalg.norm(qi[3] - qi[0])) / 2) * 2)
    lead = 0 if world else math.ceil(0.45 * rin)
    need = max(1, n - lead)
    fw, fh = (w, h) if world else (gw, gh)  # world: graphic poori frame ke size pe (TV ke liye har frame chhota)
    dec = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-ss", f"{offset:.3f}",
                            "-i", str(graphic), "-vf", f"fps={fps},scale={fw}:{fh}:flags=area,"
                            f"tpad=stop_mode=clone:stop=-1", "-frames:v", str(need), "-an",
                            "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    gm = cv2.getPerspectiveTransform(np.float32([[0, 0], [gw, 0], [gw, gh], [0, gh]]), qi)
    size = fw * fh * 3
    empty = np.zeros((RH + h, w, 4) if world else (RH, RW, 4), np.uint8).tobytes()
    if world:  # duniya ka shuru wala chaukor: TV ka parda (bg ke px) set pose mein output pe kahan dikhta
        pcx, pcy, pkz, pdx = (float(v) for v in world["plate"])
        wq0 = (qi + (x0, y0)).astype(np.float64)
        wq0 = np.stack([pcx + (wq0[:, 0] - pcx) * (1 + pkz) + pdx, pcy + (wq0[:, 1] - pcy) * (1 + pkz)], axis=1)
        full = np.float64([[-0.5, -0.5], [w - 0.5, -0.5], [w - 0.5, h - 0.5], [-0.5, h - 0.5]])  # px ke kinaare

    def frames_in():  # (i, graphic ka frame) kram se — decode ek hi jagah
        frame, have = np.zeros((fh, fw, 3), np.uint8), -1
        for i in range(n):
            gi = max(0, i - lead)
            while have < gi:
                buf = dec.stdout.read(size)
                if len(buf) < size:  # graphic khatam: aakhri frame hi
                    have = gi
                    break
                frame, have = np.frombuffer(buf, np.uint8).reshape(fh, fw, 3), have + 1
            yield i, frame

    def world_layer(frame: np.ndarray, g: float) -> np.ndarray:
        """Duniya ki parat (h x w x 4): graphic TV ke parde se poori frame tak phaila; poori pe 1:1."""
        lay = np.zeros((h, w, 4), np.uint8)
        if g >= 1:
            lay[..., :3], lay[..., 3] = frame, 255
            return lay
        qd = (1 - g) * wq0 + g * full
        s = max(np.linalg.norm(qd[1] - qd[0]) / w, np.linalg.norm(qd[2] - qd[3]) / w,
                np.linalg.norm(qd[3] - qd[0]) / h, np.linalg.norm(qd[2] - qd[1]) / h)
        img = frame  # (bahar wala src = farsh ke aks ki rows)
        if s < 0.95:  # chhota chaukor: pehle area se chhota (warp mein jhilmil nahi)
            img = cv2.resize(frame, (max(2, round(w * s)), max(2, round(h * s))), interpolation=cv2.INTER_AREA)
        sh_, sw_ = img.shape[:2]
        m = cv2.getPerspectiveTransform(np.float32([[-0.5, -0.5], [sw_ - 0.5, -0.5], [sw_ - 0.5, sh_ - 0.5],
                                                    [-0.5, sh_ - 0.5]]), qd.astype(np.float32))
        lay[..., :3] = cv2.warpPerspective(img, m, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        fa = min(1.0, g / WORLD_FADE)
        fa = fa * fa * (3 - 2 * fa)
        lay[..., 3] = np.clip(poly(qd.astype(np.float32), (h, w)) * (fa * 255) + 0.5, 0, 255)
        return lay

    def one(i: int, frame: np.ndarray) -> bytes:
        """Ek frame ki parat — sirf padhne wali cheezein bahar se, to kai thread ek saath (cv2 / numpy GIL chhodte)."""
        if world:
            g = world_g(i, world)
            if g >= 1:  # poori duniya: TV dikhta hi nahi
                tall = np.zeros((RH + h, w, 4), np.uint8)
                tall[RH:] = world_layer(frame, 1.0)
                return tall.tobytes()
            tv = set_layer(i, cv2.resize(frame, (gw, gh), interpolation=cv2.INTER_AREA), 1 - g)
            if tv is None and g <= 0:
                return empty
            tall = np.zeros((RH + h, w, 4), np.uint8)
            if tv is not None:
                tall[:RH, :RW] = tv
            if g > 0:
                tall[RH:] = world_layer(frame, g)
            return tall.tobytes()
        out = set_layer(i, frame, 1.0)
        return empty if out is None else out.tobytes()

    def set_layer(i: int, frame: np.ndarray, k: float) -> np.ndarray | None:
        """TV ki parat (RH x RW x 4) ya None (khaali). k: parde ke bahar ki cheezein (parchhai, roshni, aks, frame,
        chamak) kitni — set pe 1, world mein duniya phailte 0 ki taraf."""
        p = p_value(i, n, rin, rout)
        pa = min(1.0, 1.6 * p)
        pa = pa * pa * (3 - 2 * pa)
        pc = min(max((p - 0.45) / 0.55, 0.0), 1.0)
        pc = pc * pc * (3 - 2 * pc)
        if pa <= 0:
            return None
        content = cv2.warpPerspective(frame, gm, (RW, RH), flags=cv2.INTER_LINEAR).astype(np.float32) / 255
        content *= mi[..., None]
        flash = 0.35 * max(0.0, 1 - abs(pc - 0.2) / 0.2)  # chalu hote waqt halki safed jhapak
        ap = mi * pa
        ab = mo * pa if k == 1 else mo * (pa * k)
        panel = np.clip(base_c + content * pc + flash, 0, 1) * ap[..., None]
        lc = panel + bezel_c * ab[..., None] * (1 - ap[..., None])  # parda kaale frame ke upar
        la = ap + ab * (1 - ap)
        # parchhai sabse neeche
        c = np.zeros((RH, RW, 3), np.float32)
        a = shadow * pa if k == 1 else shadow * (pa * k)
        # deewar pe roshni (parde ka dhundhla roop, chaar guna chhota karke)
        small = cv2.resize(content * pc, (max(1, RW // 4), max(1, RH // 4)), interpolation=cv2.INTER_AREA)
        glow = cv2.resize(cv2.GaussianBlur(small, (0, 0), 0.04 * w / 4), (RW, RH),
                          interpolation=cv2.INTER_LINEAR) * (GLOW if k == 1 else GLOW * k)
        ga = glow.max(axis=2)
        c, a = glow + c * (1 - ga[..., None]), ga + a * (1 - ga)
        if r1 > r0 and k > 0:  # farsh pe aks (sirf us patti mein, dhundhla)
            b0, b1 = max(0, r0 - pad), min(RH, r1 + pad)
            rc = np.zeros((b1 - b0, RW, 3), np.float32)
            ra = np.zeros((b1 - b0, RW), np.float32)
            idx = np.clip(src[r0:r1], 0, RH - 1)
            rc[r0 - b0:r1 - b0] = lc[idx] * (fade[r0:r1, :, None] if k == 1 else fade[r0:r1, :, None] * k)
            ra[r0 - b0:r1 - b0] = la[idx] * (fade[r0:r1] if k == 1 else fade[r0:r1] * k)
            rc = cv2.GaussianBlur(rc, (0, 0), 0.004 * w)
            ra = cv2.GaussianBlur(ra, (0, 0), 0.004 * w)
            c[b0:b1], a[b0:b1] = rc + c[b0:b1] * (1 - ra[..., None]), ra + a[b0:b1] * (1 - ra)
        c, a = lc + c * (1 - la[..., None]), la + a * (1 - la)
        sa = sheen * pa if k == 1 else sheen * (pa * k)
        c, a = sa[..., None] + c * (1 - sa[..., None]), sa + a * (1 - sa)
        rgb = np.where(a[..., None] > 1e-5, c / np.maximum(a[..., None], 1e-5), 0)
        out = np.empty((RH, RW, 4), np.uint8)
        out[..., :3] = np.clip(rgb * 255 + 0.5, 0, 255)
        out[..., 3] = np.clip(a * 255 + 0.5, 0, 255)
        return out

    # frames kai thread mein, kram wahi (18 Nov 2026: 1080p pe ek thread 230 frame = 149 s, ffmpeg isi ka intezaar
    # karta tha). Aage sirf 2 x threads frame: lambi clip pe bhi memory kam.
    workers = max(1, min(4, (os.cpu_count() or 2) - 1))
    try:
        with ThreadPoolExecutor(workers) as ex:
            pending: deque = deque()
            for i, frame in frames_in():
                pending.append(ex.submit(one, i, frame))
                if len(pending) >= 2 * workers:
                    yield pending.popleft().result()
            while pending:
                yield pending.popleft().result()
    finally:
        dec.kill()
        dec.wait()


def render_item(args: list, feed: dict) -> None:
    """Modal ke container pe (farm call step "vcam_screen:render_item", editor.vcam.modal_build): segment ki clip —
    ffmpeg (args = inputs + graph + output, editor.vcam.build jaise) ko LED screen ki parat stdin pe (screen_frames).
    Final export ka har kaam Modal pe (user, 24 Nov 2026); pehle yeh GitHub ke run_vcam.py / laptop pe hota tha."""
    import tempfile
    import threading
    try:  # machine pe akeli file; laptop (tests) pe editor package
        from morph_core import BROKEN_INPUT, net_args
    except ImportError:
        from editor.morph_core import BROKEN_INPUT, net_args
    with tempfile.TemporaryFile() as err:
        proc = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *net_args(list(args))],
                                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err)
        broke: list[BaseException] = []

        def pump() -> None:
            try:
                for chunk in screen_frames(feed["screen"], Path(feed["graphic"]), float(feed["offset"]), feed["w"],
                                           feed["h"], feed["n"], feed["rin"], feed["rout"], feed["fps"],
                                           world=feed.get("world")):
                    proc.stdin.write(chunk)
            except OSError:  # ffmpeg ne frames poore le liye aur band ho gaya
                pass
            except BaseException as e:  # noqa: BLE001 — parat banana hi toota (opencv / graphic): clip bina screen ke
                broke.append(e)       # ban jaati (overlay eof_action=pass, ffmpeg exit 0) — galti gino, chupchaap nahi
            finally:
                try:
                    proc.stdin.close()
                except OSError:
                    pass
        writer = threading.Thread(target=pump, daemon=True)
        writer.start()
        proc.wait()
        writer.join(timeout=30)
        err.seek(0)
        text = err.read().decode(errors="replace")
        if broke:
            raise RuntimeError(f"vcam: LED screen ki parat nahi bani ({type(broke[0]).__name__}: {broke[0]})")
        if proc.returncode or any(b in text for b in BROKEN_INPUT):
            raise RuntimeError(f"vcam: ffmpeg ruk gaya (code {proc.returncode}): {text[-2000:]}")
