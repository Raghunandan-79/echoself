"use client";
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, Download, Play, AlertTriangle, Sparkles } from "lucide-react";
import { PageHeader, Card, CardHeader, CardBody, Button, Input, Label, Select, Textarea, Badge, EmptyState, Alert, Progress } from "@/components/ui";
import { listVoices, listFaces, createVideoJob, getJob, getAssetAccessUrl, cancelJob, sendChatMessage, chatCapabilities } from "@/services/api";
import { SUPPORTED_LANGUAGES, ASPECT_RATIOS, VIDEO_RESOLUTIONS, VIDEO_LIMITS } from "@echoself/shared/constants";
import { cn } from "@/lib/utils";

export default function VideoStudioPage() {
  const qc = useQueryClient();
  const voices = useQuery({ queryKey: ["voices"], queryFn: listVoices });
  const faces = useQuery({ queryKey: ["faces"], queryFn: listFaces });

  const [voiceId, setVoiceId] = useState("");
  const [faceId, setFaceId] = useState("");
  const [script, setScript] = useState("");
  const [language, setLanguage] = useState("en");
  const [aspect, setAspect] = useState("16:9");
  const [resolution, setResolution] = useState("720p");
  const [subtitles, setSubtitles] = useState(false);
  const [voiceModel, setVoiceModel] = useState("auto");
  const [jobId, setJobId] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [disclosure, setDisclosure] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  const chatCaps = useQuery({ queryKey: ["chat-caps"], queryFn: chatCapabilities, staleTime: 60_000 });

  const job = useQuery({
    queryKey: ["job", jobId],
    queryFn: () => getJob(jobId!),
    enabled: !!jobId,
    refetchInterval: (q) => {
      const s = q.state.data?.state;
      return s && ["PENDING", "QUEUED", "PROCESSING"].includes(s) ? 2000 : false;
    },
  });
  const outputAssetId = job.data?.outputAssetId;
  const jobState = job.data?.state;

  useEffect(() => {
    if (jobState === "COMPLETED" && outputAssetId && !videoUrl) {
      void getAssetAccessUrl(outputAssetId).then(({ url }) => {
        setVideoUrl(url.startsWith("http") ? url : `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000"}${url}`);
      });
    }
  }, [jobState, outputAssetId, videoUrl]);

  const genMutation = useMutation({
    mutationFn: () =>
      createVideoJob({
        voiceProfileId: voiceId, faceProfileId: faceId, script, language,
        aspectRatio: aspect, resolution, subtitles,
        voiceModel: voiceModel === "auto" ? undefined : voiceModel,
      }),
    onSuccess: (d) => { setJobId(d.id); setVideoUrl(null); },
  });

  const cancelMutation = useMutation({
    mutationFn: () => cancelJob(jobId!),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["job", jobId] }),
  });

  async function draftScript() {
    if (!prompt.trim()) return;
    setDrafting(true);
    setDraftError(null);
    try {
      const res = await sendChatMessage(
        `Write a spoken-word video script (max ${VIDEO_LIMITS.maxChars} characters, conversational tone, no stage directions, no markdown) about this idea: ${prompt.trim()}. Output only the script text.`,
      );
      const text = res.message.content.replace(/^["']|["']$/g, "").trim();
      setScript(text.slice(0, VIDEO_LIMITS.maxChars + 100));
    } catch (e) {
      setDraftError((e as Error).message);
    } finally {
      setDrafting(false);
    }
  }

  const canGenerate = !!voiceId && !!faceId && script.trim().length > 0 && script.length <= VIDEO_LIMITS.maxChars && disclosure;
  const jobActive = jobState && ["PENDING", "QUEUED", "PROCESSING"].includes(jobState);
  const mockOutput = job.data?.input && typeof job.data.input === "object" && (job.data.input as { faceMock?: boolean }).faceMock;

  return (
    <div>
      <PageHeader
        title="Video Studio"
        description="Describe your video, let EchoBot draft the script, and generate a talking-head video in your cloned voice."
        actions={<Badge tone="yellow">Visuals: placeholder renderer</Badge>}
      />
      <Alert tone="amber">
        Speech is synthesized with your <strong>cloned voice</strong> (IndexTTS-2.5). The <strong>visual track</strong> currently uses a
        placeholder renderer — real lip-synced face animation requires a heavier model not feasible on this hardware.
      </Alert>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Form */}
        <Card className="lg:col-span-3">
          <CardHeader><h2 className="text-sm font-semibold">New video</h2></CardHeader>
          <CardBody className="space-y-5">
            <div>
              <Label htmlFor="vp">Video prompt</Label>
              <div className="flex gap-2">
                <Input
                  id="vp"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="e.g. Introduce my channel and explain what EchoSelf does…"
                  onKeyDown={(e) => { if (e.key === "Enter") void draftScript(); }}
                />
                <Button
                  variant="secondary"
                  onClick={() => void draftScript()}
                  loading={drafting}
                  disabled={!prompt.trim() || !chatCaps.data?.available}
                  title={chatCaps.data?.available ? "Draft a script with EchoBot" : "EchoBot (Ollama) is not available"}
                >
                  <Sparkles className="h-4 w-4" /> Draft script
                </Button>
              </div>
              {chatCaps.data && !chatCaps.data.available && (
                <p className="mt-1 text-xs text-text-muted">EchoBot unavailable ({chatCaps.data.reason ?? "Ollama not running"}) — you can still write the script manually.</p>
              )}
              {draftError && <Alert>{draftError}</Alert>}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="vv">Voice profile</Label>
                <Select id="vv" value={voiceId} onChange={(e) => setVoiceId(e.target.value)}>
                  <option value="">Select voice…</option>
                  {(voices.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </Select>
              </div>
              <div>
                <Label htmlFor="vf">Face profile</Label>
                <Select id="vf" value={faceId} onChange={(e) => setFaceId(e.target.value)}>
                  <option value="">Select face…</option>
                  {(faces.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </Select>
              </div>
            </div>
            {(voices.data ?? []).length === 0 && <Alert tone="amber">Create a voice profile in <a href="/voice-studio" className="underline">Voice Studio</a> first.</Alert>}
            {(faces.data ?? []).length === 0 && <Alert tone="amber">Create a face profile in <a href="/face-studio" className="underline">Face Studio</a> first.</Alert>}

            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="script">Script</Label>
                <span className={cn("text-xs tabular-nums", script.length > VIDEO_LIMITS.maxChars ? "text-red-400" : "text-text-muted")}>
                  {script.length}/{VIDEO_LIMITS.maxChars}
                </span>
              </div>
              <Textarea id="script" value={script} onChange={(e) => setScript(e.target.value)} placeholder="Write the script your twin will say — or draft it from a prompt above…" />
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              <div>
                <Label>Voice engine</Label>
                <Select value={voiceModel} onChange={(e) => setVoiceModel(e.target.value)}>
                  <option value="auto">Auto</option>
                  <option value="indextts2.5">IndexTTS-2.5</option>
                  <option value="f5-tts">F5-TTS</option>
                  <option value="chatterbox">Chatterbox</option>
                  <option value="xtts-v2">XTTS-v2</option>
                </Select>
              </div>
              <div>
                <Label>Language</Label>
                <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {SUPPORTED_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                </Select>
              </div>
              <div>
                <Label>Aspect</Label>
                <Select value={aspect} onChange={(e) => setAspect(e.target.value)}>
                  {ASPECT_RATIOS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                </Select>
              </div>
              <div>
                <Label>Resolution</Label>
                <Select value={resolution} onChange={(e) => setResolution(e.target.value)}>
                  {VIDEO_RESOLUTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </Select>
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-sm text-text-muted">
                  <input type="checkbox" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} className="accent-accent" />
                  Subtitles
                </label>
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded-lg border border-border bg-bg-secondary p-3 text-sm">
              <input type="checkbox" checked={disclosure} onChange={(e) => setDisclosure(e.target.checked)} className="mt-0.5 accent-accent" />
              <span className="text-text-muted">
                I confirm I have the right to use this voice and face, and I understand the output is <strong className="text-text">synthetic media</strong> of my digital twin.
              </span>
            </label>

            <div className="flex items-center gap-3">
              <Button onClick={() => genMutation.mutate()} loading={genMutation.isPending} disabled={!canGenerate || !!jobActive}>
                <Clapperboard className="h-4 w-4" /> Generate video
              </Button>
              {jobActive && jobId && (
                <Button variant="secondary" onClick={() => cancelMutation.mutate()}>Cancel job</Button>
              )}
            </div>
            {genMutation.isError && <Alert>{(genMutation.error as Error).message}</Alert>}
          </CardBody>
        </Card>

        {/* Preview / progress */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader><h2 className="text-sm font-semibold">Generation</h2></CardHeader>
            <CardBody>
              {!jobId ? (
                <EmptyState icon={<Clapperboard className="h-8 w-8" />} title="No job yet" description="Configure your video and press Generate." />
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-mono text-xs text-text-muted">{jobId.slice(0, 8)}…</span>
                    <Badge tone={jobState === "COMPLETED" ? "green" : jobState === "FAILED" ? "red" : jobState === "CANCELLED" ? "neutral" : "accent"}>
                      {jobState?.toLowerCase()}
                    </Badge>
                  </div>
                  <Progress value={job.data?.progress ?? 0} />
                  <p className="text-xs text-text-muted">{jobState === "PROCESSING" ? "Running local inference — this can take several minutes on CPU." : jobState === "QUEUED" ? "Waiting for a worker…" : ""}</p>
                  {job.data?.error && <Alert>{job.data.error}</Alert>}
                  {mockOutput && <p className="flex items-center gap-1.5 text-xs text-amber-400"><AlertTriangle className="h-3.5 w-3.5" /> Mock renderer output — not real talking-face inference.</p>}
                  {videoUrl && (
                    <div className="space-y-2">
                      <video src={videoUrl} controls className="w-full rounded-lg border border-border bg-black" />
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-amber-400">Synthetic media — generated digital twin</span>
                        <a href={videoUrl} download="echoself-video.mp4">
                          <Button variant="secondary"><Download className="h-4 w-4" /> Download MP4</Button>
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader><h2 className="text-sm font-semibold">Pipeline</h2></CardHeader>
            <CardBody className="space-y-2 text-sm text-text-muted">
              {["Verify voice & face ownership", "Check consents", "Queue job (BullMQ)", "Synthesize speech (local TTS)", "Generate talking-face frames", "Render MP4 (FFmpeg)", "Store in private R2"].map((s, i) => (
                <div key={s} className="flex items-center gap-3">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-card text-[10px] text-text-muted">{i + 1}</span>
                  {s}
                </div>
              ))}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
