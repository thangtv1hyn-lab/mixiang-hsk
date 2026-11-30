import React, { useState, useEffect, useCallback } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Sparkles,
  PlusCircle,
  ChevronRight,
  Search,
  ArrowLeft,
  Layers,
  StickyNote,
  Volume2,
  BookmarkCheck,
  Plus,
  Trash2,
  Pin,
  FileText,
  MessageCircle,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  Check,
  X,
  Eye,
  EyeOff,
  RotateCcw,
  Award,
  Shuffle,
  AlertTriangle,
  Trophy,
  Lock,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { useHSK } from '../context/HSKContext';
import { Course, HSKLevel, Lesson, PracticeQuestion } from '../types/hsk';
import { VocabIllustration } from './VocabIllustration';
import { CompletionSealStamp } from './CompletionSealStamp';
import { speakChinese } from '../utils/audioSpeech';

interface CoursesViewProps {
  onOpenLesson: (lesson: Lesson) => void;
  onOpenAdminNewCourse?: () => void;
  onOpenAiTutor?: () => void;
  resetKey?: number;
}

interface CourseNoteItem {
  id: string;
  courseId: string;
  lessonTitle: string;
  title: string;
  content: string;
  createdAt: string;
  isPinned?: boolean;
}

interface CourseFinalExamRecord {
  courseId: string;
  attemptsCount: number; // Total submitted attempts (1 initial + retakes)
  retakesUsed: number; // 0..5 retakes used
  bestScore: number; // 0..10 scale
  lastScore: number | null; // 0..10 scale
  passed: boolean; // true when bestScore >= 7.0
  completedAt?: string;
}

interface ShuffledExamQuestion extends PracticeQuestion {
  lessonNumber: number;
  lessonTitle: string;
}

const NOTES_STORAGE_KEY = 'mixiang_hsk_course_notes_v1';
const FINAL_EXAM_STORAGE_KEY = 'mixiang_hsk_course_final_exam_v1';
const PASSING_SCORE_10 = 7.0;
const MAX_RETAKES = 5;
const FINAL_EXAM_QUESTION_COUNT = 10;

function fisherYatesShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function stripOptionPrefix(opt: string): string {
  return opt.replace(/^[A-D]\.\s*/i, '').trim();
}

function buildShuffledCourseExamQuestions(course: Course): ShuffledExamQuestion[] {
  const sortedLessons = (course.lessons || [])
    .slice()
    .sort((a, b) => (a.lessonNumber ?? 0) - (b.lessonNumber ?? 0));

  const rawPool: ShuffledExamQuestion[] = [];

  sortedLessons.forEach((lesson) => {
    (lesson.practiceQuestions || []).forEach((pq) => {
      if (Array.isArray(pq.options) && pq.options.length >= 2) {
        rawPool.push({
          ...pq,
          lessonNumber: lesson.lessonNumber ?? 0,
          lessonTitle: lesson.vietnameseTitle,
        });
      }
    });
  });

  // Fallback: synthesize vocab questions if a course has fewer than FINAL_EXAM_QUESTION_COUNT practice questions
  const allVocabs = sortedLessons.flatMap((l) =>
    (l.vocabulary || []).map((v) => ({
      vocab: v,
      lessonNumber: l.lessonNumber ?? 0,
      lessonTitle: l.vietnameseTitle,
    }))
  );

  if (rawPool.length < FINAL_EXAM_QUESTION_COUNT && allVocabs.length >= 4) {
    allVocabs.forEach((entry, idx) => {
      const distractors = fisherYatesShuffle(
        allVocabs.filter((other) => other.vocab.id !== entry.vocab.id)
      )
        .slice(0, 3)
        .map((d) => d.vocab.meaning);
      if (distractors.length === 3) {
        rawPool.push({
          id: `synth-exam-${course.id}-${entry.vocab.id}-${idx}`,
          type: 'single_choice',
          question: `Từ vựng “${entry.vocab.word}” (${entry.vocab.pinyin}) có nghĩa tiếng Việt là gì?`,
          options: [entry.vocab.meaning, ...distractors],
          correctAnswer: 0,
          explanation: `“${entry.vocab.word}” (${entry.vocab.pinyin}) nghĩa là: ${entry.vocab.meaning}. Ví dụ: ${entry.vocab.exampleSentence} (${entry.vocab.exampleMeaning}).`,
          lessonNumber: entry.lessonNumber,
          lessonTitle: entry.lessonTitle,
        });
      }
    });
  }

  // Always guarantee at least 1 question from Bài 0 (Nhập môn Ngữ âm) if the course has Bài 0
  const lessonZeroQuestions = fisherYatesShuffle(
    rawPool.filter((q) => q.lessonNumber === 0)
  );
  const otherLessonQuestions = fisherYatesShuffle(
    rawPool.filter((q) => q.lessonNumber !== 0)
  );

  let selectedQuestions: ShuffledExamQuestion[] = [];
  if (lessonZeroQuestions.length > 0) {
    const zeroPick = lessonZeroQuestions.slice(0, Math.min(2, lessonZeroQuestions.length));
    const remainingNeeded = Math.max(0, FINAL_EXAM_QUESTION_COUNT - zeroPick.length);
    selectedQuestions = fisherYatesShuffle([
      ...zeroPick,
      ...otherLessonQuestions.slice(0, remainingNeeded),
    ]);
  } else {
    selectedQuestions = fisherYatesShuffle(rawPool).slice(0, FINAL_EXAM_QUESTION_COUNT);
  }

  const letters = ['A', 'B', 'C', 'D'];
  return selectedQuestions.map((q, idx) => {
    const cleanOptions = q.options.map((opt, optIdx) => ({
      text: stripOptionPrefix(opt),
      isCorrect: optIdx === q.correctAnswer,
    }));
    const shuffledOpts = fisherYatesShuffle(cleanOptions);
    const newCorrectIndex = Math.max(
      0,
      shuffledOpts.findIndex((o) => o.isCorrect)
    );
    return {
      ...q,
      id: `${q.id}-attempt-q${idx}`,
      options: shuffledOpts.map((o, oIdx) => `${letters[oIdx] || String(oIdx + 1)}. ${o.text}`),
      correctAnswer: newCorrectIndex,
    };
  });
}

const COURSE_COVER_BY_LEVEL: Record<HSKLevel, string> = {
  'HSK 1': '/assets/aistudio/hsk1_2aed1171.png',
  'HSK 2': '/assets/aistudio/hsk2_40c3fcef.png',
  'HSK 3': '/assets/aistudio/hsk3_4d56bb96.png',
  'HSK 4': '/assets/aistudio/hsk4_d9e3fc6a.png',
  'HSK 5': '/assets/aistudio/hsk5_f308a036.png',
};

const getCourseCover = (course: Course): string =>
  course.coverImage || COURSE_COVER_BY_LEVEL[course.level] || '/assets/aistudio/hsk1_2aed1171.png';

const DEFAULT_COURSE_NOTES: CourseNoteItem[] = [
  {
    id: 'note-default-1',
    courseId: 'c-hsk1',
    lessonTitle: 'Bài 0: Nhập môn Ngữ âm — Thanh mẫu, Vận mẫu, 4 Thanh điệu & Quy tắc biến điệu',
    title: 'Quy tắc biến điệu Thanh 3, 不 (bù) và 一 (yī)',
    content:
      '1) Hai thanh 3 đi liền nhau (3+3) ➔ âm đầu đọc thành thanh 2 (你好 ní hǎo, 很好 hén hǎo).\n2) 不 (bù) đứng trước thanh 4 đọc thành thanh 2 (不是 bú shì, 不客气 bú kèqi).\n3) 一 (yī) đứng trước thanh 1/2/3 đọc thành thanh 4 (一天 yì tiān, 一起 yìqǐ); đứng trước thanh 4 đọc thành thanh 2 (一个 yí gè).',
    createdAt: 'Ghi chú trọng tâm',
    isPinned: true,
  },
  {
    id: 'note-default-2',
    courseId: 'c-hsk1',
    lessonTitle: 'Bài 2: Quốc tịch & Quê quán (Boya Bài 2)',
    title: 'Hỏi quốc tịch và quê quán với 哪 (nǎ)',
    content:
      '你是哪国人？(Bạn là người nước nào?) ≠ 你是哪儿人？(Bạn là người vùng/thành phố nào?). Thêm 儿 (er) sau 哪 sẽ chuyển đại từ thành từ chỉ địa điểm.',
    createdAt: 'Ghi chú trọng tâm',
    isPinned: false,
  },
  {
    id: 'note-default-3',
    courseId: 'c-hsk2',
    lessonTitle: 'Bài 1: Lên kế hoạch du lịch và thời tiết',
    title: 'Cách dùng phó từ chỉ mức độ cao nhất 最 (zuì)',
    content:
      'Cấu trúc: 最 + Tính từ / Động từ tâm lý (最好: tốt nhất, 最喜欢: thích nhất). Dùng để nhấn mạnh sự lựa chọn hoặc đánh giá đứng đầu trong một tập hợp.',
    createdAt: 'Ghi chú trọng tâm',
    isPinned: true,
  },
];

