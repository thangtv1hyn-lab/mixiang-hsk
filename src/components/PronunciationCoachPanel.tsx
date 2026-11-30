import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Mic,
  Square,
  Volume2,
  RotateCw,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Play,
  AudioLines,
} from 'lucide-react';
import { speakChinese } from '../utils/audioSpeech';
import { safeParseJson } from '../utils/safeFetchJson';
import { recordSkillPracticeScore } from '../utils/skillMetricsStorage';

export interface ToneBreakdownItem {
  syllable: string;
  expectedTone: string;
  status: 'correct' | 'warning' | 'incorrect' | string;
  note: string;
}

export interface PronunciationEvaluationResult {
  score: number;
  toneScore: number;
  clarityScore: number;
  accuracy: string;
  heardText: string;
  toneBreakdown: ToneBreakdownItem[];
  feedback: string;
  tips: string;
}

interface PronunciationCoachPanelProps {
  targetWord: string;
  pinyin?: string;
  meaning?: string;
  compact?: boolean;
  onEvaluated?: (score: number) => void;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu âm thanh vừa ghi.'));
    reader.readAsDataURL(blob);
  });
}

export const PronunciationCoachPanel: React.FC<PronunciationCoachPanelProps> = ({
  targetWord,
  pinyin = '',
  meaning = '',
  compact = false,
  onEvaluated,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [result, setResult] = useState<PronunciationEvaluationResult | null>(null);

  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<any>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const autoStopTimerRef = useRef<number | null>(null);

  const finalTranscriptRef = useRef('');
  const interimTranscriptRef = useRef('');
  const confidenceRef = useRef<number | undefined>(undefined);
  const peakLevelRef = useRef(0);
  const isStoppingRef = useRef(false);

  const drawIdleWaveform = useCallback(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle baseline bars
    const barCount = 44;
    const gap = 3;
    const barWidth = Math.max(2, (w - gap * (barCount - 1)) / barCount);
    ctx.fillStyle = '#E6DEC8';
    for (let i = 0; i < barCount; i++) {
      const x = i * (barWidth + gap);
      const idleH = 4 + Math.sin(i * 0.45) * 2.5;
      const y = (h - idleH) / 2;
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, idleH, 3);
      ctx.fill();
    }
  }, []);

  const cleanupMediaResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (autoStopTimerRef.current !== null) {
      window.clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  // Reset state cleanly whenever targetWord changes
  useEffect(() => {
    cleanupMediaResources();
    setIsRecording(false);
    setIsEvaluating(false);
    setElapsedSec(0);
    setLiveTranscript('');
    setInterimTranscript('');
    setMicLevel(0);
    setErrorMsg('');
    setResult(null);
    if (recordedAudioUrl) {
      URL.revokeObjectURL(recordedAudioUrl);
      setRecordedAudioUrl(null);
    }
    drawIdleWaveform();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetWord]);

  useEffect(() => {
    drawIdleWaveform();
    return () => {
      cleanupMediaResources();
    };
  }, [cleanupMediaResources, drawIdleWaveform]);

  const startWaveformLoop = useCallback(() => {
    const canvas = waveformCanvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas || !analyser) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const timeData = new Uint8Array(analyser.fftSize);

    const renderFrame = () => {
      if (!analyserRef.current) return;
      analyser.getByteFrequencyData(freqData);
      analyser.getByteTimeDomainData(timeData);

      // Compute instantaneous RMS volume (0..100)
      let sumSq = 0;
      for (let i = 0; i < timeData.length; i++) {
        const norm = (timeData[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / timeData.length);
      const level = Math.min(100, Math.round(rms * 260));
      if (level > peakLevelRef.current) peakLevelRef.current = level;
      setMicLevel(level);

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Center guide line
      ctx.strokeStyle = 'rgba(200, 90, 67, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      // Symmetric voice frequency bars
      const barCount = 44;
      const gap = 3;
      const barWidth = Math.max(2, (w - gap * (barCount - 1)) / barCount);
      const halfCount = Math.floor(barCount / 2);

      for (let i = 0; i < barCount; i++) {
        const distFromCenter = Math.abs(i - halfCount);
        const binIndex = Math.min(freqData.length - 1, Math.floor((distFromCenter / halfCount) * 32) + 1);
        const rawAmp = freqData[binIndex] / 255;
        const shaped = Math.pow(rawAmp, 0.85);
        const barH = Math.max(5, Math.round(shaped * (h - 10)));
        const x = i * (barWidth + gap);
        const y = (h - barH) / 2;

        const grad = ctx.createLinearGradient(0, y, 0, y + barH);
        if (shaped > 0.55) {
          grad.addColorStop(0, '#DC2626');
          grad.addColorStop(1, '#F59E0B');
        } else {
          grad.addColorStop(0, '#C85A43');
          grad.addColorStop(1, '#E8927C');
        }
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 3);
        ctx.fill();
      }

      rafRef.current = requestAnimationFrame(renderFrame);
    };

    rafRef.current = requestAnimationFrame(renderFrame);
  }, []);

  const submitForGeminiEvaluation = useCallback(
    async (transcriptText: string, audioBlob: Blob | null, confidence?: number) => {
      setIsEvaluating(true);
      setErrorMsg('');

      try {
        let audioBase64 = '';
        let audioMimeType = 'audio/webm';

        if (audioBlob && audioBlob.size > 0 && audioBlob.size < 2.5 * 1024 * 1024) {
          audioBase64 = await blobToBase64(audioBlob);
          audioMimeType = audioBlob.type || 'audio/webm';
        }

        if (!transcriptText.trim() && (!audioBase64 || peakLevelRef.current < 4)) {
          setErrorMsg(
            'Không nghe rõ giọng đọc từ micro. Hãy đặt miệng gần micro hơn và đọc rõ to từ vựng nhé!'
          );
          setIsEvaluating(false);
          return;
        }

        const res = await fetch('/api/gemini/evaluate-pronunciation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetWord,
            pinyin,
            meaning,
            recognizedText: transcriptText.trim(),
            audioBase64,
            audioMimeType,
            confidence,
          }),
        });

        const data = await safeParseJson<PronunciationEvaluationResult & { error?: string }>(
          res,
          'Không thể chấm điểm phát âm lúc này.'
        );

        if (!res.ok) {
          throw new Error(data.error || 'AI chấm phát âm gặp sự cố. Vui lòng thử lại.');
        }

        setResult(data);
        recordSkillPracticeScore('speaking', data.score, targetWord);
        if (onEvaluated) {
          onEvaluated(data.score);
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Lỗi kết nối AI chấm phát âm. Vui lòng thử lại.');
      } finally {
        setIsEvaluating(false);
      }
    },
    [targetWord, pinyin, meaning, onEvaluated]
  );

  const stopRecordingAndEvaluate = useCallback(() => {
    if (isStoppingRef.current) return;
    isStoppingRef.current = true;
    setIsRecording(false);
    setMicLevel(0);

    const recorder = mediaRecorderRef.current;
    const combinedTranscript = `${finalTranscriptRef.current} ${interimTranscriptRef.current}`.trim();
    if (combinedTranscript) {
      setLiveTranscript(combinedTranscript);
      setInterimTranscript('');
    }

    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob =
          audioChunksRef.current.length > 0
            ? new Blob(audioChunksRef.current, { type: mimeType })
            : null;
        if (blob) {
          const url = URL.createObjectURL(blob);
          setRecordedAudioUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return url;
          });
        }
        cleanupMediaResources();
        drawIdleWaveform();
        submitForGeminiEvaluation(
          `${finalTranscriptRef.current} ${interimTranscriptRef.current}`.trim(),
          blob,
          confidenceRef.current
        );
      };
      try {
        recorder.stop();
      } catch {
        cleanupMediaResources();
        drawIdleWaveform();
        submitForGeminiEvaluation(combinedTranscript, null, confidenceRef.current);
      }
    } else {
      cleanupMediaResources();
      drawIdleWaveform();
      submitForGeminiEvaluation(combinedTranscript, null, confidenceRef.current);
    }
  }, [cleanupMediaResources, drawIdleWaveform, submitForGeminiEvaluation]);

  const startRecording = async () => {
    if (isRecording || isEvaluating) return;

    setErrorMsg('');
    setResult(null);
    setLiveTranscript('');
    setInterimTranscript('');
    setElapsedSec(0);
    setMicLevel(0);
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    confidenceRef.current = undefined;
    peakLevelRef.current = 0;
    audioChunksRef.current = [];
    isStoppingRef.current = false;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg(
        'Trình duyệt của bạn chưa hỗ trợ Microphone API. Vui lòng dùng Chrome, Edge hoặc Safari phiên bản mới.'
      );
      return;
    }

    try {
      // 1. Open real browser Microphone API stream
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      // 2. Setup Web Audio API AnalyserNode for 60fps real-time visual waveform
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(analyser);
      audioCtxRef.current = audioCtx;
      analyserRef.current = analyser;

      // 3. Setup MediaRecorder to capture clean voice audio for Gemini tone evaluation & playback
      if (typeof MediaRecorder !== 'undefined') {
        const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
        const supportedMime = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
        const recorder = supportedMime
          ? new MediaRecorder(stream, { mimeType: supportedMime })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };
        recorder.start(200);
        mediaRecorderRef.current = recorder;
      }

      // 4. Setup real-time browser Speech-to-Text (Web Speech API, zh-CN, interimResults=true)
      const SpeechRecognitionCtor =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRecognitionCtor) {
        try {
          const recognition = new SpeechRecognitionCtor();
          recognition.lang = 'zh-CN';
          recognition.interimResults = true;
          recognition.continuous = true;
          recognition.maxAlternatives = 3;

          recognition.onresult = (event: any) => {
            let finalText = '';
            let interimText = '';
            for (let i = 0; i < event.results.length; i++) {
              const resItem = event.results[i];
              const txt = resItem[0]?.transcript || '';
              if (resItem.isFinal) {
                finalText += txt;
                if (typeof resItem[0]?.confidence === 'number') {
                  confidenceRef.current = resItem[0].confidence;
                }
              } else {
                interimText += txt;
              }
            }
            if (finalText.trim()) {
              finalTranscriptRef.current = finalText.trim();
              setLiveTranscript(finalText.trim());
            }
            interimTranscriptRef.current = interimText.trim();
            setInterimTranscript(interimText.trim());
          };

          recognition.onerror = (ev: any) => {
            // Do not abort audio capture on minor STT 'no-speech' — Gemini can still evaluate the audio clip!
            if (ev?.error === 'not-allowed') {
              setErrorMsg('Vui lòng cấp quyền truy cập Micro trên trình duyệt để luyện phát âm.');
            }
          };

          recognition.start();
          recognitionRef.current = recognition;
        } catch {
          // Audio recording still works via Gemini multimodal audio even if STT is unavailable
        }
      }

      setIsRecording(true);
      startWaveformLoop();

      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.round(((Date.now() - startedAt) / 1000) * 10) / 10);
      }, 100);

      // Auto-stop safely after 6.5s so short vocabulary reads evaluate promptly
      autoStopTimerRef.current = window.setTimeout(() => {
        stopRecordingAndEvaluate();
      }, 6500);
    } catch (err: any) {
      cleanupMediaResources();
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        setErrorMsg(
          'Bạn đã từ chối quyền dùng Micro. Hãy bấm biểu tượng ổ khóa trên thanh địa chỉ trình duyệt và cho phép Micro.'
        );
      } else if (err?.name === 'NotFoundError') {
        setErrorMsg('Không tìm thấy thiết bị Micro trên máy tính/điện thoại của bạn.');
      } else {
        setErrorMsg('Không thể khởi động Micro. Vui lòng kiểm tra thiết bị ghi âm và thử lại.');
      }
    }
  };

  const handlePlayMyRecording = () => {
    if (!recordedAudioUrl) return;
    const audio = new Audio(recordedAudioUrl);
    audio.play().catch(() => {});
  };

  const displayedTranscript = (liveTranscript || interimTranscript).trim();

  return (
    <div
      className={`rounded-3xl bg-[#FAF7F0] border border-[#E6DEC8] ${
        compact ? 'p-4 space-y-3.5' : 'p-5 sm:p-6 space-y-4'
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-[#FDF0ED] border border-[#F3C5B6] text-[#C85A43] flex items-center justify-center shrink-0">
            <AudioLines className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-[14px] font-extrabold text-[#1C1E21] leading-tight">
              Luyện Đọc &amp; Chấm Thanh Điệu AI (Micro Trực Tiếp)
            </h4>
            <p className="text-[11.5px] text-slate-600">
              Đọc rõ từ <strong className="font-serif text-[#1C1E21]">{targetWord}</strong>
              {pinyin ? ` (${pinyin})` : ''} — AI phân tích sóng âm &amp; độ chuẩn 4 thanh điệu
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => speakChinese(targetWord, 0.8)}
          className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#FDF0ED] text-[#C85A43] border border-[#E6DEC8] text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <Volume2 className="w-3.5 h-3.5" />
          <span>Nghe mẫu</span>
        </button>
      </div>

      {/* Live Visual Waveform + Mic Button */}
      <div className="bg-white rounded-2xl border border-[#E6DEC8] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row items-center gap-4">
          <button
            type="button"
            disabled={isEvaluating}
            onClick={isRecording ? stopRecordingAndEvaluate : startRecording}
            aria-label={isRecording ? 'Dừng thu âm và chấm điểm' : 'Bắt đầu thu âm luyện đọc'}
            className={`w-16 h-16 rounded-full flex items-center justify-center shadow-md transition-all cursor-pointer shrink-0 disabled:opacity-50 ${
              isRecording
                ? 'bg-red-600 hover:bg-red-700 text-white ring-6 ring-red-200 animate-pulse'
                : isEvaluating
                ? 'bg-amber-600 text-white'
                : 'bg-[#1C1E21] hover:bg-[#C85A43] text-white hover:scale-105'
            }`}
          >
            {isRecording ? (
              <Square className="w-6 h-6 fill-current" />
            ) : isEvaluating ? (
              <RotateCw className="w-7 h-7 animate-spin" />
            ) : (
              <Mic className="w-7 h-7" />
            )}
          </button>

          {/* Real-time Audio Waveform Canvas */}
          <div className="flex-1 w-full min-w-0 space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] font-bold">
              <span className={isRecording ? 'text-red-600' : 'text-slate-600'}>
                {isRecording
                  ? '● Đang thu âm... Bấm nút đỏ khi đọc xong'
                  : isEvaluating
                  ? 'Gemini AI đang phân tích thanh điệu & phát âm...'
                  : 'Bấm Micro để bắt đầu đọc từ vựng'}
              </span>
              <span className="font-mono text-slate-500 tabular-nums">
                {isRecording ? `${elapsedSec.toFixed(1)}s / 6.5s` : micLevel > 0 ? `${micLevel}%` : 'Sẵn sàng'}
              </span>
            </div>

            <div className="w-full h-[64px] rounded-xl bg-[#FFFDF9] border border-[#EFE7D6] px-2.5 flex items-center overflow-hidden">
              <canvas
                ref={waveformCanvasRef}
                width={380}
                height={56}
                className="w-full h-[56px] block"
              />
            </div>

            {/* Real-time Speech-to-Text Live Transcript Box */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[12px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-500 font-semibold shrink-0">Nhận diện trực tiếp:</span>
                {displayedTranscript ? (
                  <span className="font-serif font-extrabold text-[15px] text-[#1C1E21] bg-[#FDF0ED] px-2.5 py-0.5 rounded-lg border border-[#F3C5B6] truncate">
                    {liveTranscript}
                    {interimTranscript && (
                      <span className="text-slate-400 font-normal"> {interimTranscript}</span>
                    )}
                  </span>
                ) : (
                  <span className="text-slate-400 italic">
                    {isRecording ? 'Đang lắng nghe tiếng Trung...' : 'Chưa có giọng đọc'}
                  </span>
                )}
              </div>

              {recordedAudioUrl && !isRecording && (
                <button
                  type="button"
                  onClick={handlePlayMyRecording}
                  className="px-2.5 py-1 rounded-lg bg-[#FAF7F0] hover:bg-[#FDF0ED] text-[#1C1E21] hover:text-[#C85A43] border border-[#E6DEC8] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Nghe lại giọng bạn</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Transparent Error Banner */}
      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-[12.5px] font-semibold flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Gemini Immediate Tone & Pronunciation Feedback Card */}
      {result && (
        <div className="p-4 sm:p-5 rounded-2xl bg-[#18181B] text-white border-2 border-[#C85A43] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div
                className={`w-15 h-15 rounded-2xl flex flex-col items-center justify-center font-black shrink-0 ${
                  result.score >= 80
                    ? 'bg-emerald-600 text-white'
                    : result.score >= 60
                    ? 'bg-amber-500 text-[#18181B]'
                    : 'bg-[#C85A43] text-white'
                }`}
              >
                <span className="font-mono text-[22px] leading-none tabular-nums">
                  {result.score}
                </span>
                <span className="text-[10px] font-bold mt-0.5">Điểm</span>
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-[12px] text-amber-300 font-bold">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Đánh giá phát âm &amp; thanh điệu AI</span>
                </div>
                <div className="text-[17px] font-extrabold text-white">
                  {result.accuracy}{' '}
                  {result.heardText && (
                    <span className="text-[13px] font-normal text-stone-300">
                      · Nghe được: <strong className="font-serif text-white">“{result.heardText}”</strong>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Tone & Clarity Sub-scores */}
            <div className="flex items-center gap-3">
              <div className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/10 text-center">
                <span className="text-[10.5px] text-stone-300 block">Thanh điệu</span>
                <span className="font-mono text-[14px] font-extrabold text-amber-300 tabular-nums">
                  {result.toneScore}%
                </span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/10 text-center">
                <span className="text-[10.5px] text-stone-300 block">Âm tiết rõ</span>
                <span className="font-mono text-[14px] font-extrabold text-emerald-300 tabular-nums">
                  {result.clarityScore}%
                </span>
              </div>
            </div>
          </div>

          {/* Per-Syllable Tone Breakdown */}
          {result.toneBreakdown && result.toneBreakdown.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {result.toneBreakdown.map((tb, idx) => {
                const isOk = tb.status === 'correct';
                const isWarn = tb.status === 'warning';
                return (
                  <div
                    key={`${tb.syllable}-${idx}`}
                    className={`px-3 py-2 rounded-xl border text-[12px] flex items-start gap-2 ${
                      isOk
                        ? 'bg-emerald-950/60 border-emerald-500/40'
                        : isWarn
                        ? 'bg-amber-950/60 border-amber-500/40'
                        : 'bg-red-950/60 border-red-500/40'
                    }`}
                  >
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        isOk ? 'text-emerald-400' : isWarn ? 'text-amber-400' : 'text-red-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-white">
                        <span className="font-mono text-amber-300">{tb.syllable}</span>{' '}
                        <span className="text-[11px] text-stone-300">({tb.expectedTone})</span>
                      </div>
                      <p className="text-[11.5px] text-stone-200 leading-snug">{tb.note}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Feedback & Actionable Tip */}
          <div className="space-y-1.5 text-[13.5px] leading-relaxed">
            <p className="text-stone-100">{result.feedback}</p>
            <p className="text-[12.5px] text-amber-200 bg-white/5 border border-white/10 rounded-xl px-3 py-2">
              <strong className="text-amber-300">Mẹo chỉnh phát âm:</strong> {result.tips}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
