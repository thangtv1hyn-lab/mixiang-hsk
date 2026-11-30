export interface Point {
  x: number;
  y: number;
}

export interface HanziStrokeData {
  char: string;
  strokes: string[];
  medians: [number, number][][];
  radStrokes?: number[];
}

export interface StrokeTypeInfo {
  name: string;
  hanzi: string;
  directionHint: string;
}

export interface SingleStrokeMatchResult {
  passed: boolean;
  score: number;
  isScribble: boolean;
  wrongDirection: boolean;
  tooShort: boolean;
  reason: string;
  meanDist: number;
}

export interface SingleStrokeVerdict {
  index: number; // 0-based target stroke index
  passed: boolean;
  score: number;
  strokeName: string;
  hanziType: string;
  reason: string;
  matchedOtherIndex?: number;
  missing?: boolean;
  isScribble?: boolean;
  wrongDirection?: boolean;
}

export interface FullStrokeEvaluation {
  score: number;
  correctStrokes: number;
  totalRequired: number;
  extraStrokes: number;
  scribbleDetected: boolean;
  orderViolations: number;
  verdicts: SingleStrokeVerdict[];
  userStrokeStatus: Array<'correct' | 'wrong' | 'extra'>;
  comment: string;
}

const clientHanziCache = new Map<string, HanziStrokeData | null>();

export async function fetchHanziStrokeData(char: string): Promise<HanziStrokeData | null> {
  const trimmed = Array.from(char.trim())[0] || '';
  if (!trimmed || !/^[\u3400-\u9FFF\uF900-\uFAFF]$/.test(trimmed)) {
    return null;
  }

  if (clientHanziCache.has(trimmed)) {
    return clientHanziCache.get(trimmed) || null;
  }

  // 1. Primary: fast local backend powered by hanzi-writer-data
  try {
    const res = await fetch(`/api/hanzi-data/${encodeURIComponent(trimmed)}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.strokes) && Array.isArray(data?.medians) && data.strokes.length > 0) {
        const result: HanziStrokeData = {
          char: trimmed,
          strokes: data.strokes,
          medians: data.medians,
          radStrokes: Array.isArray(data.radStrokes) ? data.radStrokes : undefined,
        };
        clientHanziCache.set(trimmed, result);
        return result;
      }
    }
  } catch {
    // Fall through to CDN fallback
  }

  // 2. Secondary fallback: jsDelivr MakeMeAHanzi CDN
  try {
    const res = await fetch(
      `https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/${encodeURIComponent(trimmed)}.json`
    );
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.strokes) && Array.isArray(data?.medians) && data.strokes.length > 0) {
        const result: HanziStrokeData = {
          char: trimmed,
          strokes: data.strokes,
          medians: data.medians,
          radStrokes: Array.isArray(data.radStrokes) ? data.radStrokes : undefined,
        };
        clientHanziCache.set(trimmed, result);
        return result;
      }
    }
  } catch {
    // ignore
  }

  clientHanziCache.set(trimmed, null);
  return null;
}

/**
 * MakeMeAHanzi coordinates live in 1024x1024 space where x in [0, 1024], y in [-124, 900] (Y points UP).
 * Standard SVG transform to canvas [pad, size - pad]:
 *   translate(pad, pad) scale(scale, scale) translate(0, 900) scale(1, -1)
 */
export function getHanziTransformParams(size: number, paddingRatio = 0.08) {
  const pad = size * paddingRatio;
  const inner = size - pad * 2;
  const scale = inner / 1024;
  return { pad, inner, scale };
}

export function mapMedianToCanvas(
  median: [number, number][],
  size: number,
  paddingRatio = 0.08
): Point[] {
  const { pad, scale } = getHanziTransformParams(size, paddingRatio);
  return median.map(([mx, my]) => ({
    x: pad + mx * scale,
    y: pad + (900 - my) * scale,
  }));
}

export function buildSvgPolylinePath(points: Point[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} l 0.1 0.1`;
  }
  return points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
}

export function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function polylineLength(pts: Point[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += dist(pts[i - 1], pts[i]);
  }
  return total;
}

export function resamplePolyline(pts: Point[], count: number): Point[] {
  if (pts.length === 0) return [];
  if (pts.length === 1 || count <= 1) {
    return Array.from({ length: count }, () => ({ ...pts[0] }));
  }

  const totalLen = polylineLength(pts);
  if (totalLen < 1e-4) {
    return Array.from({ length: count }, () => ({ ...pts[0] }));
  }

  const step = totalLen / (count - 1);
  const result: Point[] = [{ ...pts[0] }];
  let accum = 0;
  let prev = pts[0];
  let idx = 1;

  while (idx < pts.length && result.length < count) {
    const curr = pts[idx];
    const segLen = dist(prev, curr);
    if (accum + segLen >= step) {
      const ratio = segLen > 1e-6 ? (step - accum) / segLen : 0;
      const nx = prev.x + ratio * (curr.x - prev.x);
      const ny = prev.y + ratio * (curr.y - prev.y);
      const nextPt = { x: nx, y: ny };
      result.push(nextPt);
      prev = nextPt;
      accum = 0;
    } else {
      accum += segLen;
      prev = curr;
      idx++;
    }
  }

  while (result.length < count) {
    result.push({ ...pts[pts.length - 1] });
  }
  return result;
}

function normalizeVec(dx: number, dy: number): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: 0, y: 0 };
  return { x: dx / len, y: dy / len };
}

