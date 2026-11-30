import React, { useState, useRef, useEffect, useCallback, useMemo, useId } from 'react';
import {
  RotateCcw,
  Trash2,
  Eye,
  EyeOff,
  Play,
  Square,
  CheckCircle2,
  Volume2,
  PenTool,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { speakChinese } from '../utils/audioSpeech';
import { recordSkillPracticeScore } from '../utils/skillMetricsStorage';
import {
  Point,
  HanziStrokeData,
  FullStrokeEvaluation,
  fetchHanziStrokeData,
  getHanziTransformParams,
  mapMedianToCanvas,
  buildSvgPolylinePath,
  polylineLength,
  classifyVietnameseStrokeName,
  evaluateSingleStroke,
  evaluateStrokeSequence,
} from '../utils/hanziStrokeEngine';

interface HanziStrokeCanvasProps {
  word: string;
  pinyin?: string;
  meaning?: string;
  sinoVietnamese?: string;
  showGuideByDefault?: boolean;
  onScoreEvaluated?: (score: number, char: string) => void;
  compact?: boolean;
}

type PracticeMode = 'guided' | 'exam';

const CANVAS_SIZE = 280;

function samplePointAlongPolyline(pts: Point[], t: number): Point {
  if (pts.length === 0) return { x: CANVAS_SIZE / 2, y: CANVAS_SIZE / 2 };
  if (pts.length === 1 || t <= 0) return pts[0];
  if (t >= 1) return pts[pts.length - 1];

  const total = polylineLength(pts);
  if (total < 1e-4) return pts[0];

  const targetDist = total * t;
  let accum = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (accum + seg >= targetDist) {
      const ratio = seg > 1e-5 ? (targetDist - accum) / seg : 0;
      return {
        x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * ratio,
        y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * ratio,
      };
    }
    accum += seg;
  }
  return pts[pts.length - 1];
}

