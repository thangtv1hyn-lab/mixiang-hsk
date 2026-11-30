import express from 'express';
import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ThinkingLevel, Type } from '@google/genai';
import { generateWithFreeGemini } from './geminiClient.js';
import authRoutes from './routes/authRoutes.js';
import courseRoutes from './routes/courseRoutes.js';
import vocabRoutes from './routes/vocabRoutes.js';
import examRoutes from './routes/examRoutes.js';
import forumRoutes from './routes/forumRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import reminderRoutes from './routes/reminderRoutes.js';

dotenv.config();

const app = express();

// Trust reverse proxy headers (Vercel Edge / Render / Cloud Run)
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

// API Health
app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    runtime: process.env.VERCEL ? 'vercel-serverless' : 'node',
    hasApiKey: !!process.env.GEMINI_API_KEY,
    time: new Date().toISOString(),
  });
});

// Standard Chinese Stroke-Order Data (MakeMeAHanzi / hanzi-writer-data)
const requireFromServer = createRequire(import.meta.url);
let hanziDataDir: string | null = null;
try {
  hanziDataDir = path.dirname(requireFromServer.resolve('hanzi-writer-data/package.json'));
} catch {
  hanziDataDir = null;
}
const hanziDataCache = new Map<string, { strokes: string[]; medians: number[][][]; radStrokes?: number[] }>();

app.get('/api/hanzi-data/:char', async (req, res) => {
  try {
    const rawParam = String(req.params.char || '').trim();
    const chars = Array.from(rawParam);
    if (chars.length !== 1 || !/^[\u3400-\u9FFF\uF900-\uFAFF]$/.test(chars[0])) {
      return res.status(400).json({ error: 'Ký tự Hán không hợp lệ.' });
    }
    const ch = chars[0];
    const cached = hanziDataCache.get(ch);
    if (cached) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.json({ char: ch, ...cached });
    }
    if (!hanziDataDir) {
      return res.status(404).json({ error: 'Kho dữ liệu bút thuận chưa khả dụng.' });
    }
    const filePath = path.join(hanziDataDir, `${ch}.json`);
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.strokes) || !Array.isArray(parsed?.medians)) {
      return res.status(404).json({ error: 'Không có dữ liệu nét viết cho chữ này.' });
    }
    const payload = {
      strokes: parsed.strokes as string[],
      medians: parsed.medians as number[][][],
      radStrokes: Array.isArray(parsed.radStrokes) ? (parsed.radStrokes as number[]) : undefined,
    };
    if (hanziDataCache.size >= 600) {
      const oldestKey = hanziDataCache.keys().next().value;
      if (oldestKey) hanziDataCache.delete(oldestKey);
    }
    hanziDataCache.set(ch, payload);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.json({ char: ch, ...payload });
  } catch {
    return res.status(404).json({ error: 'Chưa có dữ liệu bút thuận cho ký tự này.' });
  }
});

// Mount full-stack HSK learning platform backend routes
app.use('/api/auth', authRoutes);
app.use('/api/courses', courseRoutes);
app.use('/api/vocab', vocabRoutes);
app.use('/api/exams', examRoutes);
app.use('/api/forum', forumRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/reminders', reminderRoutes);

// Helper to sanitize AI-generated SVG illustrations so they are strictly safe
function sanitizeSvgMarkup(rawSvg: string): string {
  const match = rawSvg.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return '';
  let svg = match[0];

  // Strip dangerous tags and event attributes
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|xlink:href)\s*=\s*("javascript:[^"]*"|'javascript:[^']*')/gi, '');

  // Ensure standard xmlns, viewBox, width, and height for reliable Canvas rasterization
  if (!/xmlns=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg viewBox="0 0 400 300"');
  }
  if (!/\bwidth=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg width="400"');
  }
  if (!/\bheight=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg height="300"');
  }
  return svg.trim();
}

