"""Voice synthesis adapter.

Backends tried in order:
  1. Coqui XTTS-v2 (requires Python <3.12; license: Coqui Public Model License)
  2. Chatterbox TTS (Resemble AI, MIT license) — voice cloning via audio prompt
  3. Labelled synthetic tone (ENABLE_MOCK=true) — NOT a voice clone
"""
import io
import os
import threading
import subprocess
import tempfile
import wave

import numpy as np

from app.utils import config

_model = None
_backend = None
_load_lock = threading.Lock()
_state = {"loaded": False, "attempted": False, "error": None}
_models: dict[str, object] = {}

# preference order for "auto"; explicit picks try that backend first
_BACKEND_ORDER = ["indextts2.5", "indextts2", "f5-tts", "chatterbox", "xtts-v2"]

_HERE = os.path.dirname(os.path.abspath(__file__))
_AI_DIR = os.path.dirname(os.path.dirname(_HERE))  # services/ai
_SUBPROCESS_BACKENDS = {
    # f5-tts needs transformers 5.x; chatterbox needs py3.12 deps — both run
    # in isolated venvs as subprocesses so they can't break IndexTTS.
    "f5-tts": (
        os.path.expanduser("~/f5tts/.venv/Scripts/python.exe"),
        os.path.join(_HERE, "f5_worker.py"),
    ),
    "chatterbox": (
        os.path.join(_AI_DIR, ".venv", "Scripts", "python.exe"),
        os.path.join(_HERE, "chatterbox_worker.py"),
    ),
}


def _subprocess_available(name: str) -> bool:
    py, worker = _SUBPROCESS_BACKENDS[name]
    return os.path.exists(py) and os.path.exists(worker)


def _to_wav_22050(audio_bytes: bytes) -> str:
    """Convert any input audio to a temp 22.05kHz mono WAV, trimming silence
    and normalizing loudness for cleaner voice cloning."""
    fd, path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-i", "pipe:0",
                "-af", "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.2,"
                       "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.2,"
                       "areverse,loudnorm=I=-18:TP=-1.5:LRA=11",
                "-ar", "22050", "-ac", "1", path,
            ],
            input=audio_bytes, capture_output=True, check=True, timeout=300,
        )
    except Exception:
        # fallback: plain conversion without cleanup
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", "pipe:0", "-ar", "22050", "-ac", "1", path],
                input=audio_bytes, capture_output=True, check=True, timeout=120,
            )
        except Exception:
            with open(path, "wb") as f:
                f.write(audio_bytes)
    return path


def _indextts_cfg() -> tuple[str, str]:
    return (
        os.environ.get("INDEXTTS_CFG", "checkpoints/config.yaml"),
        os.environ.get("INDEXTTS_MODEL_DIR", "checkpoints"),
    )


def _load_backend(name: str):
    """Load a single backend; returns model instance or raises."""
    if name in _models:
        return _models[name]
    if name in ("indextts2.5", "indextts2"):
        cfg, model_dir = _indextts_cfg()
        if name == "indextts2.5":
            from indextts.infer_v2_5 import IndexTTS2 as IndexTTS2_5
            m = IndexTTS2_5(cfg_path=cfg, model_dir=model_dir,
                            device=os.environ.get("INDEXTTS_DEVICE") or None)
        else:
            from indextts.infer_v2 import IndexTTS2
            m = IndexTTS2(cfg_path=cfg, model_dir=model_dir, use_fp16=False, use_cuda_kernel=False)
    elif name in _SUBPROCESS_BACKENDS:
        if not _subprocess_available(name):
            raise RuntimeError("worker venv not installed")
        return _SUBPROCESS_BACKENDS[name][1]  # sentinel: worker script path
    elif name == "xtts-v2":
        import TTS  # noqa: F401
        from TTS.api import TTS as CoquiTTS
        from app.utils import config as _cfg
        m = CoquiTTS(_cfg.VOICE_MODEL)
    else:
        raise ValueError(f"unknown voice backend: {name}")
    _models[name] = m
    return m


def _load(preferred: str | None = None):
    """Try preferred backend first, then the rest of the auto order."""
    global _model, _backend
    if _model is not None:
        return _model
    order = list(_BACKEND_ORDER)
    if preferred and preferred != "auto" and preferred in order:
        order.remove(preferred)
        order.insert(0, preferred)
    errors = []
    for name in order:
        try:
            _model = _load_backend(name)
            _backend = name
            _state["loaded"] = True
            return _model
        except Exception as e:  # noqa: BLE001
            errors.append(f"{name}: {e}")
    _state["error"] = "; ".join(errors)
    return None


def is_available() -> tuple[bool, str | None]:
    if _load() is not None:
        return True, _backend
    if config.ENABLE_MOCK:
        return True, "mock-tone"
    return False, _state["error"] or "No voice model installed"


