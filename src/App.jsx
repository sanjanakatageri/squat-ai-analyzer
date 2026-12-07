import React, { useState, useRef, useEffect } from 'react';
import {
  Upload,
  Play,
  Pause,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileText,
  Sliders,
  Info,
  RotateCcw,
} from 'lucide-react';
import defaultSkill from './skills/squat_standards.json';
import { analyzeSquatVideo } from './engine/squatAgent';

export default function App() {
  const [videoUrl, setVideoUrl] = useState(null);
  const [fileName, setFileName] = useState('');
  const [status, setStatus] = useState('idle');
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [selectedRep, setSelectedRep] = useState(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [showSkillEditor, setShowSkillEditor] = useState(false);
  const [skillJsonText, setSkillJsonText] = useState(JSON.stringify(defaultSkill, null, 2));
  const [activeSkill, setActiveSkill] = useState(defaultSkill);
  const [skillSaveMsg, setSkillSaveMsg] = useState('');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setStatus('error');
      setErrorMsg('Unsupported file format. Please upload an MP4, MOV, or WebM side-view video.');
      return;
    }
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setFileName(file.name);
    setAnalysis(null);
    setStatus('idle');
    setErrorMsg('');
  };

  const runAnalysis = async (skillOverride = activeSkill) => {
    if (!videoRef.current) return;
    setStatus('processing');
    setProgress(5);
    setErrorMsg('');
    try {
      const result = await analyzeSquatVideo(videoRef.current, setProgress, skillOverride);
      setAnalysis(result);
      setSelectedRep(1);
      setStatus('ready');
      if (result.reps[0]) {
        videoRef.current.currentTime = result.reps[0].bottomTime;
      }
    } catch (err) {
      setStatus('error');
      setErrorMsg(err.message || 'Failed to process squat video.');
    }
  };

  const handleSaveSkill = () => {
    try {
      const parsed = JSON.parse(skillJsonText);
      setActiveSkill(parsed);
      setSkillSaveMsg('Skill updated! Re-evaluating video...');
      setTimeout(() => setSkillSaveMsg(''), 3000);
      if (videoRef.current && videoUrl) {
        runAnalysis(parsed);
      }
    } catch (e) {
      setSkillSaveMsg('Invalid JSON syntax: ' + e.message);
    }
  };

  useEffect(() => {
    let animId;
    const renderOverlay = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && analysis) {
        const ctx = canvas.getContext('2d');
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth || 640;
          canvas.height = video.videoHeight || 360;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const t = video.currentTime;
        setCurrentTime(t);

        const closest = analysis.frames.reduce((prev, curr) =>
          Math.abs(curr.time - t) < Math.abs(prev.time - t) ? curr : prev
        );

        if (closest && closest.detected) {
          const w = canvas.width;
          const h = canvas.height;
          const lm = closest.landmarks;

          // 1. Vertical Midfoot Reference Line
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
          ctx.setLineDash([6, 6]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(lm.midfoot.x * w, 0);
          ctx.lineTo(lm.midfoot.x * w, h);
          ctx.stroke();
          ctx.restore();

          // 2. Horizontal Knee-Top Parallel Reference Line
          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo((lm.knee.x - 0.12) * w, lm.knee.y * h);
          ctx.lineTo((lm.knee.x + 0.12) * w, lm.knee.y * h);
          ctx.stroke();
          ctx.restore();

          // 3. Observed Skeletal Segments
          const drawSegment = (p1, p2, color = '#22d3ee') => {
            if (!p1 || !p2 || p1.visibility < 0.5 || p2.visibility < 0.5) return;
            ctx.strokeStyle = color;
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(p1.x * w, p1.y * h);
            ctx.lineTo(p2.x * w, p2.y * h);
            ctx.stroke();
          };

          drawSegment(lm.ear, lm.shoulder, '#a78bfa');
          drawSegment(lm.shoulder, lm.hip, '#22d3ee');
          drawSegment(lm.hip, lm.knee, '#34d399');
          drawSegment(lm.knee, lm.ankle, '#22d3ee');
          drawSegment(lm.heel, lm.toe, '#22d3ee');

          // 4. Bar Path Trace for Active Rep
          const currentRepObj =
            analysis.reps.find((r) => t >= r.startTime && t <= r.endTime) ||
            analysis.reps[selectedRep - 1];

          if (currentRepObj) {
            ctx.save();
            ctx.strokeStyle = '#f43f5e';
            ctx.lineWidth = 3;
            ctx.beginPath();
            currentRepObj.frames.forEach((f, idx) => {
              if (!f.detected) return;
              const bx = f.landmarks.bar.x * w;
              const by = f.landmarks.bar.y * h;
              if (idx === 0) ctx.moveTo(bx, by);
              else ctx.lineTo(bx, by);
            });
            ctx.stroke();
            ctx.restore();
          }

          // 5. Landmarks
          const drawPoint = (pt, label, isEst = false, color = '#22d3ee') => {
            if (!pt || pt.visibility < 0.5) return;
            ctx.beginPath();
            ctx.arc(pt.x * w, pt.y * h, isEst ? 7 : 5, 0, 2 * Math.PI);
            if (isEst) {
              ctx.strokeStyle = '#f59e0b';
              ctx.lineWidth = 3;
              ctx.stroke();
            } else {
              ctx.fillStyle = color;
              ctx.fill();
            }
            ctx.font = 'bold 12px sans-serif';
            ctx.fillStyle = '#ffffff';
            ctx.fillText(label, pt.x * w + 8, pt.y * h - 6);
          };

          drawPoint(lm.shoulder, 'Shoulder');
          drawPoint(lm.hip, 'Hip Crease');
          drawPoint(lm.knee, 'Knee');
          drawPoint(lm.ankle, 'Ankle');
          drawPoint(lm.bar, 'Est. Bar', true);
          drawPoint(lm.midfoot, 'Midfoot', true);

          // HUD Telemetry Box
          ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
          ctx.fillRect(12, 12, 245, 74);
          ctx.fillStyle = '#38bdf8';
          ctx.font = 'bold 13px monospace';
          ctx.fillText(`Back Angle: ${closest.metrics.backAngle}° (Target ~45°)`, 22, 34);
          ctx.fillStyle = closest.metrics.depthDiff > 0 ? '#34d399' : '#fbbf24';
          ctx.fillText(
            `Depth: ${closest.metrics.depthDiff > 0 ? 'BELOW PARALLEL' : 'ABOVE PARALLEL'}`,
            22,
            54
          );
          ctx.fillStyle = '#94a3b8';
          ctx.font = '11px monospace';
          ctx.fillText(`Tracking Conf: ${(closest.metrics.minConfidence * 100).toFixed(0)}%`, 22, 74);
        }
      }
      animId = requestAnimationFrame(renderOverlay);
    };

    animId = requestAnimationFrame(renderOverlay);
    return () => cancelAnimationFrame(animId);
  }, [analysis, selectedRep]);

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play();
      setIsPlaying(true);
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
    }
  };

  const jumpToTime = (sec) => {
    if (!videoRef.current) return;
    videoRef.current.pause();
    setIsPlaying(false);
    videoRef.current.currentTime = sec;
  };

  const currentRepData = analysis?.reps?.find((r) => r.repNumber === selectedRep);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 px-6 py-4 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">
              Barbell Squat Biomechanics Analyzer
            </h1>
            <p className="text-xs text-slate-400">
              Grounded in Reference Document (Pages 1–35) • Side-View Pose & Bar Path Engine
            </p>
          </div>
          <button
            onClick={() => setShowSkillEditor(!showSkillEditor)}
            className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
          >
            <Sliders className="h-4 w-4 text-cyan-400" />
            {showSkillEditor ? 'Hide Agent Skill Rules' : 'Inspect / Edit Agent Skill'}
          </button>
        </div>
      </header>

      {showSkillEditor && (
        <section className="border-b border-slate-800 bg-slate-900 px-6 py-5">
          <div className="mx-auto max-w-7xl">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-cyan-300">
                  Embedded Agent Skill (src/skills/squat_standards.json)
                </h2>
                <p className="text-xs text-slate-400">
                  Edit rules or thresholds below and click Apply to re-assess the video live without
                  modifying application code.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {skillSaveMsg && <span className="text-xs text-emerald-400">{skillSaveMsg}</span>}
                <button
                  onClick={() => {
                    setSkillJsonText(JSON.stringify(defaultSkill, null, 2));
                    setActiveSkill(defaultSkill);
                  }}
                  className="flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset
                </button>
                <button
                  onClick={handleSaveSkill}
                  className="rounded bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500"
                >
                  Apply Skill Changes
                </button>
              </div>
            </div>
            <textarea
              value={skillJsonText}
              onChange={(e) => setSkillJsonText(e.target.value)}
              rows={10}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </section>
      )}

      <main className="mx-auto max-w-7xl px-6 py-8">
        <div className="mb-8 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <h2 className="text-base font-semibold text-white">1. Upload Side-View Squat Video</h2>
              <p className="mt-1 text-xs text-slate-400">
                Supported formats: MP4, MOV, WebM • <strong className="text-slate-300">Max Duration:</strong>{' '}
                60 seconds • <strong className="text-slate-300">Recording Requirement:</strong> 90° side profile showing full
                body from head to feet.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700">
                <Upload className="h-4 w-4 text-cyan-400" />
                <span>{fileName ? fileName : 'Choose Video File'}</span>
                <input type="file" accept="video/*" onChange={handleFileUpload} className="hidden" />
              </label>
              {videoUrl && (
                <button
                  onClick={() => runAnalysis()}
                  disabled={status === 'processing'}
                  className="rounded-lg bg-cyan-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                >
                  {status === 'processing' ? `Analyzing (${progress}%)...` : 'Analyze Squat'}
                </button>
              )}
            </div>
          </div>

          {status === 'processing' && (
            <div className="mt-4">
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-cyan-500 transition-all duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-cyan-300">
                Extracting pose landmarks, tracking bar path, and evaluating repetitions against
                reference pages 1–35...
              </p>
            </div>
          )}

          {status === 'error' && (
            <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-rose-800/70 bg-rose-950/50 p-3.5 text-sm text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <p className="font-semibold">Video Assessment Halted</p>
                <p className="text-xs text-rose-300">{errorMsg}</p>
              </div>
            </div>
          )}
        </div>

        {videoUrl && (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                <div className="relative flex aspect-video items-center justify-center bg-black">
                  <video
                    ref={videoRef}
                    src={videoUrl}
                    onEnded={() => setIsPlaying(false)}
                    playsInline
                    muted
                    className="max-h-[460px] w-full object-contain"
                  />
                  <canvas
                    ref={canvasRef}
                    className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                  />
                </div>

                <div className="flex items-center justify-between border-t border-slate-800 bg-slate-900 px-4 py-3">
                  <button
                    onClick={togglePlay}
                    className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
                  >
                    {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>
                  <span className="font-mono text-xs text-slate-400">
                    Time: {currentTime.toFixed(2)}s
                  </span>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-300">
                <p className="mb-2 font-semibold text-white">Overlay Evidence Legend</p>
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-full bg-cyan-400" />
                    <span>Observed Landmarks (Hip, Knee, Ankle)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-full border-2 border-amber-400" />
                    <span>Estimated Points (Low-Bar Anchor, Midfoot)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-0.5 w-4 bg-rose-500" />
                    <span>Tracked Barbell Path Trajectory</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-amber-400" />
                    <span>Vertical Midfoot Balance Reference</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              {!analysis ? (
                <div className="flex h-full min-h-[300px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/30 p-8 text-center">
                  <FileText className="mb-3 h-10 w-10 text-slate-600" />
                  <h3 className="text-sm font-semibold text-slate-300">Ready to Analyze</h3>
                  <p className="mt-1 max-w-sm text-xs text-slate-500">
                    Click <strong className="text-slate-300">Analyze Squat</strong> above to segment repetitions and evaluate
                    technique against the 35-page reference document.
                  </p>
                </div>
              ) : (
                <>
                  <div className="mb-4 rounded-xl border border-slate-800 bg-slate-900 p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        Detected Repetitions ({analysis.reps.length})
                      </span>
                      <span className="text-xs text-slate-500">
                        Click a rep to jump to bottom position
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {analysis.reps.map((rep) => {
                        const fails = rep.findings.filter(
                          (f) => f.status === 'does_not_meet_standard'
                        ).length;
                        return (
                          <button
                            key={rep.repNumber}
                            onClick={() => {
                              setSelectedRep(rep.repNumber);
                              jumpToTime(rep.bottomTime);
                            }}
                            className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition ${
                              selectedRep === rep.repNumber
                                ? 'border-cyan-500 bg-cyan-950/60 text-white'
                                : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            <span>Rep {rep.repNumber}</span>
                            <span className="text-[11px] text-slate-400">
                              (@ {rep.bottomTime}s)
                            </span>
                            {fails === 0 ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <span className="rounded bg-rose-950 px-1.5 py-0.5 text-[10px] text-rose-300">
                                {fails} issue{fails > 1 ? 's' : ''}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {currentRepData && (
                    <div className="space-y-3">
                      {currentRepData.findings.map((item) => (
                        <div
                          key={item.criterionId}
                          className="rounded-xl border border-slate-800 bg-slate-900/90 p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {item.status === 'meets_standard' && (
                                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                              )}
                              {item.status === 'does_not_meet_standard' && (
                                <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                              )}
                              {item.status === 'cannot_assess' && (
                                <Info className="h-4 w-4 shrink-0 text-amber-400" />
                              )}
                              <div>
                                <h4 className="text-sm font-semibold text-white">
                                  {item.criterionName}
                                </h4>
                                <p className="text-[11px] text-cyan-400">
                                  Source: {item.citation}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => jumpToTime(item.timestamp)}
                                className="rounded bg-slate-800 px-2 py-1 font-mono text-[11px] text-slate-300 hover:bg-slate-700"
                              >
                                {item.timestamp}s
                              </button>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                  item.status === 'meets_standard'
                                    ? 'bg-emerald-950 text-emerald-300'
                                    : item.status === 'does_not_meet_standard'
                                    ? 'bg-rose-950 text-rose-300'
                                    : 'bg-amber-950 text-amber-300'
                                }`}
                              >
                                {item.status === 'meets_standard'
                                  ? 'Meets Standard'
                                  : item.status === 'does_not_meet_standard'
                                  ? 'Does Not Meet Standard'
                                  : 'Cannot Assess'}
                              </span>
                            </div>
                          </div>

                          <div className="mt-2.5 rounded bg-slate-950/70 px-3 py-1.5 font-mono text-xs text-slate-300">
                            {item.measurement}
                          </div>

                          <p className="mt-2 text-xs text-slate-300">{item.explanation}</p>
                          <p className="mt-1.5 text-xs font-medium text-slate-200">
                            {item.feedback}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