export const HanziStrokeCanvas: React.FC<HanziStrokeCanvasProps> = ({
  word,
  pinyin,
  meaning,
  sinoVietnamese,
  showGuideByDefault = true,
  onScoreEvaluated,
  compact = false,
}) => {
  const svgUid = useId().replace(/:/g, '');

  const chars = useMemo(() => {
    const all = Array.from(word.trim()).filter((c) => c.trim().length > 0);
    const cjkOnly = all.filter((c) => /^[\u3400-\u9FFF\uF900-\uFAFF]$/.test(c));
    return cjkOnly.length > 0 ? cjkOnly : all;
  }, [word]);

  const [selectedCharIdx, setSelectedCharIdx] = useState(0);
  const activeChar = chars[selectedCharIdx] || chars[0] || '好';

  const [hanziData, setHanziData] = useState<HanziStrokeData | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(true);

  const [practiceMode, setPracticeMode] = useState<PracticeMode>('guided');
  const [showGuide, setShowGuide] = useState(showGuideByDefault);
  const [inkColor, setInkColor] = useState<'#1C1E21' | '#C85A43' | '#0F766E'>('#1C1E21');

  // User drawn strokes (in guided mode these are validated strokes; in exam mode these are raw strokes)
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [currentStroke, setCurrentStroke] = useState<Point[]>([]);
  const [rejectedStroke, setRejectedStroke] = useState<Point[] | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);

  // Guided mode feedback & mistake tracking
  const [guidedMistakes, setGuidedMistakes] = useState(0);
  const [consecutiveMisses, setConsecutiveMisses] = useState(0);
  const [flashHintStrokeIdx, setFlashHintStrokeIdx] = useState<number | null>(null);
  const [liveFeedback, setLiveFeedback] = useState<{
    type: 'ok' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Stroke-by-stroke animation & step inspection
  const [isAnimatingDemo, setIsAnimatingDemo] = useState(false);
  const [animStrokeIdx, setAnimStrokeIdx] = useState(0);
  const [animStrokeProgress, setAnimStrokeProgress] = useState(0); // 0..1
  const [inspectedStrokeIdx, setInspectedStrokeIdx] = useState<number | null>(null);

  // Full strict evaluation result
  const [evaluation, setEvaluation] = useState<FullStrokeEvaluation | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animRafRef = useRef<number | null>(null);
  const animEndTimerRef = useRef<number | null>(null);
  const rejectTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  const { pad, scale } = useMemo(() => getHanziTransformParams(CANVAS_SIZE, 0.08), []);

  // Mapped medians in canvas coordinates (280x280) + Vietnamese stroke names
  const mappedMedians = useMemo(() => {
    if (!hanziData) return [];
    return hanziData.medians.map((m) => mapMedianToCanvas(m, CANVAS_SIZE, 0.08));
  }, [hanziData]);

  const rawMedianSvgPaths = useMemo(() => {
    if (!hanziData) return [];
    return hanziData.medians.map((m) =>
      m.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ')
    );
  }, [hanziData]);

  const rawMedianLengths = useMemo(() => {
    if (!hanziData) return [];
    return hanziData.medians.map((m) => {
      let total = 0;
      for (let i = 1; i < m.length; i++) {
        total += Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]);
      }
      return Math.max(10, total);
    });
  }, [hanziData]);

  const strokeInfos = useMemo(
    () => mappedMedians.map((pts) => classifyVietnameseStrokeName(pts, CANVAS_SIZE)),
    [mappedMedians]
  );

  const totalStrokes = hanziData?.strokes.length || 0;

  const stopAnimation = useCallback(() => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    if (animEndTimerRef.current !== null) {
      window.clearTimeout(animEndTimerRef.current);
      animEndTimerRef.current = null;
    }
    setIsAnimatingDemo(false);
  }, []);

  const resetDrawingState = useCallback(() => {
    stopAnimation();
    if (rejectTimerRef.current) window.clearTimeout(rejectTimerRef.current);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    setStrokes([]);
    setCurrentStroke([]);
    setRejectedStroke(null);
    setGuidedMistakes(0);
    setConsecutiveMisses(0);
    setFlashHintStrokeIdx(null);
    setLiveFeedback(null);
    setInspectedStrokeIdx(null);
    setEvaluation(null);
  }, [stopAnimation]);

  // Reset when word changes
  useEffect(() => {
    setSelectedCharIdx(0);
    setShowGuide(showGuideByDefault);
    resetDrawingState();
  }, [word, showGuideByDefault, resetDrawingState]);

  // Load real MakeMeAHanzi stroke-order JSON when activeChar changes
  useEffect(() => {
    let cancelled = false;
    resetDrawingState();
    setIsLoadingData(true);

    fetchHanziStrokeData(activeChar).then((data) => {
      if (cancelled) return;
      setHanziData(data);
      setIsLoadingData(false);
    });

    return () => {
      cancelled = true;
    };
  }, [activeChar, resetDrawingState]);

  // Cleanup timers/RAF on unmount
  useEffect(() => {
    return () => {
      if (animRafRef.current !== null) cancelAnimationFrame(animRafRef.current);
      if (animEndTimerRef.current !== null) window.clearTimeout(animEndTimerRef.current);
      if (rejectTimerRef.current) window.clearTimeout(rejectTimerRef.current);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Draw user ink strokes on top transparent canvas
  const drawUserCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const strokeLineWidth = Math.max(9, Math.round(canvas.width * 0.044));

    const drawSinglePolyline = (pts: Point[], color: string, alpha = 1) => {
      if (pts.length === 0) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = strokeLineWidth;

      ctx.beginPath();
      if (pts.length === 1) {
        ctx.arc(pts[0].x, pts[0].y, strokeLineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const midX = (pts[i].x + pts[i + 1].x) / 2;
          const midY = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
      ctx.restore();
    };

    // Hide user strokes cleanly while demo animation or step inspector is playing
    if (isAnimatingDemo) return;

    strokes.forEach((st, idx) => {
      let color: string = inkColor;
      if (evaluation && evaluation.userStrokeStatus[idx]) {
        color = evaluation.userStrokeStatus[idx] === 'correct' ? '#059669' : '#DC2626';
      }
      drawSinglePolyline(st, color, inspectedStrokeIdx !== null ? 0.25 : 0.94);

      // Draw tiny order badge at start point when evaluated in exam mode
      if (evaluation && st.length > 0 && inspectedStrokeIdx === null) {
        const start = st[0];
        const badgeColor = evaluation.userStrokeStatus[idx] === 'correct' ? '#059669' : '#DC2626';
        ctx.save();
        ctx.beginPath();
        ctx.arc(start.x, start.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = badgeColor;
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), start.x, start.y + 0.5);
        ctx.restore();
      }
    });

    if (currentStroke.length > 0) {
      drawSinglePolyline(currentStroke, inkColor, 0.96);
    }

    if (rejectedStroke && rejectedStroke.length > 0) {
      drawSinglePolyline(rejectedStroke, '#DC2626', 0.8);
    }
  }, [strokes, currentStroke, rejectedStroke, inkColor, evaluation, isAnimatingDemo, inspectedStrokeIdx]);

  useEffect(() => {
    drawUserCanvas();
  }, [drawUserCanvas]);

  // True stroke-by-stroke Chinese order animation
  const handleToggleAnimateDemo = () => {
    if (isAnimatingDemo) {
      stopAnimation();
      return;
    }
    if (!hanziData || totalStrokes === 0) return;

    setInspectedStrokeIdx(null);
    setIsAnimatingDemo(true);
    setAnimStrokeIdx(0);
    setAnimStrokeProgress(0);

    const STROKE_DURATION_MS = 650;
    const PAUSE_BETWEEN_MS = 220;
    const STEP_TOTAL_MS = STROKE_DURATION_MS + PAUSE_BETWEEN_MS;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const idx = Math.floor(elapsed / STEP_TOTAL_MS);

      if (idx >= totalStrokes) {
        setAnimStrokeIdx(totalStrokes - 1);
        setAnimStrokeProgress(1);
        animRafRef.current = null;
        animEndTimerRef.current = window.setTimeout(() => {
          setIsAnimatingDemo(false);
          animEndTimerRef.current = null;
        }, 650);
        return;
      }

      const inStrokeElapsed = elapsed - idx * STEP_TOTAL_MS;
      const rawT = Math.min(1, inStrokeElapsed / STROKE_DURATION_MS);
      // Smooth ease-in-out brush motion
      const easedT = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;

      setAnimStrokeIdx(idx);
      setAnimStrokeProgress(easedT);
      animRafRef.current = requestAnimationFrame(tick);
    };

    animRafRef.current = requestAnimationFrame(tick);
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const triggerFinalEvaluation = useCallback(
    (finalUserStrokes: Point[][], mistakesCount: number) => {
      if (mappedMedians.length === 0) return;
      const result = evaluateStrokeSequence(finalUserStrokes, mappedMedians, CANVAS_SIZE, mistakesCount);
      setEvaluation(result);
      recordSkillPracticeScore('writing', result.score, activeChar);
      speakChinese(activeChar);
      if (onScoreEvaluated) {
        onScoreEvaluated(result.score, activeChar);
      }
    },
    [mappedMedians, activeChar, onScoreEvaluated]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isLoadingData) return;
    if (isAnimatingDemo) stopAnimation();
    if (inspectedStrokeIdx !== null) setInspectedStrokeIdx(null);

    // In guided mode, if character already finished, start fresh on next touch
    if (practiceMode === 'guided' && totalStrokes > 0 && strokes.length >= totalStrokes) {
      resetDrawingState();
    }

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    setIsDrawing(true);
    setCurrentStroke([pt]);
    if (practiceMode === 'exam') {
      setEvaluation(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    e.preventDefault();
    const pt = getCanvasPoint(e);
    setCurrentStroke((prev) => {
      if (prev.length > 0) {
        const last = prev[prev.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) < 1.8) return prev;
      }
      return [...prev, pt];
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    e.preventDefault();
    setIsDrawing(false);

    const drawn = currentStroke;
    setCurrentStroke([]);
    if (drawn.length === 0) return;

    // Mode 1: Guided strict stroke-by-stroke mode
    if (practiceMode === 'guided' && mappedMedians.length > 0) {
      const expectedIdx = strokes.length;
      if (expectedIdx >= mappedMedians.length) return;

      const expectedMedian = mappedMedians[expectedIdx];
      const expectedInfo = strokeInfos[expectedIdx];
      const match = evaluateSingleStroke(drawn, expectedMedian, CANVAS_SIZE);

      if (match.passed) {
        const nextStrokes = [...strokes, drawn];
        setStrokes(nextStrokes);
        setConsecutiveMisses(0);
        setFlashHintStrokeIdx(null);

        if (nextStrokes.length >= mappedMedians.length) {
          setLiveFeedback({
            type: 'ok',
            text: `Hoàn thành đủ ${mappedMedians.length}/${mappedMedians.length} nét chuẩn thứ tự!`,
          });
          triggerFinalEvaluation(nextStrokes, guidedMistakes);
        } else {
          const nextInfo = strokeInfos[nextStrokes.length];
          setLiveFeedback({
            type: 'ok',
            text: `✓ Chuẩn nét ${expectedIdx + 1} (${expectedInfo.name} · ${match.score}%). Tiếp theo: Nét ${
              nextStrokes.length + 1
            } — ${nextInfo.name} (${nextInfo.hanzi})`,
          });
        }
      } else {
        // Check if they accidentally drew a DIFFERENT stroke out of order!
        let matchedOtherIdx: number | null = null;
        if (!match.isScribble) {
          let bestOther = 0;
          for (let j = 0; j < mappedMedians.length; j++) {
            if (j === expectedIdx) continue;
            const otherCheck = evaluateSingleStroke(drawn, mappedMedians[j], CANVAS_SIZE);
            if (otherCheck.passed && otherCheck.score > bestOther) {
              bestOther = otherCheck.score;
              matchedOtherIdx = j;
            }
          }
        }

        const nextMistakes = guidedMistakes + 1;
        const nextConsecutive = consecutiveMisses + 1;
        setGuidedMistakes(nextMistakes);
        setConsecutiveMisses(nextConsecutive);

        // Flash rejected stroke in red briefly
        setRejectedStroke(drawn);
        if (rejectTimerRef.current) window.clearTimeout(rejectTimerRef.current);
        rejectTimerRef.current = window.setTimeout(() => setRejectedStroke(null), 500);

        // Flash exact correct stroke guide arrow after 2 misses (or immediately on order violation)
        if (nextConsecutive >= 2 || matchedOtherIdx !== null) {
          setFlashHintStrokeIdx(expectedIdx);
          if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
          flashTimerRef.current = window.setTimeout(() => setFlashHintStrokeIdx(null), 2200);
        }

        const errMsg =
          matchedOtherIdx !== null
            ? `✗ Sai thứ tự bút thuận! Bạn vừa viết nét số ${matchedOtherIdx + 1}, nhưng cần viết nét số ${
                expectedIdx + 1
              } (${expectedInfo.name} — ${expectedInfo.directionHint}).`
            : `✗ Nét ${expectedIdx + 1} chưa đạt: ${match.reason}. Gợi ý: ${expectedInfo.name} (${expectedInfo.directionHint}).`;

        setLiveFeedback({ type: 'error', text: errMsg });
      }
      return;
    }

    // Mode 2: Exam (free write, graded strictly in sequence when clicking "Chấm Điểm")
    const nextStrokes = [...strokes, drawn];
    setStrokes(nextStrokes);
    setLiveFeedback({
      type: 'info',
      text:
        totalStrokes > 0
          ? `Đã viết ${nextStrokes.length}/${totalStrokes} nét. Viết đủ ${totalStrokes} nét theo đúng thứ tự rồi bấm "Chấm Điểm Nét Chữ".`
          : `Đã viết ${nextStrokes.length} nét.`,
    });
  };

  const handleUndo = () => {
    setStrokes((prev) => prev.slice(0, -1));
    setEvaluation(null);
    setLiveFeedback(null);
  };

  const handleManualEvaluate = () => {
    if (strokes.length === 0 || mappedMedians.length === 0) return;
    triggerFinalEvaluation(strokes, practiceMode === 'guided' ? guidedMistakes : 0);
  };

  const handleSwitchMode = (nextMode: PracticeMode) => {
    if (nextMode === practiceMode) return;
    setPracticeMode(nextMode);
    resetDrawingState();
  };

  const handleInspectStroke = (idx: number) => {
    stopAnimation();
    setInspectedStrokeIdx((prev) => (prev === idx ? null : idx));
  };

  // Determine which stroke arrow/hint to render on SVG
  const activeHintStrokeIdx = useMemo(() => {
    if (isAnimatingDemo || mappedMedians.length === 0) return null;
    if (inspectedStrokeIdx !== null) return inspectedStrokeIdx;
    if (flashHintStrokeIdx !== null) return flashHintStrokeIdx;
    if (practiceMode === 'guided' && showGuide && strokes.length < mappedMedians.length) {
      return strokes.length;
    }
    return null;
  }, [
    isAnimatingDemo,
    mappedMedians.length,
    inspectedStrokeIdx,
    flashHintStrokeIdx,
    practiceMode,
    showGuide,
    strokes.length,
  ]);

  const activeBannerStrokeIdx = isAnimatingDemo
    ? animStrokeIdx
    : inspectedStrokeIdx !== null
    ? inspectedStrokeIdx
    : practiceMode === 'guided' && strokes.length < totalStrokes
    ? strokes.length
    : null;

  const animTipPoint = useMemo(() => {
    if (!isAnimatingDemo || !mappedMedians[animStrokeIdx]) return null;
    return samplePointAlongPolyline(mappedMedians[animStrokeIdx], animStrokeProgress);
  }, [isAnimatingDemo, mappedMedians, animStrokeIdx, animStrokeProgress]);

  return (
    <div className="bg-white rounded-[28px] border border-[#E8DFCE] p-5 sm:p-7 shadow-sm space-y-5">
      {/* Top Info Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EFE7D6]">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="px-3 py-1 rounded-full bg-[#C85A43] text-white text-[12px] font-extrabold">
              Luyện Viết Bút Thuận Chuẩn (米字格)
            </span>
            {pinyin && (
              <span className="font-mono text-[16px] font-bold text-[#C85A43]">{pinyin}</span>
            )}
            {sinoVietnamese && (
              <span className="text-[13px] font-bold text-slate-600">
                · Hán Việt: {sinoVietnamese}
              </span>
            )}
          </div>
          {meaning && (
            <p className="text-[16px] font-bold text-[#1C1E21]">
              Nghĩa: <span className="text-[#C85A43]">{meaning}</span>
            </p>
          )}
        </div>

        {/* Character Selector & Speak */}
        <div className="flex items-center gap-2">
          {chars.length > 1 && (
            <div className="flex items-center gap-1.5 bg-[#F7F4EC] p-1.5 rounded-2xl border border-[#E6DEC8]">
              <span className="text-[12px] font-bold text-slate-600 px-2">Chọn chữ:</span>
              {chars.map((ch, idx) => (
                <button
                  key={`${ch}-${idx}`}
                  type="button"
                  onClick={() => setSelectedCharIdx(idx)}
                  className={`w-10 h-10 rounded-xl font-serif text-[20px] font-black transition-all cursor-pointer ${
                    selectedCharIdx === idx
                      ? 'bg-[#C85A43] text-white shadow-2xs'
                      : 'bg-white text-[#1C1E21] hover:border-[#C85A43] border border-[#E6DEC8]'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => speakChinese(word)}
            className="p-2.5 rounded-xl bg-[#FDF0ED] text-[#C85A43] hover:bg-[#C85A43] hover:text-white transition-colors cursor-pointer"
            title="Nghe phát âm"
          >
            <Volume2 className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Grid: Canvas on Left, Controls, Stroke Stepper & Strict Grading on Right */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* LEFT: MiZiGe Board (SVG Stroke-Order Layer + Interactive Brush Canvas Layer) */}
        <div className="md:col-span-6 flex flex-col items-center space-y-3">
          {/* Practice Mode Toggle */}
          <div className="w-full max-w-[304px] grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#F7F4EC] border border-[#E6DEC8]">
            <button
              type="button"
              onClick={() => handleSwitchMode('guided')}
              className={`py-2 px-2.5 rounded-xl text-[12px] font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                practiceMode === 'guided'
                  ? 'bg-[#C85A43] text-white shadow-2xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Từng nét chuẩn</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('exam')}
              className={`py-2 px-2.5 rounded-xl text-[12px] font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                practiceMode === 'exam'
                  ? 'bg-[#1C1E21] text-white shadow-2xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span>Tự viết kiểm tra</span>
            </button>
          </div>

          {/* Layered SVG + Canvas MiZiGe Box */}
          <div className="relative p-2.5 rounded-3xl bg-[#F7F4EC] border-2 border-[#E6DEC8] shadow-inner">
            <div
              className={`relative rounded-2xl overflow-hidden bg-[#FFFDF9] ${
                compact ? 'w-[230px] h-[230px]' : 'w-[260px] h-[260px] sm:w-[280px] sm:h-[280px]'
              }`}
            >
              {/* LAYER 1: SVG MiZiGe Grid + Exact MakeMeAHanzi Vector Strokes & Animated Guide */}
              <svg
                viewBox={`0 0 ${CANVAS_SIZE} ${CANVAS_SIZE}`}
                className="absolute inset-0 w-full h-full pointer-events-none select-none"
                aria-hidden="true"
              >
                <defs>
                  <marker
                    id={`arrow-${svgUid}`}
                    viewBox="0 0 10 10"
                    refX="7"
                    refY="5"
                    markerWidth="5.5"
                    markerHeight="5.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#C85A43" />
                  </marker>
                  {hanziData &&
                    hanziData.strokes.map((d, idx) => (
                      <clipPath key={`clip-${idx}`} id={`stroke-clip-${svgUid}-${idx}`}>
                        <path d={d} />
                      </clipPath>
                    ))}
                </defs>

                {/* Paper & MiZiGe Grid Lines */}
                <rect x="0" y="0" width={CANVAS_SIZE} height={CANVAS_SIZE} fill="#FFFDF9" />
                <rect
                  x="4"
                  y="4"
                  width={CANVAS_SIZE - 8}
                  height={CANVAS_SIZE - 8}
                  fill="none"
                  stroke="#F2C6BC"
                  strokeWidth="1.5"
                />
                <g stroke="#F2C6BC" strokeWidth="1.25" strokeDasharray="6 6">
                  <line x1="0" y1={CANVAS_SIZE / 2} x2={CANVAS_SIZE} y2={CANVAS_SIZE / 2} />
                  <line x1={CANVAS_SIZE / 2} y1="0" x2={CANVAS_SIZE / 2} y2={CANVAS_SIZE} />
                  <line x1="0" y1="0" x2={CANVAS_SIZE} y2={CANVAS_SIZE} />
                  <line x1={CANVAS_SIZE} y1="0" x2="0" y2={CANVAS_SIZE} />
                </g>

                {/* MakeMeAHanzi Stroke Vector Group */}
                {hanziData ? (
                  <g
                    transform={`translate(${pad}, ${pad}) scale(${scale}, ${scale}) translate(0, 900) scale(1, -1)`}
                  >
                    {/* Base faint guide silhouette */}
                    {(showGuide || isAnimatingDemo || inspectedStrokeIdx !== null) &&
                      hanziData.strokes.map((d, idx) => (
                        <path
                          key={`bg-${idx}`}
                          d={d}
                          fill={
                            isAnimatingDemo || inspectedStrokeIdx !== null
                              ? 'rgba(200, 90, 67, 0.13)'
                              : 'rgba(200, 90, 67, 0.16)'
                          }
                        />
                      ))}

                    {/* Animated Stroke-by-Stroke Playback */}
                    {isAnimatingDemo &&
                      hanziData.strokes.map((d, idx) => {
                        if (idx < animStrokeIdx) {
                          return <path key={`done-${idx}`} d={d} fill="#2C2420" />;
                        }
                        if (idx === animStrokeIdx) {
                          const len = rawMedianLengths[idx] || 500;
                          const dashOffset = len * (1 - animStrokeProgress);
                          return (
                            <g key={`anim-${idx}`} clipPath={`url(#stroke-clip-${svgUid}-${idx})`}>
                              <path
                                d={rawMedianSvgPaths[idx]}
                                fill="none"
                                stroke="#C85A43"
                                strokeWidth="210"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeDasharray={len + 40}
                                strokeDashoffset={dashOffset}
                              />
                            </g>
                          );
                        }
                        return null;
                      })}

                    {/* Step-by-step Stroke Inspector */}
                    {!isAnimatingDemo &&
                      inspectedStrokeIdx !== null &&
                      hanziData.strokes.map((d, idx) => {
                        if (idx < inspectedStrokeIdx) {
                          return <path key={`insp-prev-${idx}`} d={d} fill="rgba(44,36,32,0.45)" />;
                        }
                        if (idx === inspectedStrokeIdx) {
                          return <path key={`insp-curr-${idx}`} d={d} fill="#C85A43" />;
                        }
                        return null;
                      })}

                    {/* Flash hint stroke after consecutive misses */}
                    {!isAnimatingDemo &&
                      inspectedStrokeIdx === null &&
                      flashHintStrokeIdx !== null &&
                      hanziData.strokes[flashHintStrokeIdx] && (
                        <path
                          d={hanziData.strokes[flashHintStrokeIdx]}
                          fill="rgba(220, 38, 38, 0.42)"
                        />
                      )}
                  </g>
                ) : (
                  !isLoadingData &&
                  showGuide && (
                    <text
                      x={CANVAS_SIZE / 2}
                      y={CANVAS_SIZE / 2 + 12}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={Math.round(CANVAS_SIZE * 0.7)}
                      fontWeight={700}
                      fill="rgba(200, 90, 67, 0.17)"
                      fontFamily='"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif'
                    >
                      {activeChar}
                    </text>
                  )
                )}

                {/* Directional Centerline Arrow + Green Start Dot for Guided Next Stroke or Inspected Stroke */}
                {activeHintStrokeIdx !== null && mappedMedians[activeHintStrokeIdx] && (
                  <g>
                    <path
                      d={buildSvgPolylinePath(mappedMedians[activeHintStrokeIdx])}
                      fill="none"
                      stroke="#C85A43"
                      strokeWidth="2.5"
                      strokeDasharray="5 4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      markerEnd={`url(#arrow-${svgUid})`}
                    />
                    {/* Green Start Point + Stroke Number */}
                    <circle
                      cx={mappedMedians[activeHintStrokeIdx][0].x}
                      cy={mappedMedians[activeHintStrokeIdx][0].y}
                      r="9.5"
                      fill="#10B981"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                    />
                    <text
                      x={mappedMedians[activeHintStrokeIdx][0].x}
                      y={mappedMedians[activeHintStrokeIdx][0].y + 0.5}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill="#FFFFFF"
                      fontSize="10"
                      fontWeight="800"
                    >
                      {activeHintStrokeIdx + 1}
                    </text>
                  </g>
                )}

                {/* Live Moving Brush Tip Dot & Start Number During Demo Animation */}
                {isAnimatingDemo && animTipPoint && mappedMedians[animStrokeIdx] && (
                  <g>
                    <circle
                      cx={mappedMedians[animStrokeIdx][0].x}
                      cy={mappedMedians[animStrokeIdx][0].y}
                      r="8.5"
                      fill="#10B981"
                      stroke="#FFFFFF"
                      strokeWidth="1.8"
                    />
                    <text
                      x={mappedMedians[animStrokeIdx][0].x}
                      y={mappedMedians[animStrokeIdx][0].y + 0.5}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill="#FFFFFF"
                      fontSize="9.5"
                      fontWeight="800"
                    >
                      {animStrokeIdx + 1}
                    </text>
                    <circle
                      cx={animTipPoint.x}
                      cy={animTipPoint.y}
                      r="7"
                      fill="#EF4444"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                    />
                  </g>
                )}
              </svg>

              {/* LAYER 2: Interactive Brush Canvas */}
              <canvas
                ref={canvasRef}
                width={CANVAS_SIZE}
                height={CANVAS_SIZE}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="relative z-10 w-full h-full cursor-crosshair touch-none select-none"
              />

              {/* Top-left progress pill */}
              <span className="absolute top-2.5 left-3 z-20 px-2 py-0.5 rounded-lg bg-white/85 backdrop-blur-xs text-[11px] font-bold text-[#C85A43] border border-[#F2C6BC]/70 pointer-events-none tabular-nums">
                {isLoadingData ? (
                  <span className="inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Đang tải nét...
                  </span>
                ) : totalStrokes > 0 ? (
                  `Nét: ${strokes.length} / ${totalStrokes}`
                ) : (
                  `Nét đã viết: ${strokes.length}`
                )}
              </span>
            </div>
          </div>

          {/* Active Stroke Instruction Banner */}
          {activeBannerStrokeIdx !== null && strokeInfos[activeBannerStrokeIdx] && (
            <div className="w-full max-w-[304px] px-3.5 py-2 rounded-xl bg-[#FFF8F6] border border-[#F3C5B6] text-[12px] text-[#7F2D1D] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-extrabold">
                  {isAnimatingDemo ? 'Đang chạy' : inspectedStrokeIdx !== null ? 'Đang xem' : 'Viết tiếp'}{' '}
                  Nét {activeBannerStrokeIdx + 1}/{totalStrokes}:{' '}
                  {strokeInfos[activeBannerStrokeIdx].name} ({strokeInfos[activeBannerStrokeIdx].hanzi})
                </span>
                <p className="text-[11px] text-[#9A4431] truncate">
                  {strokeInfos[activeBannerStrokeIdx].directionHint}
                </p>
              </div>
            </div>
          )}

          {/* Quick Canvas Toolbar */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleToggleAnimateDemo}
              disabled={!hanziData || totalStrokes === 0}
              className={`px-3.5 py-2 rounded-xl text-[13px] font-bold flex items-center gap-1.5 border transition-colors cursor-pointer disabled:opacity-40 ${
                isAnimatingDemo
                  ? 'bg-[#C85A43] text-white border-[#C85A43]'
                  : 'bg-[#FDF0ED] hover:bg-[#C85A43] text-[#C85A43] hover:text-white border-[#F3C5B6]'
              }`}
            >
              {isAnimatingDemo ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isAnimatingDemo ? 'Dừng xem nét' : 'Xem hướng dẫn từng nét'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowGuide((g) => !g)}
              className={`px-3 py-2 rounded-xl text-[13px] font-bold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                showGuide
                  ? 'bg-[#FAF7F0] text-[#1C1E21] border-[#D6CBB3]'
                  : 'bg-white text-slate-600 border-[#E6DEC8]'
              }`}
            >
              {showGuide ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              <span>{showGuide ? 'Ẩn mẫu' : 'Hiện mẫu'}</span>
            </button>

            <button
              type="button"
              onClick={handleUndo}
              disabled={strokes.length === 0}
              className="px-3 py-2 rounded-xl text-[13px] font-bold bg-white border border-[#E6DEC8] text-slate-700 hover:border-[#C85A43] disabled:opacity-40 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Lùi nét</span>
            </button>

            <button
              type="button"
              onClick={resetDrawingState}
              disabled={strokes.length === 0 && !evaluation && inspectedStrokeIdx === null}
              className="px-3 py-2 rounded-xl text-[13px] font-bold bg-white border border-[#E6DEC8] text-red-600 hover:bg-red-50 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>Viết lại</span>
            </button>
          </div>
        </div>

        {/* RIGHT: Step-by-Step Stroke Order Inspector, Live Feedback, Ink Color & Strict Score */}
        <div className="md:col-span-6 space-y-4">
          {/* Interactive Step-by-Step Stroke Order Strip */}
          {totalStrokes > 0 && (
            <div className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#E6DEC8] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13px] font-extrabold text-[#C85A43]">
                  <PenTool className="w-4 h-4 shrink-0" />
                  <span>
                    Thứ tự bút thuận chuẩn “{activeChar}” ({totalStrokes} nét)
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      stopAnimation();
                      setInspectedStrokeIdx((prev) =>
                        prev === null ? totalStrokes - 1 : Math.max(0, prev - 1)
                      );
                    }}
                    aria-label="Xem nét trước"
                    className="p-1 rounded-lg bg-[#F7F4EC] hover:bg-[#FDF0ED] text-slate-700 hover:text-[#C85A43] border border-[#E6DEC8] cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopAnimation();
                      setInspectedStrokeIdx((prev) =>
                        prev === null ? 0 : Math.min(totalStrokes - 1, prev + 1)
                      );
                    }}
                    aria-label="Xem nét tiếp theo"
                    className="p-1 rounded-lg bg-[#F7F4EC] hover:bg-[#FDF0ED] text-slate-700 hover:text-[#C85A43] border border-[#E6DEC8] cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2 max-h-60 overflow-y-auto pr-1">
                {strokeInfos.map((info, idx) => {
                  const isDoneGuided = practiceMode === 'guided' && idx < strokes.length;
                  const isCurrentInspect =
                    inspectedStrokeIdx === idx || (isAnimatingDemo && animStrokeIdx === idx);
                  const verdict = evaluation?.verdicts[idx];
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleInspectStroke(idx)}
                      className={`w-full text-left px-3 py-2 rounded-xl border transition-all cursor-pointer flex items-start gap-2.5 ${
                        isCurrentInspect
                          ? 'bg-[#FDF0ED] border-[#C85A43] shadow-2xs'
                          : verdict
                          ? verdict.passed
                            ? 'bg-emerald-50/80 border-emerald-300'
                            : 'bg-red-50/80 border-red-300'
                          : isDoneGuided
                          ? 'bg-emerald-50/60 border-emerald-200'
                          : 'bg-white border-[#E6DEC8] hover:border-[#C85A43] hover:bg-[#FFFBF8]'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-full text-[11.5px] font-mono font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums ${
                          isCurrentInspect
                            ? 'bg-[#C85A43] text-white'
                            : verdict
                            ? verdict.passed
                              ? 'bg-emerald-600 text-white'
                              : 'bg-red-600 text-white'
                            : isDoneGuided
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#FAF7F0] text-[#C85A43] border border-[#E6DEC8]'
                        }`}
                      >
                        {idx + 1}
                      </span>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-extrabold text-[#1C1E21] truncate">
                            Nét {idx + 1}: {info.name}{' '}
                            <span className="font-serif text-[#C85A43]">({info.hanzi})</span>
                          </span>
                          <span
                            className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md shrink-0 tabular-nums ${
                              isCurrentInspect
                                ? 'bg-[#C85A43] text-white'
                                : verdict
                                ? verdict.passed
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-red-100 text-red-700'
                                : isDoneGuided
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-[#F7F4EC] text-slate-600'
                            }`}
                          >
                            {isCurrentInspect
                              ? 'Đang xem'
                              : verdict
                              ? verdict.passed
                                ? `✓ ${verdict.score}%`
                                : '✗ Chưa đạt'
                              : isDoneGuided
                              ? '✓ Đã viết'
                              : 'Xem nét'}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-slate-600 leading-snug">
                          Ghi chú: {info.directionHint}.
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="text-[11.5px] text-slate-500">
                Bấm từng nét trong danh sách để xem điểm đặt bút (chấm xanh) và mũi tên hướng kéo chuẩn trên ô Mễ Tự.
              </p>
            </div>
          )}

          {/* Live Feedback Banner */}
          {liveFeedback && (
            <div
              className={`px-3.5 py-2.5 rounded-2xl border text-[12.5px] font-bold flex items-start gap-2 ${
                liveFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : liveFeedback.type === 'error'
                  ? 'bg-red-50 border-red-300 text-red-800'
                  : 'bg-[#FAF7F0] border-[#E6DEC8] text-slate-700'
              }`}
            >
              {liveFeedback.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              )}
              <span className="leading-snug">{liveFeedback.text}</span>
            </div>
          )}

          {/* Ink Color Picker */}
          <div className="p-3.5 rounded-2xl bg-[#FAF7F0] border border-[#E6DEC8] flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] font-extrabold text-[#1C1E21]">Màu mực:</span>
            <div className="flex items-center gap-1.5">
              {[
                { color: '#1C1E21' as const, label: 'Mặc Tàu' },
                { color: '#C85A43' as const, label: 'Chu Sa' },
                { color: '#0F766E' as const, label: 'Xanh Ngọc' },
              ].map((ink) => (
                <button
                  key={ink.color}
                  type="button"
                  onClick={() => setInkColor(ink.color)}
                  className={`px-2.5 py-1 rounded-xl text-[11.5px] font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                    inkColor === ink.color
                      ? 'bg-white border-[#1C1E21] shadow-2xs font-extrabold'
                      : 'bg-transparent border-transparent text-slate-600'
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: ink.color }}
                  />
                  <span>{ink.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Evaluate Action Button */}
          <button
            type="button"
            disabled={strokes.length === 0 || totalStrokes === 0}
            onClick={handleManualEvaluate}
            className="w-full py-3 px-5 rounded-2xl bg-[#C85A43] hover:bg-red-700 disabled:opacity-45 text-white font-bold text-[15px] shadow-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>
              Chấm Điểm Bút Thuận “{activeChar}” ({strokes.length}/{totalStrokes} nét)
            </span>
          </button>

          {/* Strict Stroke-by-Stroke Evaluation Result Box */}
          {evaluation && (
            <div
              className={`p-4 rounded-2xl border-2 space-y-3 ${
                evaluation.score >= 80
                  ? 'bg-[#ECFDF5] border-emerald-400 text-emerald-950'
                  : evaluation.score >= 55
                  ? 'bg-[#FFFBEB] border-amber-300 text-amber-950'
                  : 'bg-[#FEF2F2] border-red-300 text-red-950'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-[14.5px] font-extrabold flex flex-wrap items-center gap-2">
                    <span>
                      Đúng thứ tự: {evaluation.correctStrokes}/{evaluation.totalRequired} nét
                    </span>
                    {evaluation.scribbleDetected && (
                      <span className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[10.5px] font-extrabold">
                        Phát hiện vẽ bừa
                      </span>
                    )}
                    {evaluation.orderViolations > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10.5px] font-extrabold">
                        Sai thứ tự {evaluation.orderViolations} nét
                      </span>
                    )}
                  </div>
                  <p className="text-[12.5px] leading-snug">{evaluation.comment}</p>
                </div>
                <div className="px-3.5 py-2 rounded-xl bg-white font-mono text-[20px] font-black text-[#C85A43] border border-black/10 shrink-0 tabular-nums">
                  {evaluation.score}đ
                </div>
              </div>

              {/* Per-Stroke Detailed Verdict List */}
              {evaluation.verdicts.length > 0 && (
                <div className="pt-2 border-t border-black/10 space-y-1 max-h-36 overflow-y-auto pr-1">
                  {evaluation.verdicts.map((v) => (
                    <div
                      key={v.index}
                      className="flex items-center justify-between gap-2 text-[11.5px] bg-white/75 rounded-lg px-2.5 py-1"
                    >
                      <span className="font-bold truncate">
                        <span className={v.passed ? 'text-emerald-700' : 'text-red-600'}>
                          {v.passed ? '✓' : '✗'} Nét {v.index + 1} ({v.hanziType}):
                        </span>{' '}
                        <span className="font-medium text-slate-700">{v.reason}</span>
                      </span>
                      <span
                        className={`font-mono font-extrabold shrink-0 tabular-nums ${
                          v.passed ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {v.score}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