/**
 * Classifies a mapped MakeMeAHanzi median stroke into its standard Chinese/Vietnamese stroke name & direction hint.
 */
export function classifyVietnameseStrokeName(medianPts: Point[], canvasSize = 280): StrokeTypeInfo {
  if (medianPts.length < 2) {
    return { name: 'Nét Chấm', hanzi: '点', directionHint: 'Chấm gọn dứt khoát' };
  }

  const totalLen = polylineLength(medianPts);
  const start = medianPts[0];
  const end = medianPts[medianPts.length - 1];
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const directDist = Math.hypot(dx, dy);

  // Short dot
  if (totalLen < canvasSize * 0.145) {
    if (dx > 2 && dy < -2) {
      return { name: 'Nét Hất ngắn', hanzi: '提', directionHint: 'Hất nhẹ lên phía trên phải' };
    }
    return { name: 'Nét Chấm', hanzi: '点', directionHint: 'Chấm nhẹ từ trên xuống' };
  }

  // Detect clear turning/bending points along the resampled stroke
  const resampled = resamplePolyline(medianPts, 12);
  let maxTurnAngle = 0;
  let turnIndex = -1;
  let significantTurns = 0;

  for (let i = 2; i < resampled.length - 2; i++) {
    const v1 = normalizeVec(resampled[i].x - resampled[i - 2].x, resampled[i].y - resampled[i - 2].y);
    const v2 = normalizeVec(resampled[i + 2].x - resampled[i].x, resampled[i + 2].y - resampled[i].y);
    const cos = Math.max(-1, Math.min(1, v1.x * v2.x + v1.y * v2.y));
    const angleDeg = (Math.acos(cos) * 180) / Math.PI;
    if (angleDeg > maxTurnAngle) {
      maxTurnAngle = angleDeg;
      turnIndex = i;
    }
    if (angleDeg > 58) {
      significantTurns++;
    }
  }

  // Compound / bent / hooked strokes
  if (maxTurnAngle > 55 && turnIndex >= 2) {
    const firstDx = resampled[turnIndex].x - resampled[0].x;
    const firstDy = resampled[turnIndex].y - resampled[0].y;
    const secondDx = resampled[resampled.length - 1].x - resampled[turnIndex].x;
    const secondDy = resampled[resampled.length - 1].y - resampled[turnIndex].y;

    const startsHorizontal = Math.abs(firstDx) > Math.abs(firstDy) * 1.15 && firstDx > 0;
    const startsVertical = Math.abs(firstDy) > Math.abs(firstDx) * 1.15 && firstDy > 0;
    const endsHookUpLeft = secondDx < -3 && secondDy <= 4;

    if (startsHorizontal && secondDy > Math.abs(secondDx) * 0.65) {
      return {
        name: significantTurns >= 2 ? 'Nét Ngang Gập Móc' : 'Nét Ngang Gập',
        hanzi: significantTurns >= 2 ? '横折钩' : '横折',
        directionHint: 'Kéo ngang trái → phải rồi bẻ xuống dưới',
      };
    }
    if (startsHorizontal && secondDx < 0 && secondDy > 0) {
      return {
        name: 'Nét Ngang Phẩy',
        hanzi: '横撇',
        directionHint: 'Kéo ngang trái → phải rồi phẩy xuống trái',
      };
    }
    if (startsVertical && endsHookUpLeft && turnIndex >= resampled.length - 4) {
      return {
        name: 'Nét Sổ Móc',
        hanzi: '竖钩',
        directionHint: 'Kéo sổ thẳng từ trên xuống rồi móc lên trái',
      };
    }
    if (startsVertical && secondDx > Math.abs(secondDy) * 0.7) {
      return {
        name: 'Nét Sổ Gập / Cong Móc',
        hanzi: '竖折/竖弯钩',
        directionHint: 'Kéo từ trên xuống rồi chuyển ngang sang phải',
      };
    }
    if (firstDx < 0 && firstDy > 0 && secondDx > 0 && secondDy > 0) {
      return {
        name: 'Nét Phẩy Chấm',
        hanzi: '撇点',
        directionHint: 'Phẩy xuống trái rồi gập chéo xuống phải',
      };
    }
    return {
      name: 'Nét Gập / Móc',
      hanzi: '折/钩',
      directionHint: 'Viết liền mạch theo hướng mũi tên đổi chiều',
    };
  }

  // Straight or gently curved single strokes
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI; // 0 = right, 90 = down, 180 = left, -90 = up

  if (angle >= -26 && angle <= 26) {
    return { name: 'Nét Ngang', hanzi: '横', directionHint: 'Kéo từ trái sang phải' };
  }
  if (angle >= 66 && angle <= 114) {
    return { name: 'Nét Sổ', hanzi: '竖', directionHint: 'Kéo thẳng từ trên xuống dưới' };
  }
  if (angle > 114 && angle <= 172) {
    return { name: 'Nét Phẩy', hanzi: '撇', directionHint: 'Phẩy từ trên phải xuống dưới trái' };
  }
  if (angle > 26 && angle < 66) {
    return { name: 'Nét Mác', hanzi: '捺', directionHint: 'Kéo chéo từ trên trái xuống dưới phải' };
  }
  if (angle >= -75 && angle < -26) {
    return { name: 'Nét Hất', hanzi: '提', directionHint: 'Hất gọn từ dưới trái lên trên phải' };
  }
  if (directDist < totalLen * 0.65) {
    return { name: 'Nét Cong Móc', hanzi: '弯钩', directionHint: 'Kéo cong theo đường hướng dẫn' };
  }
  return { name: 'Nét Cơ Bản', hanzi: '笔画', directionHint: 'Kéo theo đúng hướng mũi tên mẫu' };
}

