"use client";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Play, Pause, Upload, PersonStanding } from "lucide-react";
import { PageHeader, Card, CardBody, CardHeader, Button, Select, Badge, Skeleton, EmptyState, Alert } from "@/components/ui";
import { AvatarStage } from "@/components/avatar-stage";
import { listAssets, getAssetAccessUrl } from "@/services/api";
import { cn } from "@/lib/utils";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export default function AvatarPage() {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioName, setAudioName] = useState<string>("");
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);

  const assets = useQuery({
    queryKey: ["assets", "generated_audio"],
    queryFn: () => listAssets(1, 50),
  });
  const audioAssets = (assets.data ?? []).filter(
    (a) => a.kind === "generated_audio" && a.status !== "DELETED",
  );

  async function pickAsset(id: string) {
    setError(null);
    setLoading(true);
    try {
      const { url } = await getAssetAccessUrl(id);
      const full = url.startsWith("http") ? url : `${API}${url}`;
      setAudioUrl(full);
      setAudioName(`Generated audio · ${id.slice(0, 8)}`);
      setPlaying(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function pickFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = URL.createObjectURL(file);
    setAudioUrl(objectUrlRef.current);
    setAudioName(file.name);
    setPlaying(false);
  }

  return (
    <div>
      <PageHeader
        title="Avatar Studio"
        description="A 3D avatar that lip-syncs to your cloned voice audio. Pick a generated speech clip or upload any audio file."
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardBody className="p-0">
            <div className="relative h-[480px] overflow-hidden rounded-xl bg-gradient-to-b from-[#0d1420] to-[#131a2a]">
              <AvatarStage src={audioUrl} playing={playing} onEnded={() => setPlaying(false)} />
              {!audioUrl && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-text-muted">
                  <PersonStanding className="h-10 w-10 opacity-40" />
                  <p className="text-sm">Select or upload audio to start</p>
                </div>
              )}
            </div>
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Audio source</h2>
              {audioName && <Badge tone="accent">{audioName}</Badge>}
            </CardHeader>
            <CardBody className="space-y-4">
              {error && <Alert>{error}</Alert>}

              <div>
                <label className="mb-1.5 block text-xs font-medium text-text-muted">Generated speech</label>
                <Select
                  value=""
                  onChange={(e) => e.target.value && void pickAsset(e.target.value)}
                  disabled={loading || assets.isLoading}
                >
                  <option value="">
                    {assets.isLoading ? "Loading…" : audioAssets.length ? "Choose a clip…" : "No generated audio yet"}
                  </option>
                  {audioAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id.slice(0, 8)}… · {new Date(a.createdAt).toLocaleString()}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-border" />
                <span className="text-xs text-text-muted">or</span>
                <div className="h-px flex-1 bg-border" />
              </div>

              <div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }}
                />
                <Button variant="secondary" className="w-full" onClick={() => fileRef.current?.click()}>
                  <Upload className="h-4 w-4" /> Upload audio file
                </Button>
                <p className="mt-1 text-xs text-text-muted">WAV, MP3, M4A, OGG, WebM</p>
              </div>

              <Button
                className="w-full"
                disabled={!audioUrl}
                onClick={() => setPlaying((p) => !p)}
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {playing ? "Pause" : "Play"}
              </Button>
            </CardBody>
          </Card>

          <Card>
            <CardHeader><h2 className="text-sm font-semibold">How it works</h2></CardHeader>
            <CardBody className="space-y-2 text-xs text-text-muted">
              <p>• The avatar's mouth is driven in real time by your audio's frequency bands (visemes: aa / ih / ou / ee / oh).</p>
              <p>• Generate speech in Voice Studio first — completed clips appear in the picker above.</p>
              <p>• This is client-side lip sync; heavier neural face animation is not available on this hardware.</p>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