export const CoursesView: React.FC<CoursesViewProps> = ({
  onOpenLesson,
  onOpenAiTutor,
  resetKey,
}) => {
  const {
    courses,
    activeLevel,
    setActiveLevel,
    studentProfile,
    userRole,
    setActiveTab,
    showPinyin,
    setShowPinyin,
    markVocabMastered,
    markVocabLearning,
    completeLesson,
  } = useHSK();

  // State: null = Course List Page; string = Inside a selected Course Learning Workspace
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [levelFilter, setLevelFilter] = useState<'ALL' | HSKLevel>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Inside Course Learning Workspace states
  const [activeCourseTag, setActiveCourseTag] = useState<
    'syllabus' | 'vocab' | 'notes' | 'final-exam'
  >('syllabus');
  const [selectedLessonFilter, setSelectedLessonFilter] = useState<string>('ALL');
  const [vocabSearchQuery, setVocabSearchQuery] = useState('');
  const [expandedLessonId, setExpandedLessonId] = useState<string | null>(null);
  const [lessonSectionTabs, setLessonSectionTabs] = useState<
    Record<string, 'vocab' | 'grammar' | 'dialogue' | 'review'>
  >({});
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [inlineQuizAnswers, setInlineQuizAnswers] = useState<{ [qId: string]: number }>({});

  // Course Final Exam state persisted in localStorage
  const [finalExamRecords, setFinalExamRecords] = useState<
    Record<string, CourseFinalExamRecord>
  >(() => {
    try {
      const saved = localStorage.getItem(FINAL_EXAM_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });

  const [examQuestions, setExamQuestions] = useState<ShuffledExamQuestion[]>([]);
  const [examAnswers, setExamAnswers] = useState<Record<string, number>>({});
  const [examSubmitted, setExamSubmitted] = useState<boolean>(false);
  const [examShuffleGeneration, setExamShuffleGeneration] = useState<number>(1);
  const [showExamPassOverlay, setShowExamPassOverlay] = useState<boolean>(false);

  useEffect(() => {
    try {
      localStorage.setItem(FINAL_EXAM_STORAGE_KEY, JSON.stringify(finalExamRecords));
    } catch {
      // ignore storage quota errors
    }
  }, [finalExamRecords]);

  // Course Notes state persisted in localStorage
  const [courseNotes, setCourseNotes] = useState<CourseNoteItem[]>(() => {
    try {
      const saved = localStorage.getItem(NOTES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // fallback
    }
    return DEFAULT_COURSE_NOTES;
  });

  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [newNoteContent, setNewNoteContent] = useState('');
  const [newNoteLesson, setNewNoteLesson] = useState('Ghi chú chung');

  useEffect(() => {
    try {
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(courseNotes));
    } catch {
      // ignore storage quota errors
    }
  }, [courseNotes]);

  // Reset back to course list when clicking "Khóa Học" in top menu
  useEffect(() => {
    if (resetKey !== undefined) {
      setSelectedCourseId(null);
    }
  }, [resetKey]);

  const levels: HSKLevel[] = ['HSK 1', 'HSK 2', 'HSK 3', 'HSK 4', 'HSK 5'];

  const handlePlayAudio = async (text: string, id: string) => {
    setPlayingAudioId(id);
    await speakChinese(text, 0.9);
    setPlayingAudioId(null);
  };

  const getCourseExamRecord = useCallback(
    (courseId: string): CourseFinalExamRecord => {
      return (
        finalExamRecords[courseId] || {
          courseId,
          attemptsCount: 0,
          retakesUsed: 0,
          bestScore: 0,
          lastScore: null,
          passed: false,
        }
      );
    },
    [finalExamRecords]
  );

  const startOrShuffleCourseExam = useCallback((course: Course, isRetake: boolean) => {
    const shuffled = buildShuffledCourseExamQuestions(course);
    setExamQuestions(shuffled);
    setExamAnswers({});
    setExamSubmitted(false);
    setShowExamPassOverlay(false);
    if (isRetake) {
      setExamShuffleGeneration((g) => g + 1);
    } else {
      setExamShuffleGeneration(1);
    }
  }, []);

  const handleEnterCourse = (course: Course, initialTag: 'syllabus' | 'final-exam' = 'syllabus') => {
    setActiveLevel(course.level);
    setSelectedCourseId(course.id);
    setActiveCourseTag(initialTag);
    setSelectedLessonFilter('ALL');
    setVocabSearchQuery('');
    const firstLesson = course.lessons
      .slice()
      .sort((a, b) => (a.lessonNumber ?? 0) - (b.lessonNumber ?? 0))[0];
    setExpandedLessonId(null);
    setLessonSectionTabs({});
    setNewNoteLesson(firstLesson ? firstLesson.vietnameseTitle : 'Ghi chú chung');
    startOrShuffleCourseExam(course, false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || null;

  // Ensure exam questions are initialized if selectedCourse changes
  useEffect(() => {
    if (selectedCourse && examQuestions.length === 0) {
      startOrShuffleCourseExam(selectedCourse, false);
    }
  }, [selectedCourse, examQuestions.length, startOrShuffleCourseExam]);

  // ============================================================================
  // VIEW 2: KHI VÀO HỌC (TÊN KHÓA HỌC & MÔ TẢ Ở ĐẦU, BÊN TRÁI LÀ 4 TAG)
  // ============================================================================
  if (selectedCourse) {
    const sortedLessons = selectedCourse.lessons
      .slice()
      .sort((a, b) => (a.lessonNumber ?? 0) - (b.lessonNumber ?? 0));

    const completedCount = sortedLessons.filter((l) =>
      studentProfile.completedLessonIds.includes(l.id)
    ).length;

    const examRecord = getCourseExamRecord(selectedCourse.id);
    const isFinalExamPassed = examRecord.passed && examRecord.bestScore >= PASSING_SCORE_10;
    const isCourseOfficiallyCompleted =
      sortedLessons.length > 0 &&
      completedCount === sortedLessons.length &&
      isFinalExamPassed;

    // Course progress: lessons account for up to 90% of course completion; passing the Final Exam (>= 7.0/10) unlocks 100% Course Completion!
    const rawLessonPercent = sortedLessons.length
      ? Math.round((completedCount / sortedLessons.length) * 100)
      : 0;
    const progressPercent = isFinalExamPassed
      ? rawLessonPercent
      : Math.min(90, Math.round(rawLessonPercent * 0.9));
    const remainingRetakes = Math.max(0, MAX_RETAKES - examRecord.retakesUsed);

    // Collect all vocabulary in this course (deduplicated by id)
    const courseVocabMap = new Map<
      string,
      { vocab: Lesson['vocabulary'][number]; lessonTitle: string; lessonId: string }
    >();
    sortedLessons.forEach((lesson) => {
      lesson.vocabulary.forEach((v) => {
        if (!courseVocabMap.has(v.id)) {
          courseVocabMap.set(v.id, {
            vocab: v,
            lessonTitle: `Bài ${lesson.lessonNumber}: ${lesson.vietnameseTitle}`,
            lessonId: lesson.id,
          });
        }
      });
    });
    const allCourseVocabs = Array.from(courseVocabMap.values());

    const filteredCourseVocabs = allCourseVocabs.filter((item) => {
      const matchesLesson =
        selectedLessonFilter === 'ALL' || item.lessonId === selectedLessonFilter;
      const q = vocabSearchQuery.trim().toLowerCase();
      const matchesQuery =
        !q ||
        item.vocab.word.toLowerCase().includes(q) ||
        item.vocab.pinyin.toLowerCase().includes(q) ||
        item.vocab.meaning.toLowerCase().includes(q) ||
        (item.vocab.sinoVietnamese || '').toLowerCase().includes(q);
      return matchesLesson && matchesQuery;
    });

    const currentCourseNotes = courseNotes
      .filter((n) => n.courseId === selectedCourse.id)
      .slice()
      .sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)));

    const handleAddNote = (e: React.FormEvent) => {
      e.preventDefault();
      if (!newNoteTitle.trim() && !newNoteContent.trim()) return;
      const item: CourseNoteItem = {
        id: `note-${Date.now()}`,
        courseId: selectedCourse.id,
        lessonTitle: newNoteLesson || 'Ghi chú chung',
        title: newNoteTitle.trim() || 'Ghi chú bài học',
        content: newNoteContent.trim(),
        createdAt: new Date().toLocaleDateString('vi-VN'),
        isPinned: false,
      };
      setCourseNotes((prev) => [item, ...prev]);
      setNewNoteTitle('');
      setNewNoteContent('');
    };

    const handleTogglePinNote = (noteId: string) => {
      setCourseNotes((prev) =>
        prev.map((n) => (n.id === noteId ? { ...n, isPinned: !n.isPinned } : n))
      );
    };

    const handleDeleteNote = (noteId: string) => {
      setCourseNotes((prev) => prev.filter((n) => n.id !== noteId));
    };

    const answeredExamCount = examQuestions.filter(
      (q) => examAnswers[q.id] !== undefined
    ).length;

    const currentExamCorrectCount = examQuestions.filter(
      (q) => examAnswers[q.id] === q.correctAnswer
    ).length;

    const currentExamScore10 = examQuestions.length
      ? Math.round((currentExamCorrectCount / examQuestions.length) * 100) / 10
      : 0;

    const handleSubmitCourseFinalExam = () => {
      if (examSubmitted || examQuestions.length === 0) return;

      const isRetakeAttempt = examRecord.attemptsCount > 0;
      if (isRetakeAttempt && examRecord.retakesUsed >= MAX_RETAKES) {
        return;
      }

      const correctCount = examQuestions.filter(
        (q) => examAnswers[q.id] === q.correctAnswer
      ).length;
      const score10 =
        Math.round((correctCount / Math.max(1, examQuestions.length)) * 100) / 10;
      const passedNow = score10 >= PASSING_SCORE_10;

      const nextAttempts = examRecord.attemptsCount + 1;
      const nextRetakesUsed = isRetakeAttempt
        ? Math.min(MAX_RETAKES, examRecord.retakesUsed + 1)
        : 0;
      const nextBestScore = Math.max(examRecord.bestScore, score10);
      const nextPassed = examRecord.passed || passedNow;

      setFinalExamRecords((prev) => ({
        ...prev,
        [selectedCourse.id]: {
          courseId: selectedCourse.id,
          attemptsCount: nextAttempts,
          retakesUsed: nextRetakesUsed,
          bestScore: nextBestScore,
          lastScore: score10,
          passed: nextPassed,
          completedAt: nextPassed
            ? examRecord.completedAt || new Date().toLocaleDateString('vi-VN')
            : undefined,
        },
      }));

      setExamSubmitted(true);

      if (passedNow) {
        // Passing the comprehensive exam (>= 7.0/10) completes the course
        sortedLessons.forEach((l) => {
          if (!studentProfile.completedLessonIds.includes(l.id)) {
            completeLesson(l.id);
          }
        });
        setShowExamPassOverlay(true);
        try {
          confetti({
            particleCount: 110,
            spread: 80,
            origin: { y: 0.6 },
          });
        } catch {
          // ignore confetti errors
        }
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handleRetakeCourseFinalExam = () => {
      if (examRecord.retakesUsed >= MAX_RETAKES) return;
      startOrShuffleCourseExam(selectedCourse, true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handleResetRetakeQuotaAfterReview = () => {
      setFinalExamRecords((prev) => ({
        ...prev,
        [selectedCourse.id]: {
          courseId: selectedCourse.id,
          attemptsCount: 0,
          retakesUsed: 0,
          bestScore: examRecord.bestScore,
          lastScore: examRecord.lastScore,
          passed: examRecord.passed,
          completedAt: examRecord.completedAt,
        },
      }));
      startOrShuffleCourseExam(selectedCourse, true);
    };

    return (
      <div className="space-y-6 pb-14">
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedCourseId(null)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white border border-[#E8DFCE] text-[14px] sm:text-[15px] font-bold text-[#18181B] hover:border-red-600 hover:text-red-600 transition-colors cursor-pointer shadow-2xs"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại danh sách khóa học</span>
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowPinyin(!showPinyin)}
              aria-pressed={showPinyin}
              className={`px-4 py-2.5 rounded-2xl text-[14px] font-bold border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-2 ${
                showPinyin
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-white'
              }`}
            >
              {showPinyin ? <Eye className="w-4 h-4 text-emerald-600" /> : <EyeOff className="w-4 h-4 text-slate-500" />}
              <span>Pinyin: {showPinyin ? 'Đang bật' : 'Đang tắt'}</span>
            </button>

            {onOpenAiTutor && (
              <button
                type="button"
                onClick={onOpenAiTutor}
                className="px-4 py-2.5 rounded-2xl text-[14px] font-bold bg-[#18181B] hover:bg-red-800 text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>Lão Sư AI</span>
              </button>
            )}
          </div>
        </div>

        {/* ================================================================= */}
        {/* HEADER ĐẦU TRANG: TÊN KHÓA HỌC VÀ TRẠNG THÁI HOÀN THÀNH KHÓA HỌC  */}
        {/* ================================================================= */}
        <div className="bg-white rounded-3xl border border-[#E8DFCE] p-6 sm:p-8 shadow-2xs">
          <div className="flex flex-col gap-5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-5 min-w-0">
              <div className="w-full sm:w-44 aspect-16/10 rounded-2xl overflow-hidden border border-[#E8DFCE] bg-[#FAF7F0] shadow-2xs shrink-0">
                <img
                  src={getCourseCover(selectedCourse)}
                  alt={selectedCourse.vietnameseTitle}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="space-y-2.5 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2.5 text-[14px] font-bold text-slate-600">
                  <span className="px-3 py-1 rounded-xl bg-red-600 text-white font-extrabold">
                    {selectedCourse.level}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{sortedLessons.length} bài học thực hành</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{selectedCourse.targetVocabCount} từ vựng</span>
                  {isCourseOfficiallyCompleted ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold text-[13px]">
                      <Trophy className="w-4 h-4 text-emerald-700" />
                      <span>Đã hoàn thành khóa học ({examRecord.bestScore}/10đ)</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-50 text-amber-900 border border-amber-300 font-bold text-[12.5px]">
                      <Lock className="w-3.5 h-3.5 text-amber-700" />
                      <span>Điều kiện hoàn thành khóa: Kiểm tra tổng quát ≥ 7.0/10đ</span>
                    </span>
                  )}
                </div>

                <h1 className="font-sans text-[22px] sm:text-[28px] font-bold text-[#18181B] leading-snug">
                  {selectedCourse.vietnameseTitle}
                </h1>

                <p className="text-[16px] sm:text-[17px] text-slate-700 leading-relaxed max-w-4xl">
                  {selectedCourse.description}
                </p>
              </div>
            </div>

            {/* Thanh tiến độ % & Trạng thái Bài Kiểm Tra Tổng Quát */}
            <div className="pt-4 border-t border-[#EFE7D6] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
              <div className="flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13.5px] font-bold">
                  <span className="text-slate-700">
                    Đã học <strong className="text-[#18181B]">{completedCount}/{sortedLessons.length}</strong> bài ·{' '}
                    {isFinalExamPassed ? (
                      <span className="text-emerald-700">
                        Bài kiểm tra tổng quát: ĐẠT ({examRecord.bestScore}/10đ)
                      </span>
                    ) : (
                      <span className="text-red-700">
                        Bài kiểm tra tổng quát:{' '}
                        {examRecord.lastScore !== null
                          ? `Chưa đạt (${examRecord.lastScore}/10đ · Cần ≥ 7.0đ)`
                          : 'Chưa hoàn thành (Cần đạt ≥ 7.0đ để hoàn thành khóa học)'}
                      </span>
                    )}
                  </span>
                  <span className="font-mono font-black text-[15px] text-[#C85A43] tabular-nums">
                    {progressPercent}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={progressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Đã học ${progressPercent}%`}
                  className="w-full bg-[#E8DFCE] rounded-full h-3 overflow-hidden"
                >
                  <div
                    className={`h-3 rounded-full transition-all duration-500 ${
                      isCourseOfficiallyCompleted
                        ? 'bg-gradient-to-r from-emerald-600 to-emerald-500'
                        : 'bg-gradient-to-r from-[#C85A43] to-amber-500'
                    }`}
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveCourseTag('final-exam')}
                className={`px-4 py-2.5 min-h-[44px] rounded-2xl font-bold text-[13.5px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer shrink-0 shadow-2xs ${
                  isFinalExamPassed
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-[#18181B] hover:bg-red-700 text-white'
                }`}
              >
                <Award className="w-4 h-4 text-amber-300" />
                <span>
                  {isFinalExamPassed
                    ? `Xem kết quả thi (${examRecord.bestScore}/10đ)`
                    : 'Thi kiểm tra tổng quát (≥ 7đ)'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* ================================================================= */}
        {/* BỐ CỤC CHÍNH: BÊN TRÁI LÀ 4 TAG (GIÁO TRÌNH, TỪ VỰNG, GHI CHÚ, THI) */}
        {/* ================================================================= */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* CỘT TRÁI: 4 TAG ĐIỀU HƯỚNG */}
          <aside className="lg:col-span-3 space-y-4 lg:sticky lg:top-24">
            <div className="bg-white rounded-3xl border border-[#E8DFCE] p-3 lg:p-4 shadow-2xs space-y-2">
              <div className="hidden lg:block px-2 py-1 text-[12px] font-extrabold uppercase tracking-wider text-slate-400">
                Danh mục khóa học
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-1 gap-2">
                {[
                  {
                    id: 'syllabus' as const,
                    label: 'Giáo trình',
                    subtitle: `${sortedLessons.length} bài học`,
                    icon: BookOpen,
                  },
                  {
                    id: 'vocab' as const,
                    label: 'Từ vựng',
                    subtitle: `${allCourseVocabs.length} từ trọng tâm`,
                    icon: Layers,
                  },
                  {
                    id: 'notes' as const,
                    label: 'Ghi chú',
                    subtitle: `${currentCourseNotes.length} ghi chú`,
                    icon: StickyNote,
                  },
                  {
                    id: 'final-exam' as const,
                    label: 'Kiểm tra tổng quát',
                    subtitle: isFinalExamPassed
                      ? `Đã đạt ${examRecord.bestScore}/10đ ✓`
                      : `Cần ≥ 7.0đ · Còn ${remainingRetakes}/5 lần`,
                    icon: Award,
                  },
                ].map((tag) => {
                  const Icon = tag.icon;
                  const isActive = activeCourseTag === tag.id;
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() => setActiveCourseTag(tag.id)}
                      className={`w-full flex flex-col lg:flex-row items-center lg:justify-between gap-1.5 lg:gap-3 px-2.5 py-2.5 lg:px-4 lg:py-3.5 rounded-2xl text-center lg:text-left transition-all cursor-pointer min-h-[48px] ${
                        isActive
                          ? 'bg-red-600 text-white shadow-sm'
                          : 'bg-[#FAF7F0] text-[#18181B] hover:bg-[#FCECE8] hover:text-red-700 border border-[#E8DFCE]'
                      }`}
                    >
                      <div className="flex flex-col lg:flex-row items-center gap-1.5 lg:gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 lg:w-9 lg:h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-white text-red-600 border border-[#E8DFCE]'
                          }`}
                        >
                          <Icon className="w-4 h-4 lg:w-5 lg:h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-sans font-bold text-[13px] sm:text-[14px] lg:text-[15.5px] leading-tight truncate">
                            {tag.label}
                          </div>
                          <div
                            className={`hidden lg:block text-[12.5px] font-medium truncate ${
                              isActive ? 'text-rose-100' : 'text-slate-500'
                            }`}
                          >
                            {tag.subtitle}
                          </div>
                        </div>
                      </div>
                      <ChevronRight
                        className={`hidden lg:block w-4 h-4 shrink-0 transition-transform ${
                          isActive ? 'text-white translate-x-0.5' : 'text-slate-400'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mục lục nhanh các bài học trong khóa (Hiển thị trên Desktop để tránh chiếm màn hình Mobile) */}
            <div className="hidden lg:block bg-white rounded-3xl border border-[#E8DFCE] p-4 shadow-2xs space-y-2.5">
              <div className="px-2 text-[12px] font-extrabold uppercase tracking-wider text-slate-400">
                Mục lục bài học ({sortedLessons.length})
              </div>
              <div className="space-y-1.5">
                {sortedLessons.map((lesson) => {
                  const isDone = studentProfile.completedLessonIds.includes(lesson.id);
                  const isCurrentExpanded =
                    activeCourseTag === 'syllabus' && expandedLessonId === lesson.id;
                  return (
                    <button
                      key={lesson.id}
                      type="button"
                      onClick={() => {
                        setActiveCourseTag('syllabus');
                        setExpandedLessonId(lesson.id);
                        setTimeout(() => {
                          document
                            .getElementById(`lesson-card-${lesson.id}`)
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }, 60);
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-xl text-[13.5px] font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isCurrentExpanded
                          ? 'bg-[#FCECE8] text-red-700 font-bold border border-red-200'
                          : 'hover:bg-[#FAF7F0] text-[#18181B]'
                      }`}
                    >
                      <span className="truncate">
                        Bài {lesson.lessonNumber}: {lesson.vietnameseTitle.replace(/^Bài \d+:\s*/i, '')}
                      </span>
                      {isDone ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                          {lesson.durationMinutes}p
                        </span>
                      )}
                    </button>
                  );
                })}

                <div className="pt-2 border-t border-[#EFE7D6]">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCourseTag('final-exam');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-xl text-[13.5px] font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      activeCourseTag === 'final-exam'
                        ? 'bg-red-600 text-white'
                        : isFinalExamPassed
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                        : 'bg-[#FFF5F3] text-red-700 border border-red-200 hover:bg-[#FCECE8]'
                    }`}
                  >
                    <span className="truncate">★ Kiểm tra tổng quát (≥ 7đ)</span>
                    {isFinalExamPassed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <Award className="w-4 h-4 shrink-0" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </aside>

          {/* CỘT PHẢI: NỘI DUNG TƯƠNG ỨNG VỚI TAG ĐANG CHỌN */}
          <div className="lg:col-span-9 space-y-5">
            {/* ============================================================= */}
            {/* TAG 1: GIÁO TRÌNH (DANH SÁCH & NỘI DUNG CHI TIẾT BÀI HỌC)     */}
            {/* ============================================================= */}
            {activeCourseTag === 'syllabus' && (
              <div className="space-y-4">
                <div className="bg-white rounded-3xl border border-[#E8DFCE] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-sans text-[20px] sm:text-[22px] font-bold text-[#18181B]">
                      Giáo trình & Bài học ({sortedLessons.length} bài)
                    </h2>
                    <p className="text-[15px] text-slate-600">
                      Kích vào từng mục bài học để mở các phần Từ vựng, Ngữ pháp, Hội thoại và Ôn tập.
                    </p>
                  </div>
                </div>

                {sortedLessons.map((lesson) => {
                  const isCompleted = studentProfile.completedLessonIds.includes(lesson.id);
                  const isExpanded = expandedLessonId === lesson.id;
                  const activeLessonTab = lessonSectionTabs[lesson.id] || 'vocab';

                  const setActiveLessonTab = (
                    tab: 'vocab' | 'grammar' | 'dialogue' | 'review'
                  ) => {
                    setLessonSectionTabs((prev) => ({ ...prev, [lesson.id]: tab }));
                  };

                  const lessonAnsweredCount = lesson.practiceQuestions.filter(
                    (q) => inlineQuizAnswers[q.id] !== undefined
                  ).length;
                  const lessonCorrectCount = lesson.practiceQuestions.filter(
                    (q) => inlineQuizAnswers[q.id] === q.correctAnswer
                  ).length;

                  const handleResetLessonQuiz = () => {
                    setInlineQuizAnswers((prev) => {
                      const next = { ...prev };
                      lesson.practiceQuestions.forEach((q) => {
                        delete next[q.id];
                      });
                      return next;
                    });
                  };

                  return (
                    <div
                      key={lesson.id}
                      id={`lesson-card-${lesson.id}`}
                      className={`rounded-3xl border-2 transition-all overflow-hidden scroll-mt-24 ${
                        isExpanded
                          ? 'border-[#C85A43] bg-white shadow-sm'
                          : isCompleted
                          ? 'border-red-300 bg-[#FFFDFB] hover:border-[#C85A43]'
                          : 'border-[#E8DFCE] bg-white hover:border-[#C85A43]/70'
                      }`}
                    >
                      {/* Lesson Header Card — click anywhere to toggle */}
                      <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setExpandedLessonId(isExpanded ? null : lesson.id)
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setExpandedLessonId(isExpanded ? null : lesson.id);
                          }
                        }}
                        className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C85A43]/40"
                      >
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="px-3 py-1 rounded-xl bg-[#FCECE8] text-red-700 font-extrabold text-[13px]">
                              Bài {lesson.lessonNumber}
                            </span>
                            {isCompleted ? (
                              <span className="inline-flex items-center gap-1 text-[13px] font-extrabold text-emerald-700 bg-emerald-50 px-3 py-1 rounded-xl border border-emerald-200">
                                <CheckCircle2 className="w-4 h-4" />
                                <span>Đã hoàn thành</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-slate-500">
                                <Clock className="w-4 h-4" />
                                <span>{lesson.durationMinutes} phút</span>
                              </span>
                            )}
                            <span className="text-[12.5px] font-semibold text-slate-500 tabular-nums">
                              · {lesson.vocabulary.length} từ vựng · {lesson.grammar.length} ngữ pháp
                            </span>
                          </div>

                          <h3 className="font-sans font-bold text-[20px] sm:text-[22px] text-[#18181B] leading-snug break-words">
                            {lesson.title}
                          </h3>
                          <div className="text-[16px] font-bold text-red-700 break-words">
                            {lesson.vietnameseTitle}
                          </div>
                          <p className="text-[15px] text-slate-600 leading-relaxed break-words">
                            {lesson.description}
                          </p>
                        </div>

                        <div className="flex flex-wrap sm:flex-col items-stretch sm:items-end justify-between gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenLesson(lesson);
                            }}
                            className="px-5 py-2.5 min-h-[44px] rounded-2xl bg-red-600 hover:bg-red-700 text-white font-bold text-[14px] flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <span>Vào bài học</span>
                            <ChevronRight className="w-4 h-4" />
                          </button>

                          <span className="px-4 py-2 min-h-[40px] rounded-xl bg-[#FAF7F0] text-[#18181B] font-bold text-[13px] border border-[#E8DFCE] flex items-center justify-center gap-1.5 whitespace-nowrap">
                            <span>{isExpanded ? 'Thu gọn' : 'Mở nội dung'}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4 text-[#C85A43]" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-slate-500" />
                            )}
                          </span>
                        </div>
                      </div>

                      {/* Expanded Lesson Content with 4 Tabs: Từ vựng, Ngữ pháp, Hội thoại, Ôn tập */}
                      {isExpanded && (
                        <div className="border-t border-[#E8DFCE] bg-[#FDFBF7] p-5 sm:p-6 space-y-5">
                          {/* 4 Section Tabs */}
                          <div
                            role="tablist"
                            aria-label={`Các phần của Bài ${lesson.lessonNumber}`}
                            className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 p-1.5 bg-[#F5EFEB] rounded-2xl border border-[#E8DFCE]"
                          >
                            {[
                              {
                                id: 'vocab' as const,
                                label: 'Từ vựng',
                                count: lesson.vocabulary.length,
                                icon: BookOpen,
                              },
                              {
                                id: 'grammar' as const,
                                label: 'Ngữ pháp',
                                count: lesson.grammar.length,
                                icon: FileText,
                              },
                              {
                                id: 'dialogue' as const,
                                label: 'Hội thoại',
                                count: lesson.dialogue.length,
                                icon: MessageCircle,
                              },
                              {
                                id: 'review' as const,
                                label: 'Ôn tập',
                                count: lesson.practiceQuestions.length,
                                icon: HelpCircle,
                              },
                            ].map((tab) => {
                              const TabIcon = tab.icon;
                              const isTabActive = activeLessonTab === tab.id;
                              return (
                                <button
                                  key={tab.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={isTabActive}
                                  onClick={() => setActiveLessonTab(tab.id)}
                                  className={`flex items-center justify-center sm:justify-start gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-[14px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                                    isTabActive
                                      ? 'bg-[#C85A43] text-white shadow-xs'
                                      : 'text-[#18181B] hover:bg-white hover:text-[#C85A43]'
                                  }`}
                                >
                                  <TabIcon className="w-4 h-4 shrink-0" />
                                  <span>{tab.label}</span>
                                  <span
                                    className={`px-2 py-0.5 rounded-lg text-[12px] font-extrabold tabular-nums ${
                                      isTabActive
                                        ? 'bg-white/20 text-white'
                                        : 'bg-white text-slate-600 border border-[#E8DFCE]'
                                    }`}
                                  >
                                    {tab.count}
                                  </span>
                                </button>
                              );
                            })}
                          </div>

                          {/* TAB 1: TỪ VỰNG */}
                          {activeLessonTab === 'vocab' && (
                            <div role="tabpanel" className="space-y-4">
                              {lesson.vocabulary.length === 0 ? (
                                <div className="bg-white rounded-2xl border border-dashed border-[#D6CBB3] p-8 text-center space-y-1.5">
                                  <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
                                  <p className="font-bold text-[16px] text-[#18181B]">
                                    Chưa có từ vựng cho bài học này
                                  </p>
                                </div>
                              ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                  {lesson.vocabulary.map((vocab, vIdx) => {
                                    const isMastered = studentProfile.masteredVocabIds.includes(
                                      vocab.id
                                    );
                                    return (
                                      <div
                                        key={vocab.id}
                                        className={`rounded-2xl border-2 p-4 sm:p-5 transition-all flex flex-col justify-between ${
                                          isMastered
                                            ? 'border-emerald-400 bg-[#ECFDF5]'
                                            : 'bg-white border-[#E8DFCE] hover:border-[#C85A43]/60'
                                        }`}
                                      >
                                        <div>
                                          <div className="flex items-start justify-between gap-3 mb-3">
                                            <div className="space-y-1.5 min-w-0">
                                              <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="px-2 py-0.5 rounded-lg bg-[#18181B] text-amber-300 font-mono text-[12px] font-bold">
                                                  #{String(vIdx + 1).padStart(2, '0')}
                                                </span>
                                                <span className="text-[12.5px] font-bold text-[#18181B] bg-[#FAF7F0] border border-[#E8DFCE] px-2.5 py-0.5 rounded-lg">
                                                  Hán Việt: {vocab.sinoVietnamese || '-'}
                                                </span>
                                              </div>

                                              <div className="flex items-baseline gap-2.5 flex-wrap pt-0.5">
                                                <h4 className="font-serif text-[30px] font-black text-[#18181B] leading-none">
                                                  {vocab.word}
                                                </h4>
                                                {showPinyin && (
                                                  <span className="text-[16.5px] font-bold font-mono text-red-600">
                                                    {vocab.pinyin}
                                                  </span>
                                                )}
                                              </div>
                                            </div>

                                            <button
                                              type="button"
                                              onClick={() =>
                                                handlePlayAudio(
                                                  vocab.word,
                                                  `syl-v-${lesson.id}-${vocab.id}`
                                                )
                                              }
                                              className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                                                playingAudioId ===
                                                `syl-v-${lesson.id}-${vocab.id}`
                                                  ? 'bg-red-600 text-white border-red-600 scale-105'
                                                  : 'bg-[#FFF5F3] text-red-700 border-red-200 hover:bg-red-600 hover:text-white'
                                              }`}
                                              title="Nghe phát âm"
                                              aria-label={`Nghe phát âm ${vocab.word}`}
                                            >
                                              <Volume2 className="w-5 h-5" />
                                            </button>
                                          </div>

                                          <div className="mb-3">
                                            <VocabIllustration vocab={vocab} compact />
                                          </div>

                                          <div className="text-[16px] font-extrabold text-[#18181B] mb-3 bg-[#FEFCE8] p-3 rounded-xl border border-amber-200/80">
                                            <span className="text-[11px] font-bold text-amber-800 uppercase tracking-wider block">
                                              Nghĩa tiếng Việt
                                            </span>
                                            {vocab.meaning}
                                          </div>

                                          <div className="bg-[#FDFBF6] rounded-xl p-3 border border-[#E8DFCE] space-y-1">
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="font-serif font-bold text-[16.5px] text-[#18181B] break-words">
                                                {vocab.exampleSentence}
                                              </span>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handlePlayAudio(
                                                    vocab.exampleSentence,
                                                    `syl-vex-${lesson.id}-${vocab.id}`
                                                  )
                                                }
                                                className="text-red-600 hover:bg-[#FFF5F3] p-2 rounded-lg transition-colors cursor-pointer shrink-0"
                                                title="Nghe câu ví dụ"
                                                aria-label="Nghe câu ví dụ"
                                              >
                                                <Volume2 className="w-4 h-4" />
                                              </button>
                                            </div>
                                            {showPinyin && (
                                              <p className="text-[13.5px] font-mono text-red-700 font-semibold">
                                                {vocab.examplePinyin}
                                              </p>
                                            )}
                                            <p className="text-[14px] text-slate-700 font-medium">
                                              {vocab.exampleMeaning}
                                            </p>
                                          </div>
                                        </div>

                                        <div className="flex items-center justify-end pt-3 mt-3 border-t border-[#EFE7D6]">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              isMastered
                                                ? markVocabLearning(vocab.id)
                                                : markVocabMastered(vocab.id)
                                            }
                                            className={`flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl text-[13px] font-bold transition-colors cursor-pointer ${
                                              isMastered
                                                ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                                : 'bg-[#FAF7F0] text-[#18181B] border border-[#E8DFCE] hover:border-red-500'
                                            }`}
                                          >
                                            <BookmarkCheck className="w-4 h-4 text-emerald-600" />
                                            <span>{isMastered ? 'Đã thuộc' : 'Đánh dấu thuộc'}</span>
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          {/* TAB 2: NGỮ PHÁP */}
                          {activeLessonTab === 'grammar' && (
                            <div role="tabpanel" className="space-y-4">
                              {lesson.grammar.length === 0 ? (
                                <div className="bg-white rounded-2xl border border-dashed border-[#D6CBB3] p-8 text-center space-y-1.5">
                                  <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                                  <p className="font-bold text-[16px] text-[#18181B]">
                                    Chưa có điểm ngữ pháp cho bài học này
                                  </p>
                                </div>
                              ) : (
                                <div className="grid grid-cols-1 gap-4">
                                  {lesson.grammar.map((g, gIdx) => (
                                    <div
                                      key={g.id}
                                      className="bg-white rounded-2xl border border-[#E8DFCE] p-5 space-y-3"
                                    >
                                      <div className="flex items-center gap-2.5">
                                        <span className="w-7 h-7 rounded-lg bg-[#C85A43] text-white font-black text-[13px] flex items-center justify-center shrink-0">
                                          {gIdx + 1}
                                        </span>
                                        <h4 className="font-sans font-bold text-[17px] text-[#18181B]">
                                          {g.title}
                                        </h4>
                                      </div>

                                      <div className="bg-[#FEFCE8] rounded-xl p-3.5 border border-amber-300/70">
                                        <span className="text-[12px] font-bold uppercase tracking-wider text-amber-800 block">
                                          Cấu trúc
                                        </span>
                                        <p className="font-mono font-bold text-[16px] text-[#18181B]">
                                          {g.structure}
                                        </p>
                                      </div>

                                      <p className="text-[15.5px] text-slate-700 leading-relaxed whitespace-pre-line">
                                        {g.explanation}
                                      </p>

                                      <div className="space-y-2 pt-1">
                                        {g.examples.map((ex, exIdx) => (
                                          <div
                                            key={exIdx}
                                            className="bg-[#FAF7F0] rounded-xl p-3.5 border border-[#E8DFCE] flex items-center justify-between gap-3"
                                          >
                                            <div className="min-w-0">
                                              <p className="font-serif font-bold text-[18px] text-[#18181B] break-words">
                                                {ex.hanzi}
                                              </p>
                                              {showPinyin && (
                                                <p className="font-mono text-[14px] text-red-700 font-semibold">
                                                  {ex.pinyin}
                                                </p>
                                              )}
                                              <p className="text-[15px] text-slate-700">
                                                ➔ {ex.translation}
                                              </p>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handlePlayAudio(
                                                  ex.hanzi,
                                                  `syl-gram-${lesson.id}-${gIdx}-${exIdx}`
                                                )
                                              }
                                              className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                                                playingAudioId ===
                                                `syl-gram-${lesson.id}-${gIdx}-${exIdx}`
                                                  ? 'bg-red-600 text-white border-red-600'
                                                  : 'bg-white border-[#E8DFCE] text-red-600 hover:bg-red-600 hover:text-white'
                                              }`}
                                              title="Nghe phát âm ví dụ"
                                              aria-label="Nghe phát âm ví dụ"
                                            >
                                              <Volume2 className="w-5 h-5" />
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {/* TAB 3: HỘI THOẠI */}
                          {activeLessonTab === 'dialogue' && (
                            <div role="tabpanel" className="space-y-3">
                              {lesson.dialogue.length === 0 ? (
                                <div className="bg-white rounded-2xl border border-dashed border-[#D6CBB3] p-8 text-center space-y-1.5">
                                  <MessageCircle className="w-8 h-8 text-slate-400 mx-auto" />
                                  <p className="font-bold text-[16px] text-[#18181B]">
                                    Chưa có hội thoại cho bài học này
                                  </p>
                                </div>
                              ) : (
                                <div className="bg-white rounded-2xl border border-[#E8DFCE] divide-y divide-[#F0E9D8] overflow-hidden">
                                  {lesson.dialogue.map((line) => (
                                    <div
                                      key={line.id}
                                      className="p-4 flex items-start justify-between gap-3 hover:bg-[#FAF7F0] transition-colors"
                                    >
                                      <div className="space-y-1 min-w-0">
                                        <span className="inline-block px-2.5 py-0.5 rounded-lg bg-[#FCECE8] text-red-700 font-bold text-[12px]">
                                          {line.speaker}
                                        </span>
                                        <p className="font-serif font-bold text-[19px] text-[#18181B] break-words">
                                          {line.chinese}
                                        </p>
                                        {showPinyin && (
                                          <p className="font-mono text-[14px] text-red-600 font-semibold">
                                            {line.pinyin}
                                          </p>
                                        )}
                                        <p className="text-[15px] text-slate-700">
                                          {line.vietnamese}
                                        </p>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          handlePlayAudio(line.chinese, `syl-dlg-${line.id}`)
                                        }
                                        className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                                          playingAudioId === `syl-dlg-${line.id}`
                                            ? 'bg-red-600 text-white border-red-600'
                                            : 'bg-[#FAF7F0] text-red-600 border-[#E8DFCE] hover:bg-red-600 hover:text-white'
                                        }`}
                                        title="Nghe câu thoại"
                                        aria-label="Nghe câu thoại"
                                      >
                                        <Volume2 className="w-5 h-5" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {/* TAB 4: ÔN TẬP */}
                          {activeLessonTab === 'review' && (
                            <div role="tabpanel" className="space-y-4">
                              {lesson.practiceQuestions.length === 0 ? (
                                <div className="bg-white rounded-2xl border border-dashed border-[#D6CBB3] p-8 text-center space-y-1.5">
                                  <HelpCircle className="w-8 h-8 text-slate-400 mx-auto" />
                                  <p className="font-bold text-[16px] text-[#18181B]">
                                    Chưa có câu hỏi ôn tập cho bài học này
                                  </p>
                                </div>
                              ) : (
                                <>
                                  {lessonAnsweredCount > 0 && (
                                    <div className="bg-white rounded-2xl border border-[#E8DFCE] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                                      <div className="text-[14px] font-bold text-[#18181B] tabular-nums">
                                        Đã trả lời{' '}
                                        <span className="text-[#C85A43]">
                                          {lessonAnsweredCount}/{lesson.practiceQuestions.length}
                                        </span>{' '}
                                        câu · Đúng{' '}
                                        <span className="text-emerald-700">
                                          {lessonCorrectCount}
                                        </span>{' '}
                                        câu
                                      </div>
                                      <button
                                        type="button"
                                        onClick={handleResetLessonQuiz}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FAF7F0] hover:bg-[#FCECE8] text-[#18181B] hover:text-[#C85A43] border border-[#E8DFCE] text-[13px] font-bold transition-colors cursor-pointer"
                                      >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                        <span>Làm lại</span>
                                      </button>
                                    </div>
                                  )}

                                  <div className="space-y-3">
                                    {lesson.practiceQuestions.map((q, qIdx) => {
                                      const selected = inlineQuizAnswers[q.id];
                                      const isAnswered = selected !== undefined;
                                      const isCorrect = selected === q.correctAnswer;

                                      return (
                                        <div
                                          key={q.id}
                                          className="bg-white rounded-2xl border border-[#E8DFCE] p-5 space-y-3"
                                        >
                                          <p className="font-sans font-bold text-[16px] text-[#18181B] break-words">
                                            Câu {qIdx + 1}: {q.question}
                                          </p>
                                          {q.pinyin && showPinyin && (
                                            <p className="text-[14px] font-mono text-red-600 font-semibold">
                                              {q.pinyin}
                                            </p>
                                          )}
                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                            {q.options.map((opt, optIdx) => {
                                              const isThisSelected = selected === optIdx;
                                              const isThisCorrect = optIdx === q.correctAnswer;
                                              let btnClass =
                                                'border-[#E8DFCE] bg-[#FAF7F0] text-[#18181B] hover:border-[#C85A43]';
                                              if (isAnswered) {
                                                if (isThisCorrect) {
                                                  btnClass =
                                                    'border-emerald-500 bg-emerald-50 text-emerald-900 font-bold';
                                                } else if (isThisSelected) {
                                                  btnClass =
                                                    'border-red-500 bg-red-50 text-red-900 font-bold';
                                                }
                                              }
                                              return (
                                                <button
                                                  key={optIdx}
                                                  type="button"
                                                  disabled={isAnswered}
                                                  onClick={() =>
                                                    setInlineQuizAnswers((prev) => ({
                                                      ...prev,
                                                      [q.id]: optIdx,
                                                    }))
                                                  }
                                                  className={`p-3 min-h-[44px] rounded-xl border text-left text-[14.5px] flex items-center justify-between gap-2 transition-all cursor-pointer disabled:cursor-default ${btnClass}`}
                                                >
                                                  <span className="break-words">{opt}</span>
                                                  {isAnswered && isThisCorrect && (
                                                    <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                                                  )}
                                                  {isAnswered && isThisSelected && !isThisCorrect && (
                                                    <X className="w-4 h-4 text-red-600 shrink-0" />
                                                  )}
                                                </button>
                                              );
                                            })}
                                          </div>
                                          {isAnswered && (
                                            <div
                                              className={`p-3 rounded-xl text-[14px] border ${
                                                isCorrect
                                                  ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                                                  : 'bg-amber-50 text-amber-950 border-amber-200'
                                              }`}
                                            >
                                              <strong>
                                                {isCorrect ? '✓ Chính xác: ' : '✗ Giải thích: '}
                                              </strong>
                                              {q.explanation}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Card Chốt Khóa Học: Bài Kiểm Tra Tổng Quát Khóa Học */}
                <div
                  className={`rounded-3xl border-2 p-6 sm:p-7 transition-all ${
                    isFinalExamPassed
                      ? 'bg-[#ECFDF5] border-emerald-400 shadow-xs'
                      : 'bg-gradient-to-br from-[#FFF8F6] via-white to-[#FEFCE8] border-[#C85A43]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-3 py-1 rounded-xl bg-red-600 text-white font-extrabold text-[12.5px] uppercase tracking-wider">
                          Chốt khóa học · Bắt buộc
                        </span>
                        <span className="px-3 py-1 rounded-xl bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[12.5px]">
                          Điều kiện hoàn thành: Đạt ≥ 7.0/10 điểm
                        </span>
                        <span className="px-3 py-1 rounded-xl bg-white text-slate-700 border border-[#E8DFCE] font-bold text-[12.5px]">
                          Còn {remainingRetakes}/{MAX_RETAKES} lần làm lại (Đảo câu hỏi)
                        </span>
                      </div>

                      <h3 className="font-sans text-[20px] sm:text-[23px] font-bold text-[#18181B]">
                        Bài Kiểm Tra Tổng Quát Khóa Học ({selectedCourse.level})
                      </h3>

                      <p className="text-[15px] text-slate-700 leading-relaxed">
                        {isFinalExamPassed
                          ? `Chúc mừng bạn đã vượt qua Bài kiểm tra tổng quát với số điểm cao nhất ${examRecord.bestScore}/10 điểm và chính thức hoàn thành khóa học!`
                          : 'Bạn cần hoàn thành Bài kiểm tra tổng quát khóa học với điểm số từ 7.0/10 điểm trở lên để được công nhận hoàn thành khóa học. Nếu chưa đạt 7.0đ, khóa học chưa được tính là hoàn thành. Bạn có tối đa 5 lần làm lại và mỗi lần làm lại câu hỏi sẽ tự động đảo ngẫu nhiên.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveCourseTag('final-exam');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className={`px-6 py-3.5 min-h-[48px] rounded-2xl font-extrabold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer shrink-0 shadow-sm ${
                        isFinalExamPassed
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-red-600 hover:bg-red-700 text-white'
                      }`}
                    >
                      <Award className="w-5 h-5" />
                      <span>
                        {isFinalExamPassed
                          ? `Xem bài thi (${examRecord.bestScore}/10đ)`
                          : 'Làm bài kiểm tra tổng quát'}
                      </span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================= */}
            {/* TAG 2: TỪ VỰNG CỦA KHÓA HỌC                                   */}
            {/* ============================================================= */}
            {activeCourseTag === 'vocab' && (
              <div className="space-y-5">
                <div className="bg-white rounded-3xl border border-[#E8DFCE] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-sans text-[20px] sm:text-[22px] font-bold text-[#18181B]">
                        Từ vựng khóa học ({filteredCourseVocabs.length} từ)
                      </h2>
                      <p className="text-[15px] text-slate-600">
                        Tất cả từ vựng có hình ảnh minh họa thực tế, phát âm chuẩn và câu ví dụ ngữ cảnh.
                      </p>
                    </div>
                  </div>

                  {/* Filter by lesson & search */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={vocabSearchQuery}
                        onChange={(e) => setVocabSearchQuery(e.target.value)}
                        placeholder="Tìm chữ Hán, Pinyin, Hán Việt hoặc nghĩa..."
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E8DFCE] bg-[#FAF7F0] text-[14.5px] focus:outline-none focus:bg-white focus:border-red-600"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedLessonFilter('ALL')}
                        className={`px-3.5 py-2 rounded-xl text-[13px] font-bold transition-colors cursor-pointer ${
                          selectedLessonFilter === 'ALL'
                            ? 'bg-red-600 text-white'
                            : 'bg-[#FAF7F0] text-[#18181B] border border-[#E8DFCE] hover:bg-white'
                        }`}
                      >
                        Tất cả bài
                      </button>
                      {sortedLessons.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => setSelectedLessonFilter(l.id)}
                          className={`px-3.5 py-2 rounded-xl text-[13px] font-bold transition-colors cursor-pointer ${
                            selectedLessonFilter === l.id
                              ? 'bg-red-600 text-white'
                              : 'bg-[#FAF7F0] text-[#18181B] border border-[#E8DFCE] hover:bg-white'
                          }`}
                        >
                          Bài {l.lessonNumber}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {filteredCourseVocabs.length === 0 ? (
                  <div className="bg-white rounded-3xl border border-dashed border-[#D6CBB3] p-10 text-center space-y-2">
                    <Layers className="w-10 h-10 text-slate-400 mx-auto" />
                    <p className="font-bold text-[17px] text-[#18181B]">
                      Không tìm thấy từ vựng phù hợp
                    </p>
                    <p className="text-[14.5px] text-slate-500">
                      Hãy thử từ khóa khác hoặc chọn &ldquo;Tất cả bài&rdquo;.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredCourseVocabs.map(({ vocab, lessonTitle }, idx) => {
                      const isMastered = studentProfile.masteredVocabIds.includes(vocab.id);

                      return (
                        <div
                          key={vocab.id}
                          className={`rounded-3xl border-2 p-5 transition-all flex flex-col justify-between ${
                            isMastered
                              ? 'border-emerald-400 bg-[#ECFDF5]'
                              : 'bg-white border-[#E8DFCE] hover:border-red-300'
                          }`}
                        >
                          <div>
                            <div className="flex items-start justify-between gap-3 mb-3">
                              <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="px-2.5 py-0.5 rounded-lg bg-[#18181B] text-amber-300 font-mono text-[12px] font-bold">
                                    #{String(idx + 1).padStart(2, '0')}
                                  </span>
                                  <span className="text-[12.5px] font-bold text-[#18181B] bg-[#FAF7F0] border border-[#E8DFCE] px-2.5 py-0.5 rounded-lg">
                                    Hán Việt: {vocab.sinoVietnamese || '-'}
                                  </span>
                                </div>

                                <div className="flex items-baseline gap-3 flex-wrap pt-1">
                                  <h3 className="font-serif text-[34px] font-black text-[#18181B] leading-none">
                                    {vocab.word}
                                  </h3>
                                  {showPinyin && (
                                    <span className="text-[18px] font-bold font-mono text-red-600">
                                      {vocab.pinyin}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => handlePlayAudio(vocab.word, `cv-${vocab.id}`)}
                                className={`p-3 rounded-2xl border transition-all cursor-pointer shrink-0 ${
                                  playingAudioId === `cv-${vocab.id}`
                                    ? 'bg-red-600 text-white border-red-600 scale-105'
                                    : 'bg-[#FFF5F3] text-red-700 border-red-200 hover:bg-red-600 hover:text-white'
                                }`}
                                title="Nghe phát âm"
                              >
                                <Volume2 className="w-5 h-5" />
                              </button>
                            </div>

                            <div className="mb-3">
                              <VocabIllustration vocab={vocab} compact />
                            </div>

                            <div className="text-[17px] font-extrabold text-[#18181B] mb-3 bg-[#FEFCE8] p-3.5 rounded-2xl border border-amber-200/80">
                              <span className="text-[11.5px] font-bold text-amber-800 uppercase tracking-wider block">
                                Nghĩa tiếng Việt
                              </span>
                              {vocab.meaning}
                            </div>

                            <div className="bg-[#FDFBF6] rounded-2xl p-3.5 border border-[#E8DFCE] space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-serif font-bold text-[17px] text-[#18181B]">
                                  {vocab.exampleSentence}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handlePlayAudio(
                                      vocab.exampleSentence,
                                      `cv-ex-${vocab.id}`
                                    )
                                  }
                                  className="text-red-600 hover:bg-[#FFF5F3] p-1.5 rounded-xl transition-colors cursor-pointer shrink-0"
                                  title="Nghe câu ví dụ"
                                >
                                  <Volume2 className="w-4 h-4" />
                                </button>
                              </div>
                              {showPinyin && (
                                <p className="text-[13.5px] font-mono text-red-700 font-semibold">
                                  {vocab.examplePinyin}
                                </p>
                              )}
                              <p className="text-[14.5px] text-slate-700 font-medium">
                                {vocab.exampleMeaning}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-3.5 mt-3.5 border-t border-[#EFE7D6] gap-2">
                            <span className="text-[12px] font-semibold text-slate-500 truncate">
                              {lessonTitle}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                isMastered
                                  ? markVocabLearning(vocab.id)
                                  : markVocabMastered(vocab.id)
                              }
                              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[13px] font-bold transition-colors cursor-pointer shrink-0 ${
                                isMastered
                                  ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                  : 'bg-[#FAF7F0] text-[#18181B] border border-[#E8DFCE] hover:border-red-500'
                              }`}
                            >
                              <BookmarkCheck className="w-4 h-4 text-emerald-600" />
                              <span>{isMastered ? 'Đã thuộc' : 'Đánh dấu thuộc'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ============================================================= */}
            {/* TAG 3: GHI CHÚ KHÓA HỌC                                       */}
            {/* ============================================================= */}
            {activeCourseTag === 'notes' && (
              <div className="space-y-5">
                {/* Form Tạo Ghi Chú Mới */}
                <form
                  onSubmit={handleAddNote}
                  className="bg-white rounded-3xl border border-[#E8DFCE] p-5 sm:p-6 shadow-2xs space-y-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="font-sans text-[20px] sm:text-[22px] font-bold text-[#18181B]">
                        Sổ tay Ghi chú Khóa học ({selectedCourse.level})
                      </h2>
                      <p className="text-[14.5px] text-slate-600">
                        Lưu lại các cấu trúc ngữ pháp, từ vựng dễ nhầm lẫn hoặc mẹo nhớ chữ Hán của riêng bạn.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-4">
                      <label className="block text-[12.5px] font-bold text-slate-600 mb-1">
                        Thuộc bài học
                      </label>
                      <select
                        value={newNoteLesson}
                        onChange={(e) => setNewNoteLesson(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFCE] bg-[#FAF7F0] text-[14px] font-semibold text-[#18181B] focus:outline-none focus:border-red-600"
                      >
                        <option value="Ghi chú chung">Ghi chú chung cả khóa</option>
                        {sortedLessons.map((l) => (
                          <option key={l.id} value={l.vietnameseTitle}>
                            {l.vietnameseTitle}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-8">
                      <label className="block text-[12.5px] font-bold text-slate-600 mb-1">
                        Tiêu đề ghi chú
                      </label>
                      <input
                        type="text"
                        value={newNoteTitle}
                        onChange={(e) => setNewNoteTitle(e.target.value)}
                        placeholder="Ví dụ: Phân biệt 二 (èr) và 两 (liǎng)..."
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFCE] bg-[#FAF7F0] text-[14px] focus:outline-none focus:bg-white focus:border-red-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[12.5px] font-bold text-slate-600 mb-1">
                      Nội dung chi tiết
                    </label>
                    <textarea
                      rows={3}
                      value={newNoteContent}
                      onChange={(e) => setNewNoteContent(e.target.value)}
                      placeholder="Nhập nội dung ghi chú, ví dụ câu tiếng Trung hoặc lưu ý phát âm..."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFCE] bg-[#FAF7F0] text-[14.5px] focus:outline-none focus:bg-white focus:border-red-600"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-[14px] inline-flex items-center gap-2 transition-colors cursor-pointer shadow-2xs"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Lưu ghi chú</span>
                    </button>
                  </div>
                </form>

                {/* Danh sách Ghi Chú Đã Lưu */}
                {currentCourseNotes.length === 0 ? (
                  <div className="bg-white rounded-3xl border border-dashed border-[#D6CBB3] p-10 text-center space-y-2">
                    <StickyNote className="w-10 h-10 text-slate-400 mx-auto" />
                    <p className="font-bold text-[17px] text-[#18181B]">
                      Chưa có ghi chú nào cho khóa {selectedCourse.level}
                    </p>
                    <p className="text-[14.5px] text-slate-500">
                      Hãy viết ghi chú đầu tiên ở khung phía trên để lưu lại kiến thức quan trọng.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {currentCourseNotes.map((note) => (
                      <div
                        key={note.id}
                        className={`rounded-3xl border p-5 sm:p-6 transition-all space-y-2.5 ${
                          note.isPinned
                            ? 'bg-[#FFFDF5] border-amber-300 shadow-2xs'
                            : 'bg-white border-[#E8DFCE]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2.5 py-0.5 rounded-lg bg-[#FCECE8] text-red-700 font-bold text-[12px]">
                                {note.lessonTitle}
                              </span>
                              <span className="text-[12px] text-slate-400 font-medium">
                                {note.createdAt}
                              </span>
                              {note.isPinned && (
                                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-bold text-[11px]">
                                  ★ Đã ghim
                                </span>
                              )}
                            </div>
                            <h3 className="font-sans font-bold text-[18px] text-[#18181B]">
                              {note.title}
                            </h3>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleTogglePinNote(note.id)}
                              title={note.isPinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                                note.isPinned
                                  ? 'bg-amber-100 border-amber-300 text-amber-800'
                                  : 'bg-[#FAF7F0] border-[#E8DFCE] text-slate-500 hover:text-[#18181B]'
                              }`}
                            >
                              <Pin className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteNote(note.id)}
                              title="Xóa ghi chú"
                              className="p-2 rounded-xl bg-[#FAF7F0] border border-[#E8DFCE] text-slate-500 hover:text-red-600 hover:border-red-300 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <p className="text-[15.5px] text-slate-700 leading-relaxed whitespace-pre-line">
                          {note.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ============================================================= */}
            {/* TAG 4: BÀI KIỂM TRA TỔNG QUÁT KHÓA HỌC                        */}
            {/* ============================================================= */}
            {activeCourseTag === 'final-exam' && (
              <div className="space-y-5 relative">
                {/* Hiệu ứng đóng dấu ĐÃ HOÀN THÀNH KHÓA HỌC khi vừa đạt >= 7.0đ */}
                {showExamPassOverlay && (
                  <div
                    role="dialog"
                    aria-label="Hiệu ứng đóng dấu hoàn thành khóa học"
                    onClick={() => setShowExamPassOverlay(false)}
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4 animate-fade-in cursor-pointer"
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="relative bg-[#FDFBF7] border-2 border-[#D62828]/40 rounded-3xl p-6 sm:p-8 shadow-2xl max-w-md w-full text-center space-y-4 cursor-default"
                    >
                      <div className="text-[12px] font-extrabold uppercase tracking-widest text-[#C85A43]">
                        Chứng Nhận Vượt Qua Kiểm Tra Tổng Quát
                      </div>
                      <h3 className="font-sans text-[21px] sm:text-[23px] font-bold text-[#18181B] leading-snug">
                        {selectedCourse.vietnameseTitle}
                      </h3>
                      <div className="py-2 flex justify-center">
                        <CompletionSealStamp
                          label="HOÀN THÀNH KHÓA HỌC"
                          subLabel={`ĐẠT ${currentExamScore10}/10 ĐIỂM · ${selectedCourse.level}`}
                          surface="light"
                          autoStamp={true}
                        />
                      </div>
                      <p className="text-[14.5px] text-slate-600">
                        Chúc mừng bạn đã đạt <strong>{currentExamScore10}/10 điểm</strong> (≥ 7.0đ) trong Bài kiểm tra tổng quát và chính thức hoàn thành khóa học!
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowExamPassOverlay(false)}
                        className="w-full py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-bold text-[15px] transition-colors cursor-pointer"
                      >
                        Xem chi tiết bài làm
                      </button>
                    </div>
                  </div>
                )}

                {/* Header Quy chế Bài Kiểm Tra Tổng Quát Khóa Học */}
                <div className="bg-white rounded-3xl border border-[#E8DFCE] p-6 sm:p-7 shadow-2xs space-y-5">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-3 py-1 rounded-xl bg-red-600 text-white font-extrabold text-[12.5px] uppercase tracking-wider">
                          Bài Kiểm Tra Tổng Quát · {selectedCourse.level}
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#FAF7F0] text-[#18181B] border border-[#E8DFCE] font-bold text-[12.5px]">
                          <Shuffle className="w-3.5 h-3.5 text-red-600" />
                          <span>Đề đảo ngẫu nhiên #{examShuffleGeneration}</span>
                        </span>
                        {isFinalExamPassed ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold text-[12.5px]">
                            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                            <span>Đã hoàn thành khóa học (Điểm cao nhất: {examRecord.bestScore}/10đ)</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[12.5px]">
                            <Lock className="w-3.5 h-3.5 text-amber-800" />
                            <span>Chưa hoàn thành khóa học (Cần đạt ≥ 7.0/10đ)</span>
                          </span>
                        )}
                      </div>

                      <h2 className="font-sans text-[21px] sm:text-[25px] font-bold text-[#18181B]">
                        Bài Kiểm Tra Tổng Quát Khóa Học ({examQuestions.length} câu hỏi · Thang điểm 10)
                      </h2>

                      <p className="text-[15px] text-slate-600 leading-relaxed">
                        Đề kiểm tra tổng hợp kiến thức từ <strong>Bài 0 (Nhập môn Ngữ âm &amp; Quy tắc biến điệu)</strong> đến toàn bộ các bài trong giáo trình. Bạn phải đạt tối thiểu <strong>7.0/10 điểm</strong> để được công nhận <strong>Hoàn thành khóa học</strong>.
                      </p>
                    </div>

                    {isFinalExamPassed && (
                      <div className="shrink-0 flex justify-center">
                        <CompletionSealStamp
                          label="HOÀN THÀNH KHÓA HỌC"
                          subLabel={`ĐẠT ${examRecord.bestScore}/10 ĐIỂM`}
                          surface="light"
                          autoStamp={false}
                          compact={true}
                        />
                      </div>
                    )}
                  </div>

                  {/* 4 Ô Thông số Quy chế */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                    <div className="rounded-2xl bg-[#FAF7F0] border border-[#E8DFCE] p-3.5">
                      <span className="text-[12px] font-bold text-slate-500 block">
                        Điểm chuẩn hoàn thành
                      </span>
                      <span className="font-mono font-black text-[19px] text-red-700">
                        ≥ 7.0 / 10đ
                      </span>
                    </div>

                    <div className="rounded-2xl bg-[#FAF7F0] border border-[#E8DFCE] p-3.5">
                      <span className="text-[12px] font-bold text-slate-500 block">
                        Số lần làm lại còn lại
                      </span>
                      <span className="font-mono font-black text-[19px] text-[#18181B] tabular-nums">
                        {remainingRetakes} / {MAX_RETAKES} lần
                      </span>
                    </div>

                    <div className="rounded-2xl bg-[#FAF7F0] border border-[#E8DFCE] p-3.5">
                      <span className="text-[12px] font-bold text-slate-500 block">
                        Điểm cao nhất của bạn
                      </span>
                      <span
                        className={`font-mono font-black text-[19px] tabular-nums ${
                          examRecord.bestScore >= PASSING_SCORE_10
                            ? 'text-emerald-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {examRecord.attemptsCount > 0 ? `${examRecord.bestScore} / 10đ` : 'Chưa thi'}
                      </span>
                    </div>

                    <div className="rounded-2xl bg-[#FAF7F0] border border-[#E8DFCE] p-3.5">
                      <span className="text-[12px] font-bold text-slate-500 block">
                        Trạng thái khóa học
                      </span>
                      <span
                        className={`font-sans font-extrabold text-[15px] block pt-0.5 ${
                          isFinalExamPassed ? 'text-emerald-700' : 'text-amber-800'
                        }`}
                      >
                        {isFinalExamPassed ? '✓ Đã hoàn thành' : 'Chưa hoàn thành'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bảng kết quả sau khi bấm Nộp bài */}
                {examSubmitted && (
                  <div
                    className={`rounded-3xl border-2 p-6 sm:p-7 space-y-4 ${
                      currentExamScore10 >= PASSING_SCORE_10
                        ? 'bg-[#ECFDF5] border-emerald-400'
                        : 'bg-[#FFF5F3] border-red-300'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-3 py-1 rounded-xl font-extrabold text-[13px] ${
                              currentExamScore10 >= PASSING_SCORE_10
                                ? 'bg-emerald-600 text-white'
                                : 'bg-red-600 text-white'
                            }`}
                          >
                            {currentExamScore10 >= PASSING_SCORE_10
                              ? 'ĐẠT YÊU CẦU · ĐÃ HOÀN THÀNH KHÓA HỌC'
                              : 'CHƯA ĐẠT 7.0 ĐIỂM · CHƯA HOÀN THÀNH KHÓA HỌC'}
                          </span>
                          <span className="text-[13.5px] font-bold text-slate-700">
                            Đúng {currentExamCorrectCount}/{examQuestions.length} câu · Đã dùng{' '}
                            {examRecord.retakesUsed}/{MAX_RETAKES} lần làm lại
                          </span>
                        </div>

                        <h3 className="font-sans text-[22px] sm:text-[26px] font-black text-[#18181B]">
                          Điểm bài kiểm tra: {currentExamScore10} / 10 điểm
                        </h3>

                        <p className="text-[15px] text-slate-700 leading-relaxed">
                          {currentExamScore10 >= PASSING_SCORE_10
                            ? 'Tuyệt vời! Bạn đã đạt từ 7.0/10 điểm trở lên. Khóa học đã được đánh dấu hoàn thành 100%.'
                            : remainingRetakes > 0
                            ? `Bạn cần đạt ít nhất 7.0/10 điểm để hoàn thành khóa học. Bạn còn ${remainingRetakes}/${MAX_RETAKES} lần làm lại — khi bấm "Làm lại bài kiểm tra", toàn bộ câu hỏi và đáp án sẽ bị đảo ngẫu nhiên.`
                            : 'Bạn đã sử dụng hết 5/5 lần làm lại nhưng chưa đạt 7.0/10 điểm. Hãy ôn lại giáo trình rồi bấm cấp lại lượt thi bên dưới.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        {remainingRetakes > 0 ? (
                          <button
                            type="button"
                            onClick={handleRetakeCourseFinalExam}
                            className="px-5 py-3 min-h-[48px] rounded-2xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-[14.5px] inline-flex items-center gap-2 transition-colors cursor-pointer shadow-sm"
                          >
                            <Shuffle className="w-4 h-4" />
                            <span>
                              Làm lại &amp; Đảo câu hỏi (Còn {remainingRetakes}/{MAX_RETAKES} lần)
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleResetRetakeQuotaAfterReview}
                            className="px-5 py-3 min-h-[48px] rounded-2xl bg-[#18181B] hover:bg-red-700 text-white font-extrabold text-[14.5px] inline-flex items-center gap-2 transition-colors cursor-pointer shadow-sm"
                          >
                            <RotateCcw className="w-4 h-4" />
                            <span>Ôn tập xong · Cấp lại 5 lần làm lại</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Nếu đã hết 5 lần làm lại và chưa nộp trong phiên hiện tại */}
                {!examSubmitted &&
                  examRecord.attemptsCount > 0 &&
                  examRecord.retakesUsed >= MAX_RETAKES && (
                    <div className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-amber-900 font-extrabold text-[16px]">
                          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
                          <span>Đã sử dụng hết 5/5 lần làm lại</span>
                        </div>
                        <p className="text-[14.5px] text-amber-900/90">
                          Điểm cao nhất hiện tại: <strong>{examRecord.bestScore}/10đ</strong>. Hãy xem lại các bài học trong Giáo trình hoặc bấm cấp lại lượt làm bài để thi lại với bộ câu hỏi đảo mới.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleResetRetakeQuotaAfterReview}
                        className="px-5 py-2.5 min-h-[44px] rounded-2xl bg-amber-800 hover:bg-amber-900 text-white font-bold text-[14px] inline-flex items-center gap-2 cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Cấp lại 5 lần làm lại (Đảo đề mới)</span>
                      </button>
                    </div>
                  )}

                {/* Thanh trạng thái chọn đáp án + Nút đảo đề / làm lại */}
                <div className="bg-white rounded-2xl border border-[#E8DFCE] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-[14.5px] font-bold text-[#18181B] tabular-nums">
                    Đã trả lời{' '}
                    <span className="text-red-600">
                      {answeredExamCount}/{examQuestions.length}
                    </span>{' '}
                    câu hỏi (Mỗi câu đúng = 1.0 điểm)
                  </div>

                  {!examSubmitted && remainingRetakes > 0 && (
                    <button
                      type="button"
                      onClick={handleRetakeCourseFinalExam}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FAF7F0] hover:bg-[#FCECE8] text-[#18181B] hover:text-red-700 border border-[#E8DFCE] text-[13px] font-bold transition-colors cursor-pointer"
                    >
                      <Shuffle className="w-3.5 h-3.5 text-red-600" />
                      <span>Đảo bộ câu hỏi khác</span>
                    </button>
                  )}
                </div>

                {/* Danh sách 10 câu hỏi trắc nghiệm tổng hợp đã đảo */}
                <div className="space-y-4">
                  {examQuestions.map((q, qIdx) => {
                    const selected = examAnswers[q.id];
                    const isCorrect = selected === q.correctAnswer;

                    return (
                      <div
                        key={q.id}
                        className="bg-white rounded-3xl border border-[#E8DFCE] p-5 sm:p-6 space-y-3.5 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="px-3 py-1 rounded-xl bg-[#18181B] text-amber-300 font-mono font-bold text-[12.5px]">
                            Câu {qIdx + 1}/{examQuestions.length} · 1.0 điểm
                          </span>
                          <span className="px-3 py-1 rounded-xl bg-[#FAF7F0] text-slate-600 border border-[#E8DFCE] font-bold text-[12px] truncate max-w-full">
                            Nguồn: Bài {q.lessonNumber}
                          </span>
                        </div>

                        <p className="font-sans font-bold text-[17px] text-[#18181B] leading-snug break-words">
                          {q.question}
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {q.options.map((opt, optIdx) => {
                            const isThisSelected = selected === optIdx;
                            const isThisCorrect = optIdx === q.correctAnswer;

                            let btnClass =
                              'border-[#E8DFCE] bg-[#FAF7F0] text-[#18181B] hover:border-[#C85A43]';

                            if (!examSubmitted) {
                              if (isThisSelected) {
                                btnClass =
                                  'border-red-600 bg-[#FFF5F3] text-red-900 font-bold ring-2 ring-red-600/15';
                              }
                            } else {
                              if (isThisCorrect) {
                                btnClass =
                                  'border-emerald-500 bg-emerald-50 text-emerald-900 font-bold';
                              } else if (isThisSelected) {
                                btnClass =
                                  'border-red-500 bg-red-50 text-red-900 font-bold';
                              }
                            }

                            return (
                              <button
                                key={optIdx}
                                type="button"
                                disabled={examSubmitted}
                                onClick={() =>
                                  setExamAnswers((prev) => ({
                                    ...prev,
                                    [q.id]: optIdx,
                                  }))
                                }
                                className={`p-3.5 min-h-[48px] rounded-2xl border text-left text-[15px] flex items-center justify-between gap-2 transition-all cursor-pointer disabled:cursor-default ${btnClass}`}
                              >
                                <span className="break-words">{opt}</span>
                                {examSubmitted && isThisCorrect && (
                                  <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                                )}
                                {examSubmitted && isThisSelected && !isThisCorrect && (
                                  <X className="w-4 h-4 text-red-600 shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>

                        {examSubmitted && (
                          <div
                            className={`p-3.5 rounded-2xl text-[14px] border ${
                              isCorrect
                                ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                                : 'bg-amber-50 text-amber-950 border-amber-200'
                            }`}
                          >
                            <strong>
                              {isCorrect
                                ? '✓ Chính xác (+1.0đ): '
                                : selected === undefined
                                ? '✗ Chưa chọn đáp án (0đ): '
                                : '✗ Sai (0đ) — Giải thích: '}
                            </strong>
                            {q.explanation}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Nút Nộp Bài Kiểm Tra hoặc Làm Lại ở cuối trang */}
                <div className="bg-white rounded-3xl border border-[#E8DFCE] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
                  <div className="space-y-1">
                    <div className="font-bold text-[15.5px] text-[#18181B]">
                      {examSubmitted
                        ? `Kết quả: ${currentExamScore10}/10 điểm (${
                            currentExamScore10 >= PASSING_SCORE_10
                              ? 'ĐẠT — Đã hoàn thành khóa học'
                              : 'CHƯA ĐẠT — Cần ≥ 7.0/10 điểm'
                          })`
                        : `Đã chọn ${answeredExamCount}/${examQuestions.length} câu hỏi`}
                    </div>
                    <p className="text-[13.5px] text-slate-600">
                      {examSubmitted
                        ? `Bạn còn ${remainingRetakes}/${MAX_RETAKES} lần làm lại. Mỗi lần làm lại câu hỏi sẽ bị đảo ngẫu nhiên.`
                        : 'Hãy kiểm tra kỹ các đáp án trước khi nộp bài. Đạt từ 7.0/10 điểm trở lên sẽ hoàn thành khóa học.'}
                    </p>
                  </div>

                  {!examSubmitted ? (
                    <button
                      type="button"
                      disabled={
                        answeredExamCount === 0 ||
                        (examRecord.attemptsCount > 0 && examRecord.retakesUsed >= MAX_RETAKES)
                      }
                      onClick={handleSubmitCourseFinalExam}
                      className="px-7 py-3.5 min-h-[48px] rounded-2xl bg-red-600 hover:bg-red-700 disabled:bg-slate-300 disabled:text-slate-500 text-white font-extrabold text-[15.5px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:cursor-not-allowed shadow-sm shrink-0"
                    >
                      <Award className="w-5 h-5" />
                      <span>Nộp bài kiểm tra tổng quát ({answeredExamCount}/{examQuestions.length})</span>
                    </button>
                  ) : remainingRetakes > 0 ? (
                    <button
                      type="button"
                      onClick={handleRetakeCourseFinalExam}
                      className="px-6 py-3.5 min-h-[48px] rounded-2xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm shrink-0"
                    >
                      <Shuffle className="w-4 h-4" />
                      <span>Làm lại &amp; Đảo câu hỏi (Còn {remainingRetakes}/{MAX_RETAKES} lần)</span>
                    </button>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // VIEW 1: TRANG DANH SÁCH KHÓA HỌC (KHI KÍCH VÀO "KHÓA HỌC" TRÊN MENU)
  // ============================================================================
  const filteredCourses = courses.filter((course) => {
    const matchesLevel = levelFilter === 'ALL' || course.level === levelFilter;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return matchesLevel;
    const matchesCourseText =
      course.title.toLowerCase().includes(q) ||
      course.vietnameseTitle.toLowerCase().includes(q) ||
      course.description.toLowerCase().includes(q) ||
      course.level.toLowerCase().includes(q);
    const matchesAnyLesson = course.lessons.some(
      (l) =>
        l.title.toLowerCase().includes(q) ||
        l.vietnameseTitle.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q)
    );
    return matchesLevel && (matchesCourseText || matchesAnyLesson);
  });

  return (
    <div className="space-y-8 pb-12">
      {/* Editorial Hero Banner (Màu đỏ pastel chủ đạo) */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-red-500 via-red-600 to-red-700 text-white p-6 sm:p-8 shadow-md border border-red-400/70">
        <div className="relative z-10 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-3.5 flex-1">
              <div className="flex items-center gap-2 text-[14px] font-bold text-amber-200">
                <Sparkles className="w-5 h-5 shrink-0" />
                <span>Chương trình Tiếng Trung chuẩn HSK 3.0</span>
              </div>

              <h1 className="font-sans text-[24px] sm:text-[30px] font-bold tracking-tight leading-tight text-balance">
                Lộ trình Chinh phục Tiếng Trung từ HSK 1 đến HSK 5
              </h1>

              <p className="text-[18px] sm:text-[19px] text-rose-50 leading-relaxed max-w-3xl">
                Chọn khóa học phù hợp để bắt đầu học giáo trình bài bản, từ vựng minh họa trực quan và sổ tay ghi chú cá nhân.
              </p>
            </div>

            {/* Mascot Illustration (Boya Character) */}
            <div className="shrink-0 flex justify-center md:justify-end">
              <img
                src="/assets/aistudio/icon4_80b113ba.png"
                alt="Cô giáo Boya MiXiangg HSK"
                className="h-36 sm:h-44 w-auto object-contain drop-shadow-md select-none"
              />
            </div>
          </div>

          {/* Quick Stats Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-white/15">
            <div>
              <span className="text-rose-100 block text-[14px]">Trình độ mục tiêu</span>
              <span className="font-black text-[21px] text-white">{studentProfile.targetLevel}</span>
            </div>
            <div>
              <span className="text-rose-100 block text-[14px]">Đã hoàn thành</span>
              <span className="font-black text-[21px] text-white tabular-nums">
                {studentProfile.completedLessonIds.length} bài
              </span>
            </div>
            <div>
              <span className="text-rose-100 block text-[14px]">Từ vựng thuộc</span>
              <span className="font-black text-[21px] text-amber-300 tabular-nums">
                {studentProfile.masteredVocabIds.length} từ
              </span>
            </div>
            <div>
              <span className="text-rose-100 block text-[14px]">Điểm tích lũy</span>
              <span className="font-black text-[21px] text-amber-300 tabular-nums">
                {studentProfile.xp} XP
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Level Filter Tabs & Search Controls (Giống bố cục ảnh mẫu) */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 p-1.5 bg-[#F5EFEB] rounded-2xl border border-[#E6DEC8]">
          <button
            type="button"
            onClick={() => setLevelFilter('ALL')}
            className={`px-5 py-2.5 rounded-xl text-[15px] sm:text-[16px] font-extrabold transition-all whitespace-nowrap cursor-pointer ${
              levelFilter === 'ALL'
                ? 'bg-[#B94A34] text-white shadow-sm'
                : 'text-[#18181B] hover:bg-white hover:text-[#B94A34]'
            }`}
          >
            Tất cả ({courses.length})
          </button>
          {levels.map((lvl) => {
            const isSelected = levelFilter === lvl;
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(isSelected ? 'ALL' : lvl)}
                className={`px-5 py-2.5 rounded-xl text-[15px] sm:text-[16px] font-extrabold transition-all whitespace-nowrap cursor-pointer ${
                  isSelected
                    ? 'bg-[#B94A34] text-white shadow-sm'
                    : 'text-[#18181B] hover:bg-white hover:text-[#B94A34]'
                }`}
              >
                {lvl}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          {/* Search bar */}
          <div className="relative flex-1">
            <Search className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Tìm tên bài học, chủ đề..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-12 pr-4 py-3 text-[16px] rounded-2xl border border-[#E6DEC8] bg-white focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowPinyin(!showPinyin)}
              aria-pressed={showPinyin}
              className={`px-4 py-3 rounded-2xl text-[14px] font-bold border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-2 ${
                showPinyin
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-white'
              }`}
            >
              {showPinyin ? <Eye className="w-4 h-4 text-emerald-600" /> : <EyeOff className="w-4 h-4 text-slate-500" />}
              <span>Pinyin: {showPinyin ? 'Đang bật' : 'Đang tắt'}</span>
            </button>

            {onOpenAiTutor && (
              <button
                type="button"
                onClick={onOpenAiTutor}
                className="px-4 py-3 rounded-2xl text-[14px] font-bold bg-[#18181B] hover:bg-red-800 text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-5 h-5 text-amber-300" />
                <span>Lão Sư AI</span>
              </button>
            )}

            {userRole !== 'student' && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="px-4 py-3 rounded-2xl bg-red-700 hover:bg-red-800 text-white text-[14px] font-bold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <PlusCircle className="w-5 h-5" />
                <span>Quản lý</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* DANH SÁCH KHÓA HỌC (1 CỘT DỌC NHƯ ẢNH MẪU + NÚT VÀO HỌC)         */}
      {/* ================================================================= */}
      {filteredCourses.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-[#D6CBB3] p-12 text-center space-y-2">
          <BookOpen className="w-12 h-12 text-slate-400 mx-auto" />
          <p className="text-[#18181B] font-bold text-[19px]">
            Không tìm thấy khóa học phù hợp với từ khóa.
          </p>
          <p className="text-slate-600 text-[16px]">
            Hãy thử từ khóa khác hoặc chọn xem tất cả cấp độ HSK.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredCourses.map((course) => {
            const completedCount = course.lessons.filter((l) =>
              studentProfile.completedLessonIds.includes(l.id)
            ).length;

            const courseExamRecord = getCourseExamRecord(course.id);
            const isCourseExamPassed =
              courseExamRecord.passed && courseExamRecord.bestScore >= PASSING_SCORE_10;
            const isCourseCompleted =
              course.lessons.length > 0 &&
              completedCount === course.lessons.length &&
              isCourseExamPassed;

            const rawPercent = course.lessons.length
              ? Math.round((completedCount / course.lessons.length) * 100)
              : 0;
            const progressPercent = isCourseExamPassed
              ? rawPercent
              : Math.min(90, Math.round(rawPercent * 0.9));

            return (
              <div
                key={course.id}
                onClick={() => handleEnterCourse(course)}
                className="group bg-white rounded-3xl border border-[#E8DFCE] hover:border-[#C85A43] p-5 sm:p-6 shadow-2xs hover:shadow-md transition-all cursor-pointer"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  {/* Left: Course Thumbnail + Info */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-5 flex-1 min-w-0">
                    <div className="w-full sm:w-56 md:w-64 aspect-16/10 rounded-2xl overflow-hidden border border-[#E8DFCE] bg-[#FAF7F0] shrink-0 shadow-2xs">
                      <img
                        src={getCourseCover(course)}
                        alt={course.vietnameseTitle}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    </div>

                    <div className="space-y-2.5 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-bold text-slate-600">
                        <span className="px-2.5 py-0.5 rounded-lg bg-[#FFF5F3] text-[#C85A43] border border-[#F3C5B6] font-black">
                          {course.level}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {course.lessons.length} bài học thực hành
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{course.targetVocabCount} từ vựng</span>
                        {isCourseCompleted ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-300 text-[12px] font-extrabold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Đã hoàn thành khóa học ({courseExamRecord.bestScore}/10đ)</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[12px] font-bold">
                            <Award className="w-3.5 h-3.5" />
                            <span>Thi tổng quát ≥ 7.0đ để hoàn thành</span>
                          </span>
                        )}
                      </div>

                      <h2 className="font-sans text-[20px] sm:text-[23px] font-bold not-italic text-[#18181B] group-hover:text-[#C85A43] transition-colors leading-snug">
                        {course.vietnameseTitle}
                      </h2>

                      <p className="text-[14.5px] sm:text-[15.5px] text-slate-600 leading-relaxed line-clamp-2">
                        {course.description}
                      </p>

                      <div className="pt-1 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEnterCourse(course);
                          }}
                          className="px-5 py-2.5 min-h-[44px] rounded-2xl bg-[#C85A43] hover:bg-[#B24A34] text-white font-bold text-[14.5px] inline-flex items-center gap-2 shadow-xs transition-all cursor-pointer"
                        >
                          <span>Vào học</span>
                          <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEnterCourse(course, 'final-exam');
                          }}
                          className="px-4 py-2.5 min-h-[44px] rounded-2xl bg-[#FAF7F0] hover:bg-[#FCECE8] text-[#18181B] hover:text-red-700 border border-[#E8DFCE] font-bold text-[13.5px] inline-flex items-center gap-1.5 transition-all cursor-pointer"
                        >
                          <Award className="w-4 h-4 text-red-600" />
                          <span>
                            {isCourseExamPassed
                              ? `Kiểm tra tổng quát (${courseExamRecord.bestScore}/10đ)`
                              : 'Kiểm tra tổng quát (≥ 7đ)'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Right: Compact Progress Box */}
                  <div className="bg-[#FAF7F0] rounded-2xl p-4 lg:w-[245px] border border-[#E8DFCE] space-y-2.5 shrink-0">
                    <div className="flex items-center justify-between gap-2 text-[14.5px] font-bold text-[#18181B]">
                      <span>Tiến độ khóa học</span>
                      <span
                        className={`font-mono font-black tabular-nums ${
                          isCourseCompleted ? 'text-emerald-700' : 'text-[#C85A43]'
                        }`}
                      >
                        {progressPercent}%
                      </span>
                    </div>
                    <div className="w-full bg-[#E8DFCE] rounded-full h-2.5 overflow-hidden">
                      <div
                        className={`h-2.5 rounded-full transition-all duration-500 ${
                          isCourseCompleted
                            ? 'bg-gradient-to-r from-emerald-600 to-emerald-500'
                            : 'bg-gradient-to-r from-[#C85A43] to-amber-500'
                        }`}
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                    <div className="text-[12.5px] font-semibold text-slate-600 tabular-nums space-y-0.5">
                      <div>Đã học {completedCount}/{course.lessons.length} bài</div>
                      <div
                        className={
                          isCourseExamPassed
                            ? 'text-emerald-700 font-bold'
                            : 'text-amber-800 font-bold'
                        }
                      >
                        {isCourseExamPassed
                          ? `✓ Thi tổng quát: ${courseExamRecord.bestScore}/10đ`
                          : '• Chưa đạt thi tổng quát (≥ 7đ)'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
