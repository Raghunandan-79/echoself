# EchoSelf

Privacy-first AI digital twin platform: clone your voice, animate your face, generate talking-head videos — all on open-source, local models. Zero paid API dependencies.

## Stack
- **Web**: Next.js 16, React 19, Tailwind v4, TanStack Query, Zustand, RHF+Zod (`apps/web`)
- **API**: Express 5, TypeScript, Prisma, Postgres, BullMQ/Redis, R2/local storage (`apps/api`)
- **AI**: FastAPI + PyTorch adapters (XTTS-v2 candidate, SadTalker/Wav2Lip, Ollama LLM) (`services/ai`)
- **Shared**: `@echoself/shared` (Zod schemas, types, constants)

## Running the stack

All services run locally on Windows. Start them in this order:

**1. Infrastructure** — start Docker Desktop, then:
```powershell
docker compose -f infrastructure/docker-compose.yml up -d   # postgres :5433, redis :6379
```

**2. First-time API setup** (skip if `apps/api/.env` exists):
```powershell
cd apps\api
copy .env.example .env
# set DATABASE_URL=postgresql://echoself:echoself@localhost:5433/echoself
# set REDIS_URL=redis://localhost:6379 and a JWT_SECRET
bun run db:migrate
bun run db:seed
```

**3. Core apps** — two terminals from the repo root:
```powershell
bun run dev        # web :3000, api :4000, docs :3001
bun run worker     # BullMQ worker (voice + video queues)
```

**4. AI service** (voice cloning + lip-sync video) — third terminal:
```powershell
cd services\ai
powershell -ExecutionPolicy Bypass -File start-indextts.ps1   # IndexTTS-2.5 + Wav2Lip on :8000
```
Requires `~/index-tts` (Python 3.11 venv, IndexTTS-2.5 checkpoints) and `~/Wav2Lip`
(checkpoints + `.venv`) installed — see `docs/ai-models.md`.

**5. Ollama** (EchoBot chat, `qwen2.5:7b`) — fourth terminal:
```powershell
C:\Users\Raghu\tools\ollama\ollama.exe serve
```

Then open http://localhost:3000.

See `docs/setup.md` for full instructions and `docs/` for architecture, API spec, privacy model, cost analysis and AI model notes.
