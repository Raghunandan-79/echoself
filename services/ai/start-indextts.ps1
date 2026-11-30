# Starts the EchoSelf AI service with IndexTTS-2.5 (requires ~/index-tts repo + .venv).
# Usage:  powershell -File services/ai/start-indextts.ps1
$env:PATH = "$env:USERPROFILE\tools\ffmpeg;$env:PATH"
$env:INDEXTTS_CFG = "$env:USERPROFILE\index-tts\checkpoints\config.yaml"
$env:INDEXTTS_MODEL_DIR = "$env:USERPROFILE\index-tts\checkpoints"
Set-Location "$PSScriptRoot"
& "$env:USERPROFILE\index-tts\.venv\Scripts\python.exe" -m uvicorn app.main:app --port 8000