/**
 * Detects zig-zag / messy scribbling inside a single stroke.
 */
function countDirectionReversals(pts: Point[]): number {
  const sample = resamplePolyline(pts, 18);
  let reversals = 0;
  let lastDir: { x: number; y: number } | null = null;

  for (let i = 2; i < sample.length; i += 2) {
    const dx = sample[i].x - sample[i - 2].x;
    const dy = sample[i].y - sample[i - 2].y;
    if (Math.hypot(dx, dy) < 4) continue;
    const dir = normalizeVec(dx, dy);
    if (lastDir) {
      const dot = lastDir.x * dir.x + lastDir.y * dir.y;
      if (dot < -0.35) {
        reversals++;
      }
    }
    lastDir = dir;
  }
  return reversals;
}

/**
 * Strictly evaluates ONE drawn user stroke against ONE target reference stroke (median).
 * Enforces: no scribbling, correct brush direction, accurate start/end/curve position, and proportional length.
 */
export function evaluateSingleStroke(
  userStroke: Point[],
  targetMedian: Point[],
  canvasSize: number
): SingleStrokeMatchResult {
  if (userStroke.length === 0 || targetMedian.length === 0) {
    return {
      passed: false,
      score: 0,
      isScribble: false,
      wrongDirection: false,
      tooShort: true,
      reason: 'Nét viết trống',
      meanDist: 1,
    };
  }

  const M = 20;
  const uPts = resamplePolyline(userStroke, M);
  const rPts = resamplePolyline(targetMedian, M);

  const uLen = polylineLength(userStroke);
  const rLen = polylineLength(targetMedian);
  const isTargetDot = rLen < canvasSize * 0.115;

  // 1. Anti-scribble check: zig-zag reversals or excessive drawn path length
  const reversals = countDirectionReversals(userStroke);
  const maxAllowedLen = isTargetDot
    ? Math.max(canvasSize * 0.34, rLen * 3.0)
    : Math.max(rLen * 2.05, rLen + canvasSize * 0.36);

  if (reversals >= 3 || uLen > maxAllowedLen) {
    return {
      passed: false,
      score: 0,
      isScribble: true,
      wrongDirection: false,
      tooShort: false,
      reason: 'Phát hiện nét vẽ bừa / nguệch ngoạc — mỗi nét chỉ kéo 1 lần dứt khoát!',
      meanDist: 1,
    };
  }

  // 2. Too short check (ignore for very short dots)
  if (!isTargetDot && uLen < Math.max(14, rLen * 0.34)) {
    return {
      passed: false,
      score: 8,
      isScribble: false,
      wrongDirection: false,
      tooShort: true,
      reason: 'Nét viết quá ngắn so với nét mẫu',
      meanDist: 0.5,
    };
  }

  // 3. Order-preserving pointwise distances (forward vs reversed)
  let forwardSum = 0;
  let reverseSum = 0;
  for (let i = 0; i < M; i++) {
    forwardSum += dist(uPts[i], rPts[i]);
    reverseSum += dist(uPts[M - 1 - i], rPts[i]);
  }
  const meanDist = forwardSum / M / canvasSize;
  const reverseMeanDist = reverseSum / M / canvasSize;
  const startDist = dist(uPts[0], rPts[0]) / canvasSize;
  const endDist = dist(uPts[M - 1], rPts[M - 1]) / canvasSize;

  // 4. Direction alignment (segment-by-segment tangent cosine + overall vector cosine)
  let cosSum = 0;
  let cosCount = 0;
  for (let i = 0; i < M - 1; i++) {
    const uv = normalizeVec(uPts[i + 1].x - uPts[i].x, uPts[i + 1].y - uPts[i].y);
    const rv = normalizeVec(rPts[i + 1].x - rPts[i].x, rPts[i + 1].y - rPts[i].y);
    if ((uv.x !== 0 || uv.y !== 0) && (rv.x !== 0 || rv.y !== 0)) {
      cosSum += uv.x * rv.x + uv.y * rv.y;
      cosCount++;
    }
  }
  const avgTangentCos = cosCount > 0 ? cosSum / cosCount : 1;

  const uOverall = normalizeVec(uPts[M - 1].x - uPts[0].x, uPts[M - 1].y - uPts[0].y);
  const rOverall = normalizeVec(rPts[M - 1].x - rPts[0].x, rPts[M - 1].y - rPts[0].y);
  const overallCos = uOverall.x * rOverall.x + uOverall.y * rOverall.y;

  // Special handling for short dots (点): position & compact size matter most
  if (isTargetDot) {
    const uCenter = {
      x: uPts.reduce((s, p) => s + p.x, 0) / M,
      y: uPts.reduce((s, p) => s + p.y, 0) / M,
    };
    const rCenter = {
      x: rPts.reduce((s, p) => s + p.x, 0) / M,
      y: rPts.reduce((s, p) => s + p.y, 0) / M,
    };
    const centerDist = dist(uCenter, rCenter) / canvasSize;
    if (centerDist > 0.18) {
      return {
        passed: false,
        score: Math.max(0, Math.round((1 - centerDist / 0.35) * 40)),
        isScribble: false,
        wrongDirection: false,
        tooShort: false,
        reason: 'Nét chấm bị lệch vị trí so với chữ mẫu',
        meanDist: centerDist,
      };
    }
    const dotScore = Math.max(60, Math.min(100, Math.round(100 - centerDist * 220)));
    return {
      passed: true,
      score: dotScore,
      isScribble: false,
      wrongDirection: false,
      tooShort: false,
      reason: 'Đúng vị trí nét chấm',
      meanDist: centerDist,
    };
  }

  // Strict direction verification for non-dot strokes
  const clearlyBackwards =
    (reverseMeanDist < meanDist * 0.85 && overallCos < 0.25) ||
    avgTangentCos < 0.18 ||
    (rLen > canvasSize * 0.2 && overallCos < -0.15 && avgTangentCos < 0.45);

  if (clearlyBackwards) {
    return {
      passed: false,
      score: Math.max(0, Math.min(12, Math.round((1 - meanDist) * 15))),
      isScribble: false,
      wrongDirection: true,
      tooShort: false,
      reason: 'Sai chiều kéo bút! Bạn đang kéo ngược hướng bút thuận chuẩn',
      meanDist,
    };
  }

  // Position & shape thresholds (strict enough to reject wrong strokes, fair for finger/mouse)
  const positionFailed = meanDist > 0.175 || startDist > 0.24 || endDist > 0.26;
  if (positionFailed) {
    const partial = Math.max(0, Math.min(42, Math.round((1 - meanDist / 0.36) * 45)));
    return {
      passed: false,
      score: partial,
      isScribble: false,
      wrongDirection: false,
      tooShort: false,
      reason:
        startDist > 0.24
          ? 'Điểm đặt bút không khớp với nét này'
          : 'Đường nét lệch quá xa so với nét mẫu',
      meanDist,
    };
  }

  // Length proportion score
  const lenRatio = rLen > 1 ? uLen / rLen : 1;
  const lenPenalty = Math.min(20, Math.abs(1 - lenRatio) * 28);
  const distScore = Math.max(0, 100 - meanDist * 245);
  const endpointPenalty = Math.max(0, (startDist - 0.08) * 55) + Math.max(0, (endDist - 0.09) * 55);
  const dirBonus = Math.max(0, (avgTangentCos - 0.5) * 18);

  const finalStrokeScore = Math.max(
    0,
    Math.min(100, Math.round(distScore - lenPenalty - endpointPenalty + dirBonus))
  );

  const passed = finalStrokeScore >= 55 && avgTangentCos >= 0.3;

  return {
    passed,
    score: finalStrokeScore,
    isScribble: false,
    wrongDirection: !passed && avgTangentCos < 0.3,
    tooShort: false,
    reason: passed
      ? 'Đúng nét, đúng thứ tự & hướng bút'
      : 'Nét vẽ chưa đủ chính xác so với mẫu',
    meanDist,
  };
}