// AI Tutor Chat Endpoint (Free Gemini API)
app.post('/api/gemini/tutor-chat', async (req, res) => {
  try {
    const { message, history = [], hskLevel = 'HSK 1-3' } = req.body || {};

    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Vui lòng nhập nội dung câu hỏi.' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'Hệ thống chưa được cấu hình GEMINI_API_KEY để kết nối Lão Sư AI.',
      });
    }

    const systemInstruction = `Bạn là "Lão Sư AI" - Giảng viên tiếng Trung chuyên luyện thi HSK từ HSK 1 đến HSK 5 và Giáo trình Boya cực kỳ thân thiện, sư phạm và dễ hiểu.
Đối tượng học viên là người Việt Nam đang học tiếng Trung trình độ ${hskLevel}.
Quy tắc trả lời:
1. Giải thích rõ ràng bằng tiếng Việt, kèm chữ Hán (chữ giản thể), phiên âm Pinyin có dấu thanh điệu, và dịch nghĩa.
2. Nếu học viên hỏi về ngữ pháp: Nêu công thức cấu trúc, so sánh cách dùng, lưu ý lỗi sai người Việt hay gặp, đưa ra 2-3 câu ví dụ thực tế.
3. Nếu học viên nhờ sửa câu/đoạn văn: Phân tích câu gốc, chỉ rõ chỗ sai (ngữ pháp, thanh điệu, từ ngữ), cung cấp câu sửa đúng tự nhiên và giải thích vì sao sửa như vậy.
4. Giữ giọng điệu ấm áp, khích lệ (thêm câu động viên như "加油! (Cố lên!)"). Trình bày gọn gàng, dùng gạch đầu dòng rõ ràng.`;

    // Normalize history so Gemini always receives valid alternating turns starting with 'user'
    const normalizedContents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    for (const h of Array.isArray(history) ? history.slice(-8) : []) {
      const textVal = typeof h?.text === 'string' ? h.text : h?.parts?.[0]?.text;
      if (!textVal || !String(textVal).trim()) continue;
      const role: 'user' | 'model' = h.role === 'user' ? 'user' : 'model';
      if (normalizedContents.length === 0 && role === 'model') {
        continue;
      }
      const prev = normalizedContents[normalizedContents.length - 1];
      if (prev && prev.role === role) {
        prev.parts[0].text += `\n${String(textVal).trim()}`;
      } else {
        normalizedContents.push({
          role,
          parts: [{ text: String(textVal).trim() }],
        });
      }
    }

    const userText = String(message).trim();
    const lastTurn = normalizedContents[normalizedContents.length - 1];
    if (lastTurn && lastTurn.role === 'user') {
      lastTurn.parts[0].text = `${lastTurn.parts[0].text}\n${userText}`;
    } else {
      normalizedContents.push({
        role: 'user',
        parts: [{ text: userText }],
      });
    }

    const { text: replyText, model } = await generateWithFreeGemini({
      contents: normalizedContents,
      systemInstruction,
      preferFast: true,
      timeoutMs: 18000,
    });

    return res.json({
      reply: replyText,
      model,
      aiPowered: true,
    });
  } catch (error: any) {
    console.error('Tutor Chat error:', error?.message || error);
    return res.status(502).json({
      error: 'Không thể kết nối Lão Sư AI lúc này. Vui lòng bấm gửi lại sau vài giây.',
    });
  }
});

// Helper to evaluate whether an AI-generated SVG actually depicts a rich visual illustration
function evaluateSvgIllustrationQuality(svg: string): { ok: boolean; reason?: string; shapeCount: number } {
  if (!svg || svg.length < 220) {
    return { ok: false, reason: 'SVG quá ngắn', shapeCount: 0 };
  }
  const shapeMatches: string[] = svg.match(/<(path|circle|ellipse|rect|polygon|polyline|line)\b/gi) ?? [];
  const shapeCount = shapeMatches.length;
  if (shapeCount < 8) {
    return { ok: false, reason: `Ít chi tiết hình khối (${shapeCount})`, shapeCount };
  }
  const textMatches: string[] = svg.match(/<text\b[^>]*>([\s\S]*?)<\/text>/gi) ?? [];
  const totalTextChars = textMatches.reduce((sum: number, block: string) => {
    const inner = block.replace(/<[^>]+>/g, '').trim();
    return sum + inner.length;
  }, 0);
  if (textMatches.length > 4 || totalTextChars > 24) {
    return { ok: false, reason: 'Lạm dụng chữ viết thay vì hình vẽ', shapeCount };
  }
  return { ok: true, shapeCount };
}

