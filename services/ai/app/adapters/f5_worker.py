"""Standalone F5-TTS inference worker.

Runs in the dedicated ~/f5tts/.venv (kept separate because f5-tts pulls
transformers 5.x which is incompatible with IndexTTS's transformers 4.x).

Usage: python f5_worker.py <ref_wav> <text> <out_wav>
"""
import sys


def main() -> int:
    ref_wav, text, out_wav = sys.argv[1], sys.argv[2], sys.argv[3]

    # torchcodec can't find FFmpeg shared DLLs on this Windows ffmpeg build;
    # route torchaudio.load through soundfile instead.
    import torch
    import torchaudio
    import soundfile as sf

    def _sf_load(path, *args, **kwargs):
        data, sr = sf.read(str(path), dtype="float32", always_2d=True)
        return torch.from_numpy(data.T), sr

    torchaudio.load = _sf_load

    from faster_whisper import WhisperModel
    from f5_tts.api import F5TTS

    whisper = WhisperModel("small", device="cpu", compute_type="int8")
    segments, _ = whisper.transcribe(ref_wav, beam_size=1)
    ref_text = " ".join(s.text.strip() for s in segments).strip()
    if not ref_text:
        print("f5_worker: reference transcription empty", file=sys.stderr)
        return 3
    del whisper  # free RAM before loading F5

    f5 = F5TTS()
    wav, sr, _ = f5.infer(
        ref_file=ref_wav,
        ref_text=ref_text,
        gen_text=text,
        nfe_step=32,
        speed=1.0,
    )
    import numpy as np
    import soundfile as sf
    sf.write(out_wav, wav, sr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