/**
 * Strictly grades a complete sequence of user strokes against official Chinese stroke order.
 * Stroke i of user MUST match Target Stroke i — writing out of order or scribbling CANNOT score high!
 */
export function evaluateStrokeSequence(
  userStrokes: Point[][],
  allTargetMedians: Point[][],
  canvasSize: number,
  guidedMistakes = 0
): FullStrokeEvaluation {
  const N = allTargetMedians.length;
  const K = userStrokes.length;

  if (N === 0) {
    return {
      score: 0,
      correctStrokes: 0,
      totalRequired: 0,
      extraStrokes: 0,
      scribbleDetected: false,
      orderViolations: 0,
      verdicts: [],
      userStrokeStatus: [],
      comment: 'Không có dữ liệu nét mẫu để chấm điểm.',
    };
  }

  const verdicts: SingleStrokeVerdict[] = [];
  const userStrokeStatus: Array<'correct' | 'wrong' | 'extra'> = Array.from(
    { length: K },
    (_, idx) => (idx < N ? 'wrong' : 'extra')
  );

  let correctStrokes = 0;
  let scoreSum = 0;
  let scribbleDetected = false;
  let orderViolations = 0;

  for (let i = 0; i < N; i++) {
    const strokeInfo = classifyVietnameseStrokeName(allTargetMedians[i], canvasSize);

    if (i >= K) {
      verdicts.push({
        index: i,
        passed: false,
        score: 0,
        strokeName: strokeInfo.name,
        hanziType: strokeInfo.hanzi,
        reason: `Thiếu nét thứ ${i + 1} (${strokeInfo.name})`,
        missing: true,
      });
      continue;
    }

    const uStroke = userStrokes[i];
    const directRes = evaluateSingleStroke(uStroke, allTargetMedians[i], canvasSize);

    if (directRes.isScribble) {
      scribbleDetected = true;
    }

    if (directRes.passed) {
      correctStrokes++;
      scoreSum += directRes.score;
      userStrokeStatus[i] = 'correct';
      verdicts.push({
        index: i,
        passed: true,
        score: directRes.score,
        strokeName: strokeInfo.name,
        hanziType: strokeInfo.hanzi,
        reason: `Chuẩn (${directRes.score}%)`,
      });
    } else {
      // Check whether the user accidentally wrote a DIFFERENT stroke j != i out of order!
      let matchedOtherIndex: number | undefined;
      let bestOtherScore = 0;

      if (!directRes.isScribble) {
        for (let j = 0; j < N; j++) {
          if (j === i) continue;
          const otherRes = evaluateSingleStroke(uStroke, allTargetMedians[j], canvasSize);
          if (otherRes.passed && otherRes.score > bestOtherScore) {
            bestOtherScore = otherRes.score;
            matchedOtherIndex = j;
          }
        }
      }

      if (matchedOtherIndex !== undefined) {
        orderViolations++;
      }

      const failScore = directRes.isScribble
        ? 0
        : matchedOtherIndex !== undefined
        ? 0 // Strict: writing another stroke out of order earns 0 points for this position!
        : Math.min(18, directRes.score);

      scoreSum += failScore;
      userStrokeStatus[i] = 'wrong';

      verdicts.push({
        index: i,
        passed: false,
        score: failScore,
        strokeName: strokeInfo.name,
        hanziType: strokeInfo.hanzi,
        reason:
          matchedOtherIndex !== undefined
            ? `Sai thứ tự! Bạn vừa viết nét số ${matchedOtherIndex + 1} thay vì nét số ${i + 1}`
            : directRes.reason,
        matchedOtherIndex,
        isScribble: directRes.isScribble,
        wrongDirection: directRes.wrongDirection,
      });
    }
  }

  // Check if any extra strokes are scribbles too
  const extraStrokes = Math.max(0, K - N);
  for (let eIdx = N; eIdx < K; eIdx++) {
    if (countDirectionReversals(userStrokes[eIdx]) >= 3) {
      scribbleDetected = true;
    }
  }

  const avgStrokeScore = scoreSum / N;
  const extraPenalty = extraStrokes * 16;
  const mistakePenalty = guidedMistakes * 6;
  let finalScore = Math.round(avgStrokeScore - extraPenalty - mistakePenalty);

  // STRICT ANTI-CHEAT ORDER CAPS:
  // Even if all strokes are vaguely placed on the glyph, wrong order / scribbling CANNOT score high!
  const orderRatio = correctStrokes / N;
  if (correctStrokes === 0) {
    finalScore = scribbleDetected ? 0 : Math.min(finalScore, 10);
  } else if (correctStrokes < N) {
    const capByOrder = Math.round(orderRatio * 76);
    finalScore = Math.min(finalScore, capByOrder);
  }

  if (scribbleDetected) {
    finalScore = Math.min(finalScore, Math.round(orderRatio * 45));
  }

  finalScore = Math.max(0, Math.min(100, finalScore));

  // Detailed Vietnamese evaluation comment
  let comment = '';
  if (scribbleDetected) {
    comment =
      'Phát hiện nét vẽ bừa / nguệch ngoạc! Hệ thống chấm nghiêm theo từng nét chuẩn — hãy bấm "Xem hướng dẫn từng nét" và viết lại dứt khoát nhé.';
  } else if (orderViolations > 0 && correctStrokes < N) {
    comment = `Sai thứ tự bút thuận ở ${orderViolations} nét (đúng thứ tự ${correctStrokes}/${N} nét). Dù hình chữ gần giống nhưng sai quy tắc bút thuận sẽ không được điểm cao!`;
  } else if (extraStrokes > 0) {
    comment = `Bạn viết thừa ${extraStrokes} nét so với quy chuẩn ${N} nét của chữ này (bị trừ ${extraPenalty}đ). Hãy viết đúng đủ ${N} nét nhé!`;
  } else if (K < N) {
    comment = `Bạn mới viết ${K}/${N} nét (thiếu ${N - K} nét). Hãy hoàn thành đủ toàn bộ các nét theo đúng thứ tự chuẩn!`;
  } else if (correctStrokes === N && finalScore >= 85) {
    comment = `Xuất sắc! Bạn đã viết chuẩn xác toàn bộ ${N}/${N} nét theo đúng thứ tự và chiều bút chữ Hán!`;
  } else if (correctStrokes === N) {
    comment = `Đúng thứ tự đủ ${N}/${N} nét!${
      guidedMistakes > 0 ? ` (Có ${guidedMistakes} lần nhầm nét trong lúc tập).` : ''
    } Chú ý viết gọn và đều tay hơn để đạt trên 90đ nhé.`;
  } else {
    comment = `Đúng thứ tự ${correctStrokes}/${N} nét. Hãy kiểm tra danh sách từng nét bên dưới để sửa các nét bị sai chiều hoặc lệch vị trí nhé!`;
  }

  return {
    score: finalScore,
    correctStrokes,
    totalRequired: N,
    extraStrokes,
    scribbleDetected,
    orderViolations,
    verdicts,
    userStrokeStatus,
    comment,
  };
}