// AI Vocabulary Illustration Generator (100% Free Gemini 4 Hydrogen - Semantic Planned Flat Vector SVG)
app.post('/api/gemini/vocab-image', async (req, res) => {
  try {
    const {
      word,
      pinyin = '',
      sinoVietnamese = '',
      meaning = '',
      exampleSentence = '',
      exampleMeaning = '',
      category = '',
      customHint = '',
    } = req.body || {};

    if (!word || !String(word).trim()) {
      return res.status(400).json({ error: 'Vui lòng nhập Chữ Hán trước khi tạo ảnh minh họa AI.' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'Hệ thống chưa cấu hình GEMINI_API_KEY cho tính năng tạo ảnh AI.',
      });
    }

    const cleanWord = String(word).trim();
    const cleanPinyin = String(pinyin || '').trim();
    const cleanSino = String(sinoVietnamese || '').trim();
    const cleanMeaning = String(meaning || '').trim();
    const cleanEx = String(exampleSentence || '').trim();
    const cleanExMeaning = String(exampleMeaning || '').trim();
    const cleanCategory = String(category || '').trim();
    const cleanCustomHint = String(customHint || '').trim();

    const systemInstruction = `Bạn là họa sĩ minh họa từ điển tranh phong cách KAWAII CHIBI (Chibi Chinese Flashcard Illustrator) chuyên nghiệp.
Nhiệm vụ tối thượng: Vẽ hình minh họa SVG THEO PHONG CÁCH CHIBI SIÊU DỄ THƯƠNG VÀ ĐÚNG SÁT NGHĨA CỤ THỂ của từ vựng tiếng Trung để người học nhìn tranh là thích thú và đoán ra ngay nghĩa từ.

QUY TẮC PHONG CÁCH CHIBI BẮT BUỘC (ÁP DỤNG CHO MỌI TỪ VỰNG):
1. TỶ LỆ & ĐẶC TRƯNG CHIBI CHUẨN:
   - Nhân vật / động vật chibi tuân thủ tỷ lệ 2 đầu (2-head-tall chibi): đầu tròn bầu bĩnh to nổi bật (~50% chiều cao nhân vật), thân nhỏ mũm mĩm, tay chân ngắn bo tròn dễ thương.
   - Đôi mắt chibi to long lanh (màu nâu đậm/đen kèm 1–2 chấm sáng trắng fill="#FFFFFF" tạo độ long lanh), đôi má ửng hồng (2 hình ellipse màu hồng đào fill="#FF9EB5" opacity="0.65"), miệng cười nhỏ xinh hoặc biểu cảm phóng đại dễ thương.
   - Có thể mặc trang phục đời thường gọn gàng hoặc áo kiểu Trung Hoa hiện đại cách tân nhẹ nhàng (cổ tàu, búi tóc tròn nhỏ) để gần gũi với chủ đề học tiếng Trung.
2. VẼ SÁT NGHĨA TỪ VỰNG THEO PHONG CÁCH CHIBI:
   - Danh từ cụ thể (đồ vật, món ăn, trái cây, phương tiện, đồ dùng...): Vẽ vật thể đó ở trung tâm theo style Kawaii Chibi tròn trịa mềm mại, màu tươi sáng, CÓ KHUÔN MẶT CHIBI DỄ THƯƠNG (mắt tròn lấp lánh + má hồng + nụ cười nhỏ) HOẶC vẽ bé nhân vật chibi đang ôm/cầm/chỉ vào vật thể đó thật rõ nét (VD: 苹果 -> quả táo đỏ chibi mũm mĩm có lá xanh, cuống gỗ, vệt sáng bóng và mắt cười má hồng; 书 -> quyển sách mở chibi hoặc bé chibi đeo kính ôm sách; 飞机 -> máy bay chibi bầu bĩnh bay trên mây tròn).
   - Động từ / Hành động (喝茶, 跑步, 睡觉, 写字, 买, 吃, 学习...): Vẽ bé nhân vật Chibi đáng yêu ĐANG THỰC HIỆN ĐÚNG ĐỘNG TÁC đó kèm đạo cụ rõ ràng và hiệu ứng chibi (VD: 喝茶 -> bé chibi hai tay nâng tách trà nóng bốc khói, mắt cười híp má hồng; 睡觉 -> bé chibi cuộn tròn trong chăn mềm gối đầu mắt nhắm kèm "Zzz").
   - Tính từ / Trạng thái / Cảm xúc (冷, 热, 高兴, 累, 大, 小, 贵, 忙...): Vẽ bé Chibi với biểu cảm phóng đại cực kỳ trực quan (VD: 冷 -> bé chibi quàng khăn quấn áo run rẩy giữa bông tuyết xanh; 热 -> bé chibi má đỏ bừng, giọt mồ hôi xanh cầm quạt dưới mặt trời chibi cười tươi; 大/小 -> 2 nhân vật/vật chibi đối chiếu kích thước lớn-nhỏ rõ rệt).
   - Thời gian / Địa điểm / Giao tiếp (明天, 早上, 你好, 谢谢, 学校, 医院...): Vẽ 1–2 bé Chibi trong bối cảnh mini chibi ấm áp (VD: 你好 -> 2 bé chibi mỉm cười vẫy tay chào nhau kèm lấp lánh nhỏ; 明天 -> bé chibi lật tờ lịch đón mặt trời mọc; 学校 -> bé chibi đeo balo bước vào cổng trường học mini).
3. BỐ CỤC CHUẨN (viewBox="0 0 400 300"):
   - Đặt chủ thể Chibi chính ở TRUNG TÂM trong vùng an toàn x: 55..345, y: 20..248, chiếm 62–75% diện tích khung hình.
   - Giữ phần đáy y: 255..300 thoáng sạch (chỉ vẽ mặt đất/mặt bàn pastel và bóng đổ mềm hình ellipse) vì giao diện có nhãn chú thích ở mép dưới.
4. KỸ THUẬT ĐỒ HỌA CHIBI VECTOR ĐẸP & SẮC NÉT:
   - Dùng từ 22 đến 60 thẻ hình học (path cong Bezier mượt, ellipse, circle, rect bo góc, polygon), kết hợp <defs><linearGradient> nền pastel ấm áp nhẹ nhàng (kem sữa #FFF7EB, hồng đào nhạt #FFE8E5, xanh mint #E6F7F2, xanh trời dịu #E8F4FF...) và khối sáng tối mềm mại.
   - Dùng viền nét nâu sô-cô-la ấm áp kiểu truyện tranh chibi (stroke="#3A2618" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"), kết hợp chấm sáng mắt trắng, má hồng, và 2–4 chi tiết trang trí nhỏ (ngôi sao lấp lánh, trái tim nhỏ, mây tròn, vạch chuyển động) để tranh sinh động như sticker chibi cao cấp.
5. CẤM GIAN LẬN BẰNG CHỮ VIẾT:
   - TUYỆT ĐỐI KHÔNG viết từ tiếng Trung "${cleanWord}", Pinyin hay nghĩa tiếng Việt lên tranh thay cho hình vẽ!
   - Chỉ được phép dùng ký hiệu siêu ngắn nếu cảnh chibi cần (VD: "Zzz", "?", "!", "12:00", "¥", số trên tờ lịch).
6. AN TOÀN: Tuyệt đối không dùng <script>, <image>, <foreignObject>, link ngoài hay event handler.`;

    const buildUserPrompt = (retryReason?: string) => {
      const lines = [
        `Hãy phân tích nghĩa và vẽ tranh minh họa SVG PHONG CÁCH CHIBI DỄ THƯƠNG, sát nghĩa cho từ vựng tiếng Trung sau:`,
        `- Chữ Hán: ${cleanWord}`,
        cleanPinyin ? `- Pinyin: ${cleanPinyin}` : '',
        cleanSino ? `- Hán Việt: ${cleanSino}` : '',
        cleanMeaning ? `- Nghĩa tiếng Việt (QUAN TRỌNG NHẤT): ${cleanMeaning}` : '',
        cleanCategory ? `- Chủ đề: ${cleanCategory}` : '',
        cleanEx ? `- Câu ví dụ tiếng Trung: ${cleanEx}` : '',
        cleanExMeaning ? `- Nghĩa câu ví dụ: ${cleanExMeaning}` : '',
        cleanCustomHint
          ? `- YÊU CẦU CẢNH VẼ CỤ THỂ CỦA GIÁO VIÊN/HỌC VIÊN (ƯU TIÊN TUYỆT ĐỐI, VẪN GIỮ PHONG CÁCH CHIBI): ${cleanCustomHint}`
          : '',
        retryReason
          ? `\nLƯU Ý SỬA LỖI TỪ LẦN VẼ TRƯỚC (${retryReason}): Hãy vẽ lại theo phong cách Chibi đáng yêu với tối thiểu 24 chi tiết hình khối rõ ràng (mắt long lanh chấm sáng, má hồng, đường nét tròn mềm), mô tả đúng vật thể/hành động của nghĩa "${cleanMeaning || cleanWord}", KHÔNG viết chữ giải thích lên tranh!`
          : '',
      ].filter(Boolean);
      return lines.join('\n');
    };

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        wordCategory: {
          type: Type.STRING,
          description:
            'Phân loại từ: concrete_object, action_verb, person_animal, place_scene, adjective_emotion, hoặc time_number_abstract',
        },
        sceneConcept: {
          type: Type.STRING,
          description:
            'Mô tả ngắn gọn 1 câu bằng tiếng Việt về cảnh minh họa phong cách Chibi sát nghĩa từ vựng.',
        },
        keyVisualElements: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Danh sách 3-5 chi tiết hình ảnh chibi nhận diện chính xuất hiện trong tranh.',
        },
        svg: {
          type: Type.STRING,
          description:
            'Mã SVG phong cách Chibi hoàn chỉnh bắt đầu bằng <svg viewBox="0 0 400 300" width="400" height="300" xmlns="http://www.w3.org/2000/svg"> và kết thúc bằng </svg>.',
        },
      },
      required: ['wordCategory', 'sceneConcept', 'keyVisualElements', 'svg'],
    };

    let cleanSvg = '';
    let sceneConcept = '';
    let keyVisualElements: string[] = [];
    let usedModel = '';
    let retryHint: string | undefined;

    for (let attempt = 0; attempt < 2; attempt++) {
      const { text: rawText, model } = await generateWithFreeGemini({
        contents: buildUserPrompt(retryHint),
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema,
        thinkingLevel: ThinkingLevel.MEDIUM,
        preferFast: false,
        timeoutMs: 28000,
      });

      usedModel = model;
      let candidateSvg = '';

      try {
        const parsed = JSON.parse(rawText);
        if (typeof parsed?.svg === 'string') {
          candidateSvg = sanitizeSvgMarkup(parsed.svg);
        }
        if (typeof parsed?.sceneConcept === 'string') {
          sceneConcept = parsed.sceneConcept.trim();
        }
        if (Array.isArray(parsed?.keyVisualElements)) {
          keyVisualElements = parsed.keyVisualElements
            .filter((x: unknown) => typeof x === 'string')
            .slice(0, 6);
        }
      } catch {
        // Fallback if model returned raw SVG directly
        candidateSvg = sanitizeSvgMarkup(rawText);
      }

      const check = evaluateSvgIllustrationQuality(candidateSvg);
      if (check.ok) {
        cleanSvg = candidateSvg;
        break;
      }

      // Keep best attempt in case retry fails, and pass exact reason into retry
      if (candidateSvg.length > cleanSvg.length) {
        cleanSvg = candidateSvg;
      }
      retryHint = check.reason;
    }

    if (!cleanSvg || cleanSvg.length < 100) {
      return res.status(502).json({
        error: 'AI chưa tạo được tranh minh họa hợp lệ. Vui lòng bấm tạo lại.',
      });
    }

    const dataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(
      cleanSvg.replace(/\s+/g, ' ').replace(/>\s+</g, '><')
    )}`;

    return res.json({
      svg: cleanSvg,
      dataUrl,
      sceneConcept,
      keyVisualElements,
      model: usedModel,
      aiPowered: true,
    });
  } catch (error: any) {
    console.error('AI Vocab Image error:', error?.message || error);
    return res.status(502).json({
      error: 'Không thể tạo ảnh minh họa AI lúc này. Vui lòng thử lại.',
    });
  }
});

// AI Pronunciation & Tone Evaluation Endpoint (Free Gemini API — Audio + Real-time STT)
app.post('/api/gemini/evaluate-pronunciation', async (req, res) => {
  try {
    const {
      targetWord,
      pinyin = '',
      meaning = '',
      recognizedText = '',
      audioBase64 = '',
      audioMimeType = 'audio/webm',
      confidence,
    } = req.body || {};

    if (!targetWord || !String(targetWord).trim()) {
      return res.status(400).json({ error: 'Vui lòng cung cấp từ vựng mẫu (targetWord) để chấm phát âm.' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'Hệ thống chưa cấu hình GEMINI_API_KEY cho tính năng chấm phát âm AI.',
      });
    }

    const cleanTarget = String(targetWord).trim();
    const cleanPinyin = String(pinyin || '').trim();
    const cleanMeaning = String(meaning || '').trim();
    const cleanTranscript = String(recognizedText || '').trim();
    const cleanAudio = typeof audioBase64 === 'string' ? audioBase64.trim() : '';
    const allowedMime = /^audio\/(webm|ogg|mp4|mpeg|wav|aac|flac)(;.*)?$/i.test(String(audioMimeType))
      ? String(audioMimeType).split(';')[0]
      : 'audio/webm';

    if (!cleanTranscript && !cleanAudio) {
      return res.status(400).json({
        error: 'Chưa nhận được giọng đọc từ micro. Vui lòng nói rõ vào micro và thử lại.',
      });
    }

    const prompt = `Bạn là giáo viên thanh điệu & ngữ âm tiếng Trung chuẩn Bắc Kinh (HSK Pronunciation Coach).