def _wav_bytes(samples: np.ndarray, sr: int = 22050) -> bytes:
    pcm = (np.clip(samples, -1, 1) * 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    return buf.getvalue()


def _resolve_backend(preferred: str | None):
    """Return (model, backend_name); preferred first, auto-order fallback."""
    global _model, _backend
    if preferred and preferred != "auto" and preferred in _BACKEND_ORDER:
        try:
            return _load_backend(preferred), preferred
        except Exception:
            pass  # fall back to auto order
    if _model is None:
        _load()
    return _model, _backend


def _run_subprocess_backend(name: str, text: str, reference_audio: bytes) -> bytes:
    """Run an isolated-venv worker: writes ref wav + invokes script."""
    py, worker = _SUBPROCESS_BACKENDS[name]
    ref_path = _to_wav_22050(reference_audio)
    out_path = os.path.join(tempfile.gettempdir(), f"{name.replace('-', '')}_{os.getpid()}.wav")
    try:
        res = subprocess.run(
            [py, worker, ref_path, text, out_path],
            capture_output=True, text=True, timeout=1800,
        )
        if res.returncode != 0 or not os.path.exists(out_path):
            raise RuntimeError(f"{name} worker failed: {(res.stderr or res.stdout)[-500:]}")
        with open(out_path, "rb") as f:
            return f.read()
    finally:
        for p in (ref_path, out_path):
            try:
                os.unlink(p)
            except OSError:
                pass


def synthesize(text: str, language: str, reference_audio: bytes, reference_mime: str = "audio/wav",
               preferred_model: str | None = None) -> tuple[bytes, str, bool]:
    """Returns (wav_bytes, model_name, is_mock)."""
    # subprocess-isolated backends don't need a loaded model object
    if preferred_model in _SUBPROCESS_BACKENDS and _subprocess_available(preferred_model):
        try:
            return _run_subprocess_backend(preferred_model, text, reference_audio), preferred_model, False
        except Exception as e:  # noqa: BLE001
            import traceback
            msg = f"[voice] {preferred_model} failed: {e}\n{traceback.format_exc()}"
            print(msg, flush=True)
            try:
                with open(os.path.join(_AI_DIR, "voice_errors.log"), "a") as lf:
                    lf.write(msg + "\n---\n")
            except OSError:
                pass
            if not config.ENABLE_MOCK:
                raise
            return _mock_speech(text), "mock-tone", True
    model, backend = _resolve_backend(preferred_model)
    if model is None and _state.get("error"):
        try:
            with open(os.path.join(os.path.dirname(__file__), "..", "..", "voice_errors.log"), "a") as lf:
                lf.write(f"[voice] model load failed: {_state['error']}\n---\n")
        except OSError:
            pass
    if model is not None:
        try:
            if backend == "xtts-v2":
                import TTS  # noqa: F401
                kwargs = {"language": language} if language else {}
                wav = model.tts(text=text, speaker_wav=io.BytesIO(reference_audio), **kwargs)
                audio = _wav_bytes(np.asarray(wav, dtype=np.float32))
                return audio, "xtts-v2", False
            if backend in ("indextts2", "indextts2.5"):
                # IndexTTS writes wav to output_path
                ref_path = _to_wav_22050(reference_audio)
                out_path = os.path.join(tempfile.gettempdir(), f"idxtts_{os.getpid()}.wav")
                try:
                    lang = (language or "en").lower().replace("_", "-").split("-")[0]
                    kwargs = {"lang": lang} if backend == "indextts2.5" else {}
                    model.infer(
                        spk_audio_prompt=ref_path,
                        text=text,
                        output_path=out_path,
                        verbose=False,
                        **kwargs,
                    )
                    with open(out_path, "rb") as f:
                        return f.read(), backend, False
                finally:
                    for p in (ref_path, out_path):
                        try:
                            os.unlink(p)
                        except OSError:
                            pass
        except Exception as e:  # noqa: BLE001
            import traceback
            msg = f"[voice] real synthesis failed, falling back to mock: {e}\n{traceback.format_exc()}"
            print(msg, flush=True)
            try:
                with open(os.path.join(os.path.dirname(__file__), "..", "..", "voice_errors.log"), "a") as lf:
                    lf.write(msg + "\n---\n")
            except OSError:
                pass
            if not config.ENABLE_MOCK:
                raise
    return _mock_speech(text), "mock-tone", True


def _mock_speech(text: str, sr: int = 22050) -> bytes:
    seconds = min(max(len(text) / 15.0, 1.0), config.MAX_AUDIO_SECONDS)
    n = int(sr * seconds)
    t = np.linspace(0, seconds, n, endpoint=False)
    env = 0.5 + 0.5 * np.sin(2 * np.pi * 4.0 * t)
    tone = 0.25 * np.sin(2 * np.pi * 180 * t) + 0.12 * np.sin(2 * np.pi * 360 * t)
    return _wav_bytes((tone * env * 0.6).astype(np.float32), sr)
