"""Standalone Chatterbox inference worker.

Runs in services/ai/.venv (py3.12 + torch CPU, where chatterbox-tts is
installed). Kept as a subprocess so it can't perturb the IndexTTS env.

Usage: python chatterbox_worker.py <ref_wav> <text> <out_wav>
"""
import sys


def main() -> int:
    ref_wav, text, out_wav = sys.argv[1], sys.argv[2], sys.argv[3]

    import numpy as np
    import soundfile as sf
    import torch
    torch.set_num_threads(4)
    from chatterbox.tts import ChatterboxTTS

    model = ChatterboxTTS.from_pretrained(device="cpu")
    wav = model.generate(
        text,
        audio_prompt_path=ref_wav,
        exaggeration=0.3,
        cfg_weight=0.5,
    )
    arr = wav.squeeze().cpu().numpy() if hasattr(wav, "cpu") else np.asarray(wav)
    sf.write(out_wav, arr, 24000)
    return 0


if __name__ == "__main__":
    sys.exit(main())