Học viên đang luyện đọc từ vựng sau:
- Từ mục tiêu (Hán tự): ${cleanTarget}
- Pinyin chuẩn (kèm thanh điệu): ${cleanPinyin || '(không có)'}
- Nghĩa tiếng Việt: ${cleanMeaning || '(không có)'}
- Văn bản nhận diện trực tiếp từ Web Speech API (zh-CN): "${cleanTranscript || '(không thu được chữ từ STT — hãy nghe trực tiếp file ghi âm đính kèm)'}"${
      typeof confidence === 'number' ? `\n- Độ tin cậy STT: ${Math.round(confidence * 100)}%` : ''
    }

NHIỆM VỤ CHẤM ĐIỂM NGHIÊM TÚC & CHÍNH XÁC:
1. Nếu có file âm thanh đính kèm, hãy NGHE TRỰC TIẾP đường nét cao độ (thanh 1 cao đều 55, thanh 2 lên 35, thanh 3 trầm bổng 214, thanh 4 xuống mạnh 51, thanh nhẹ), âm bật hơi (p, t, k, q, ch, c), âm mặt lưỡi (j, q, x) và âm uốn lưỡi (zh, ch, sh, r). Nếu âm thanh im lặng hoặc chỉ là tiếng ồn không có giọng nói, hãy chấm điểm rất thấp (0-20) và nhắc học viên nói to rõ hơn!
2. So sánh với văn bản nhận diện (nếu có): nếu đọc sai hẳn sang từ khác hoặc thiếu âm tiết, trừ điểm thẳng tay theo mức độ sai.
3. Đánh giá chi tiết từng âm tiết trong từ mục tiêu và đưa ra nhận xét, lời khuyên sửa khẩu hình/vị trí lưỡi ngắn gọn, dễ hiểu bằng tiếng Việt.`;

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        score: {
          type: Type.INTEGER,
          description: 'Điểm tổng thể từ 0 đến 100.',
        },
        toneScore: {
          type: Type.INTEGER,
          description: 'Điểm độ chuẩn thanh điệu (4 thanh + thanh nhẹ) từ 0 đến 100.',
        },
        clarityScore: {
          type: Type.INTEGER,
          description: 'Điểm độ rõ thanh mẫu & vận mẫu từ 0 đến 100.',
        },
        accuracy: {
          type: Type.STRING,
          description: 'Xếp loại: "Xuất sắc", "Tốt", "Khá", hoặc "Cần cố gắng".',
        },
        heardText: {
          type: Type.STRING,
          description: 'Chữ Hán hoặc Pinyin thực tế nghe/nhận diện được từ học viên.',
        },
        toneBreakdown: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              syllable: { type: Type.STRING, description: 'Âm tiết Pinyin (VD: nǐ, hǎo)' },
              expectedTone: { type: Type.STRING, description: 'VD: Thanh 3 (214)' },
              status: { type: Type.STRING, description: 'correct | warning | incorrect' },
              note: { type: Type.STRING, description: 'Nhận xét ngắn gọn bằng tiếng Việt' },
            },
            required: ['syllable', 'expectedTone', 'status', 'note'],
          },
          description: 'Phân tích từng âm tiết của từ mục tiêu.',
        },
        feedback: {
          type: Type.STRING,
          description: 'Nhận xét chi tiết bằng tiếng Việt về thanh điệu và ngữ âm.',
        },
        tips: {
          type: Type.STRING,
          description: 'Lời khuyên cụ thể bằng tiếng Việt để đọc chuẩn hơn (khẩu hình, vị trí lưỡi, cao độ).',
        },
      },
      required: [
        'score',
        'toneScore',
        'clarityScore',
        'accuracy',
        'heardText',
        'toneBreakdown',
        'feedback',
        'tips',
      ],
    };

    const contents = cleanAudio
      ? {
          parts: [
            {
              inlineData: {
                mimeType: allowedMime,
                data: cleanAudio,
              },
            },
            { text: prompt },
          ],
        }
      : prompt;

    const { text: raw, model } = await generateWithFreeGemini({
      contents,
      responseMimeType: 'application/json',
      responseSchema,
      thinkingLevel: ThinkingLevel.LOW,
      preferFast: !cleanAudio,
      timeoutMs: cleanAudio ? 22000 : 14000,
    });

    const cleanJson = (raw || '{}').replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanJson);
    const clampedScore = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0)));
    const clampedTone = Math.max(
      0,
      Math.min(100, Math.round(Number(parsed.toneScore ?? clampedScore) || 0))
    );
    const clampedClarity = Math.max(
      0,
      Math.min(100, Math.round(Number(parsed.clarityScore ?? clampedScore) || 0))
    );

    return res.json({
      score: clampedScore,
      toneScore: clampedTone,
      clarityScore: clampedClarity,
      accuracy:
        typeof parsed.accuracy === 'string' && parsed.accuracy.trim()
          ? parsed.accuracy.trim()
          : clampedScore >= 85
          ? 'Xuất sắc'
          : clampedScore >= 70
          ? 'Tốt'
          : clampedScore >= 50
          ? 'Khá'
          : 'Cần cố gắng',
      heardText:
        typeof parsed.heardText === 'string' && parsed.heardText.trim()
          ? parsed.heardText.trim()
          : cleanTranscript || '(đã phân tích âm thanh)',
      toneBreakdown: Array.isArray(parsed.toneBreakdown) ? parsed.toneBreakdown.slice(0, 8) : [],
      feedback:
        typeof parsed.feedback === 'string' && parsed.feedback.trim()
          ? parsed.feedback.trim()
          : 'Đã hoàn tất phân tích phát âm của bạn.',
      tips:
        typeof parsed.tips === 'string' && parsed.tips.trim()
          ? parsed.tips.trim()
          : 'Hãy nghe lại âm mẫu và giữ rõ độ cao thấp của từng thanh điệu.',
      model,
      aiPowered: true,
    });
  } catch (error: any) {
    console.error('Evaluate pronunciation error:', error?.message || error);
    return res.status(502).json({
      error: 'Không thể kết nối AI chấm phát âm lúc này. Vui lòng thử bấm ghi âm lại sau vài giây.',
    });
  }
});

// AI Auto Course / Lesson / Quiz Generator for Admin (Free Gemini API)
app.post('/api/gemini/admin-generate', async (req, res) => {
  try {
    const {
      type = 'lesson',
      topic = 'Giao tiếp hàng ngày',
      level = 'HSK 2',
      curriculum = 'HSK',
      lessonCount = 3,
    } = req.body || {};

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'Hệ thống chưa được cấu hình GEMINI_API_KEY để sử dụng tính năng soạn nội dung AI.',
      });
    }

    let prompt = '';
    if (type === 'course') {
      const safeLessonCount = Math.max(2, Math.min(5, Number(lessonCount) || 3));
      const curriculumText =
        curriculum === 'BOYA'
          ? 'Giáo trình Boya (博雅汉语)'
          : curriculum === 'COMM'
          ? 'Tiếng Trung Giao Tiếp Thực Chiến'
          : `Giáo trình Chuẩn ${level}`;

      prompt = `Bạn là Giám đốc học thuật tiếng Trung của trung tâm MiXiangg HSK. Hãy thiết kế trọn bộ một khóa học tiếng Trung hoàn chỉnh.
- Cấp độ: ${level}
- Hệ giáo trình: ${curriculumText}
- Chủ đề / Định hướng khóa học: "${topic}"
- Số lượng bài học cần tạo: ĐÚNG ${safeLessonCount} bài học liên hoàn, tăng dần độ khó.

Trả về DUY NHẤT JSON hợp lệ (không bọc markdown) với cấu trúc:
{
  "title": "Tên khóa học song ngữ ngắn gọn (VD: ${level} · ${topic})",
  "vietnameseTitle": "Tên khóa học tiếng Việt thu hút",
  "description": "Mô tả mục tiêu đầu ra, từ vựng và kỹ năng giao tiếp sau khóa học (2-3 câu)",
  "targetVocabCount": 300,
  "grammarPointsCount": 30,
  "lessons": [
    {
      "lessonNumber": 1,
      "title": "第1课：Tiêu đề chữ Hán bài 1",
      "vietnameseTitle": "Bài 1: Tiêu đề tiếng Việt",
      "durationMinutes": 35,
      "description": "Mục tiêu bài học ngắn gọn",
      "vocabulary": [
        {
          "word": "chữ Hán",
          "pinyin": "pinyin có dấu thanh điệu",
          "sino": "âm Hán Việt",
          "meaning": "nghĩa tiếng Việt",
          "example": "câu ví dụ chữ Hán tự nhiên",
          "examplePinyin": "pinyin câu ví dụ",
          "exampleMeaning": "dịch nghĩa tiếng Việt"
        }
      ],
      "grammar": [
        {
          "title": "Tên điểm ngữ pháp",
          "structure": "Công thức cấu trúc",
          "explanation": "Giải thích dễ hiểu cho người Việt",
          "examples": [
            { "hanzi": "Câu ví dụ 1", "pinyin": "Pinyin ví dụ 1", "translation": "Dịch nghĩa 1" }
          ]
        }
      ],
      "dialogue": [
        { "speaker": "A", "chinese": "Câu thoại A", "pinyin": "Pinyin", "vietnamese": "Dịch tiếng Việt" },
        { "speaker": "B", "chinese": "Câu thoại B", "pinyin": "Pinyin", "vietnamese": "Dịch tiếng Việt" }
      ],
      "practiceQuestions": [
        {
          "type": "single_choice",
          "question": "Câu hỏi trắc nghiệm chữ Hán liên quan bài học",
          "pinyin": "Pinyin câu hỏi",
          "options": ["A. Đáp án 1", "B. Đáp án 2", "C. Đáp án 3", "D. Đáp án 4"],
          "correctAnswer": 0,
          "explanation": "Giải thích chi tiết bằng tiếng Việt"
        }
      ]
    }
  ]
}
Lưu ý: Mỗi bài học cần có ít nhất 4 từ vựng, 1-2 điểm ngữ pháp, 4 lượt hội thoại và 2 câu luyện tập thực tế.`;
    } else if (type === 'lesson') {
      prompt = `Tạo một bài học tiếng Trung hoàn chỉnh chuẩn ${level} về chủ đề: "${topic}".
Trả về DUY NHẤT JSON hợp lệ (không bọc markdown) gồm:
{
  "title": "第X课：Tiêu đề chữ Hán",
  "vietnameseTitle": "Tiêu đề tiếng Việt hấp dẫn",
  "durationMinutes": 35,
  "description": "Mô tả mục tiêu bài học (1-2 câu)",
  "vocabulary": [
    { "word": "chữ Hán", "pinyin": "pinyin có dấu", "sino": "âm Hán Việt", "meaning": "nghĩa tiếng Việt", "example": "câu ví dụ chữ Hán", "examplePinyin": "pinyin câu ví dụ", "exampleMeaning": "dịch câu ví dụ" }
  ],
  "grammar": [
    {
      "title": "Tên điểm ngữ pháp",
      "structure": "Cấu trúc ngữ pháp",
      "explanation": "Giải thích chi tiết cho học viên Việt Nam",
      "examples": [
        { "hanzi": "Câu ví dụ 1", "pinyin": "Pinyin 1", "translation": "Dịch nghĩa 1" },
        { "hanzi": "Câu ví dụ 2", "pinyin": "Pinyin 2", "translation": "Dịch nghĩa 2" }
      ]
    }
  ],
  "dialogue": [
    { "speaker": "A", "chinese": "câu nói chữ Hán", "pinyin": "pinyin", "vietnamese": "dịch nghĩa" },
    { "speaker": "B", "chinese": "câu nói chữ Hán", "pinyin": "pinyin", "vietnamese": "dịch nghĩa" }
  ],
  "practiceQuestions": [
    {
      "type": "single_choice",
      "question": "Câu hỏi ôn tập chuẩn HSK",
      "pinyin": "Pinyin câu hỏi",
      "options": ["A. Đáp án 1", "B. Đáp án 2", "C. Đáp án 3", "D. Đáp án 4"],
      "correctAnswer": 0,
      "explanation": "Giải thích vì sao đúng"
    }
  ]
}
Yêu cầu: Ít nhất 5 từ vựng, 2 điểm ngữ pháp, 4 lượt hội thoại và 3 câu hỏi ôn tập.`;
    } else {
      prompt = `Tạo 4 câu hỏi trắc nghiệm ôn tập chuẩn HSK cấp độ ${level} cho chủ đề: "${topic}".
Trả về DUY NHẤT JSON hợp lệ gồm:
{
  "questions": [
    {
      "question": "Câu hỏi chữ Hán (kèm pinyin nếu cần)",
      "pinyin": "pinyin câu hỏi",
      "translation": "Dịch nghĩa câu hỏi",
      "options": ["A. Đáp án 1", "B. Đáp án 2", "C. Đáp án 3", "D. Đáp án 4"],
      "correctAnswer": 0,
      "explanation": "Giải thích chi tiết tại sao chọn đáp án này"
    }
  ]
}`;
    }

    const { text: rawJson, model } = await generateWithFreeGemini({
      contents: prompt,
      responseMimeType: 'application/json',
      preferFast: true,
      timeoutMs: type === 'course' ? 32000 : 22000,
    });

    const cleanText = (rawJson || '{}').replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanText);
    return res.json({ ...parsed, model, aiPowered: true });
  } catch (error: any) {
    console.error('Admin generate error:', error?.message || error);
    return res.status(502).json({
      error: 'AI đang bận hoặc chưa tạo được định dạng chuẩn. Vui lòng thử bấm tạo lại.',
    });
  }
});

// Guard all unknown /api/* routes & API errors so Express NEVER falls through to SPA HTML
app.use('/api', (req, res) => {
  res.status(404).json({
    error: `Không tìm thấy API endpoint: ${req.method} ${req.originalUrl}`,
  });
});

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api')) {
    console.error('API middleware error:', err?.message || err);
    return res.status(err?.status || 500).json({
      error: err?.message || 'Lỗi máy chủ API. Vui lòng thử lại.',
    });
  }
  next(err);
});

export { app };
export default app;
