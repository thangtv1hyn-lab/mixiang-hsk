import React, { useState, useMemo } from 'react';
import {
  BarChart3,
  Printer,
  Clock,
  Award,
  BookOpen,
  Layers,
  FileSpreadsheet,
  ArrowRight,
  Sparkles,
  Radar as RadarIcon,
  TrendingUp,
  Target,
  Headphones,
  PenTool,
  Mic,
} from 'lucide-react';
import {
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Tooltip,
  Legend,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import { useHSK } from '../context/HSKContext';
import {
  getAverageSkillPracticeScore,
  loadSkillPracticeStore,
} from '../utils/skillMetricsStorage';

interface SkillRadarDatum {
  key: 'listening' | 'reading' | 'writing' | 'speaking';
  skill: string;
  shortLabel: string;
  score: number;
  target: number;
  detail: string;
  actionTab: string;
  actionLabel: string;
}

export const ReportsView: React.FC = () => {
  const { studentProfile, setActiveTab } = useHSK();
  const [timeframe, setTimeframe] = useState<'week' | 'month'>('week');

  // Calculate days for the daily study time chart
  const today = new Date();
  const days = timeframe === 'week' ? 7 : 30;

  const chartData: Array<{ dateStr: string; label: string; minutes: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    const minutes = studentProfile.studyLog[dateStr] || 0;
    const label =
      timeframe === 'week'
        ? d.toLocaleDateString('vi-VN', { weekday: 'short' })
        : `${d.getDate()}/${d.getMonth() + 1}`;
    chartData.push({ dateStr, label, minutes });
  }

  const totalStudyMinutes = chartData.reduce((acc, curr) => acc + curr.minutes, 0);
  const avgMinutesPerDay = Math.round(totalStudyMinutes / days);
  const maxMinuteInChart = Math.max(...chartData.map((c) => c.minutes), 60);

  // Exam stats
  const totalExams = studentProfile.examHistory.length;
  const avgExamScore =
    totalExams > 0
      ? Math.round(
          studentProfile.examHistory.reduce((acc, curr) => acc + curr.totalScore, 0) / totalExams
        )
      : 0;
  const passRate =
    totalExams > 0
      ? Math.round(
          (studentProfile.examHistory.filter((e) => e.passed).length / totalExams) * 100
        )
      : 0;

  // Compute real 4-skill HSK proficiency scores (Listening, Reading, Writing, Speaking)
  const skillRadarData: SkillRadarDatum[] = useMemo(() => {
    const exams = studentProfile.examHistory;
    const masteredCount = studentProfile.masteredVocabIds.length;
    const completedLessons = studentProfile.completedLessonIds.length;
    const practiceStore = loadSkillPracticeStore();
    const avgSpeakingPractice = getAverageSkillPracticeScore('speaking');
    const avgWritingPractice = getAverageSkillPracticeScore('writing');

    // Normalize HSK exam subscores (typical section max = 100)
    const avgExamListening =
      exams.length > 0
        ? Math.round(
            exams.reduce((s, e) => s + Math.min(100, e.listeningScore), 0) / exams.length
          )
        : null;
    const avgExamReading =
      exams.length > 0
        ? Math.round(
            exams.reduce((s, e) => s + Math.min(100, e.readingScore), 0) / exams.length
          )
        : null;
    const examsWithWriting = exams.filter((e) => e.writingScore > 0);
    const avgExamWriting =
      examsWithWriting.length > 0
        ? Math.round(
            examsWithWriting.reduce((s, e) => s + Math.min(100, e.writingScore), 0) /
              examsWithWriting.length
          )
        : null;

    const vocabFactor = Math.min(100, Math.round((masteredCount / 60) * 100));
    const lessonFactor = Math.min(100, Math.round((completedLessons / 12) * 100));
    const studyFactor = Math.min(100, Math.round((totalStudyMinutes / 180) * 100));

    // Listening (Nghe hiểu)
    const listeningScore =
      avgExamListening !== null
        ? Math.min(100, Math.round(avgExamListening * 0.78 + Math.max(lessonFactor, studyFactor) * 0.22))
        : Math.max(25, Math.min(92, Math.round(42 + lessonFactor * 0.35 + studyFactor * 0.2)));

    // Reading (Đọc hiểu)
    const readingScore =
      avgExamReading !== null
        ? Math.min(100, Math.round(avgExamReading * 0.75 + vocabFactor * 0.25))
        : Math.max(30, Math.min(95, Math.round(46 + vocabFactor * 0.32 + lessonFactor * 0.2)));

    // Writing (Viết chữ & Bút thuận)
    let writingScore: number;
    if (avgWritingPractice !== null && avgExamWriting !== null) {
      writingScore = Math.round(avgWritingPractice * 0.55 + avgExamWriting * 0.45);
    } else if (avgWritingPractice !== null) {
      writingScore = avgWritingPractice;
    } else if (avgExamWriting !== null) {
      writingScore = avgExamWriting;
    } else {
      writingScore = Math.max(20, Math.min(82, Math.round(32 + vocabFactor * 0.25 + lessonFactor * 0.18)));
    }

    // Speaking (Nói & Thanh điệu)
    const speakingScore =
      avgSpeakingPractice !== null
        ? avgSpeakingPractice
        : Math.max(20, Math.min(80, Math.round(30 + lessonFactor * 0.24 + studyFactor * 0.2)));

    return [
      {
        key: 'listening',
        skill: 'Nghe hiểu (Listening)',
        shortLabel: 'Nghe (Listening)',
        score: listeningScore,
        target: 80,
        detail:
          avgExamListening !== null
            ? `Trung bình ${avgExamListening}/100 từ ${exams.length} đề thi thử`
            : `Ước tính từ ${completedLessons} bài học & ${totalStudyMinutes}p luyện tập`,
        actionTab: 'exams',
        actionLabel: 'Luyện đề Nghe HSK',
      },
      {
        key: 'reading',
        skill: 'Đọc hiểu (Reading)',
        shortLabel: 'Đọc (Reading)',
        score: readingScore,
        target: 80,
        detail:
          avgExamReading !== null
            ? `TB thi thử ${avgExamReading}/100 · ${masteredCount} từ thành thạo`
            : `Dựa trên ${masteredCount} từ vựng thành thạo & ${completedLessons} bài học`,
        actionTab: 'courses',
        actionLabel: 'Học bài Đọc & Ngữ pháp',
      },
      {
        key: 'writing',
        skill: 'Viết chữ (Writing)',
        shortLabel: 'Viết (Writing)',
        score: writingScore,
        target: 80,
        detail:
          practiceStore.writing.length > 0
            ? `TB ${avgWritingPractice}/100 từ ${practiceStore.writing.length} lượt luyện bút thuận`
            : avgExamWriting !== null
            ? `TB phần Viết thi thử: ${avgExamWriting}/100`
            : 'Chưa có lượt chấm bút thuận — vào mục Luyện Viết để đo chính xác',
        actionTab: 'vocab',
        actionLabel: 'Luyện viết bút thuận',
      },
      {
        key: 'speaking',
        skill: 'Nói & Thanh điệu (Speaking)',
        shortLabel: 'Nói (Speaking)',
        score: speakingScore,
        target: 80,
        detail:
          practiceStore.speaking.length > 0
            ? `TB ${avgSpeakingPractice}/100 từ ${practiceStore.speaking.length} lượt chấm phát âm AI`
            : 'Chưa có lượt chấm Micro AI — vào mục Luyện Nghe/Đọc để đo thực tế',
        actionTab: 'vocab',
        actionLabel: 'Luyện phát âm AI qua Mic',
      },
    ];
  }, [studentProfile, totalStudyMinutes]);

  const sortedByScore = useMemo(
    () => [...skillRadarData].sort((a, b) => b.score - a.score),
    [skillRadarData]
  );
  const strongestSkill = sortedByScore[0];
  const weakestSkill = sortedByScore[sortedByScore.length - 1];
  const overallSkillAvg = Math.round(
    skillRadarData.reduce((sum, item) => sum + item.score, 0) / skillRadarData.length
  );

  // CSV Export Handler using backend endpoint with client fallback
  const handleExportCSV = () => {
    try {
      const link = document.createElement('a');
      link.href = '/api/reports/export-csv';
      link.setAttribute('download', `Bao_Cao_HSK_${today.toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      let csv = '\uFEFF';
      csv += 'BAO CAO TIEN DO HOC TIENG TRUNG HSK - MIXIANGG HSK\n';
      csv += `Hoc vien: ${studentProfile.name}\n`;
      csv += `Email: ${studentProfile.email}\n`;
      csv += `Cap do muc tieu: ${studentProfile.targetLevel}\n`;
      csv += `Thoi gian xuat: ${new Date().toLocaleString('vi-VN')}\n\n`;

      csv += '1. LICH SU THI THU HSK:\n';
      csv += 'Ngay thi,Ten de thi,Cap do,Diem dat,Diem toi da,Ket qua,Thoi gian lam (phut)\n';
      studentProfile.examHistory.forEach((e) => {
        csv += `"${e.date}","${e.examTitle}","${e.level}",${e.totalScore},${e.maxScore},"${
          e.passed ? 'DAT' : 'CHUA DAT'
        }",${Math.round(e.timeSpentSeconds / 60)}\n`;
      });

      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute(
        'download',
        `Bao_Cao_HSK_${studentProfile.name.replace(/\s+/g, '_')}_${today.toISOString().split('T')[0]}.csv`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const getSkillIcon = (key: SkillRadarDatum['key']) => {
    switch (key) {
      case 'listening':
        return <Headphones className="w-4 h-4" />;
      case 'reading':
        return <BookOpen className="w-4 h-4" />;
      case 'writing':
        return <PenTool className="w-4 h-4" />;
      case 'speaking':
        return <Mic className="w-4 h-4" />;
    }
  };

  return (
    <div className="space-y-6 pb-16 print:p-0 print:m-0">
      {/* Unified Editorial Hero Banner */}
      <div className="bg-gradient-to-br from-red-500 via-red-600 to-red-700 text-white rounded-3xl p-6 sm:p-8 shadow-md border border-red-400/70 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-[13.5px] font-bold text-amber-200">
              <BarChart3 className="w-4 h-4" />
              <span>Hồ sơ tiến độ cá nhân · MiXiangg HSK</span>
            </div>
            <h1 className="font-sans text-[24px] sm:text-[30px] font-extrabold tracking-tight leading-tight">
              Báo Cáo Kết Quả &amp; Tiến Độ Học Tập
            </h1>
            <p className="text-[15px] sm:text-[16px] text-rose-50/95 leading-relaxed">
              Phân tích trực quan 4 kỹ năng HSK (Nghe – Đọc – Viết – Nói), thời gian rèn luyện mỗi ngày và lịch sử điểm thi thử chuẩn quốc tế.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="flex items-center p-1 bg-black/20 rounded-2xl border border-white/15 text-[13px] font-bold">
              <button
                type="button"
                onClick={() => setTimeframe('week')}
                className={`px-3.5 py-2 rounded-xl transition-all cursor-pointer min-h-[40px] ${
                  timeframe === 'week'
                    ? 'bg-white text-red-700 shadow-xs'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                7 Ngày
              </button>
              <button
                type="button"
                onClick={() => setTimeframe('month')}
                className={`px-3.5 py-2 rounded-xl transition-all cursor-pointer min-h-[40px] ${
                  timeframe === 'month'
                    ? 'bg-white text-red-700 shadow-xs'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                30 Ngày
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportCSV}
              className="flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-[13.5px] font-bold transition-colors cursor-pointer min-h-[44px]"
              title="Tải file Excel / CSV chi tiết"
            >
              <FileSpreadsheet className="w-4 h-4 text-amber-200 shrink-0" />
              <span>Xuất CSV</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-[#1C1E21] hover:bg-black text-white text-[13.5px] font-bold transition-colors shadow-xs cursor-pointer min-h-[44px]"
              title="In phiếu kết quả / Lưu thành PDF"
            >
              <Printer className="w-4 h-4 shrink-0" />
              <span>In PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* Printable Report Header */}
      <div className="hidden print:block p-4 border-b border-slate-300 text-center space-y-1">
        <h1 className="text-2xl font-black text-slate-900">
          PHIẾU BÁO CÁO KẾT QUẢ HỌC TIẾNG TRUNG HSK
        </h1>
        <p className="text-xs text-slate-600">
          Nền tảng đào tạo MiXiangg HSK • Học viên: <strong>{studentProfile.name}</strong> ({studentProfile.email})
        </p>
      </div>

      {/* Metrics Cards Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-3xl border border-[#E8DFCE] p-5 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-[#686B72] mb-3">
            <span className="text-[13px] font-bold">Thời gian học</span>
            <div className="w-8 h-8 rounded-xl bg-[#FFF5F3] text-[#C85A43] flex items-center justify-center border border-[#F5DDD6]">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="font-mono text-[24px] sm:text-[26px] font-extrabold text-[#1C1E21] tabular-nums leading-none">
            {Math.floor(totalStudyMinutes / 60)}g {totalStudyMinutes % 60}p
          </div>
          <span className="text-[12.5px] text-[#686B72] mt-2 block font-medium tabular-nums">
            Trung bình {avgMinutesPerDay} phút/ngày
          </span>
        </div>

        <div className="bg-white rounded-3xl border border-[#E8DFCE] p-5 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-[#686B72] mb-3">
            <span className="text-[13px] font-bold">Từ vựng thành thạo</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center border border-emerald-200/80">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <div className="font-mono text-[24px] sm:text-[26px] font-extrabold text-emerald-700 tabular-nums leading-none">
            {studentProfile.masteredVocabIds.length} từ
          </div>
          <span className="text-[12.5px] text-[#686B72] mt-2 block font-medium tabular-nums">
            +{studentProfile.learningVocabIds.length} từ đang ôn tập
          </span>
        </div>

        <div className="bg-white rounded-3xl border border-[#E8DFCE] p-5 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-[#686B72] mb-3">
            <span className="text-[13px] font-bold">Bài học hoàn thành</span>
            <div className="w-8 h-8 rounded-xl bg-[#FFF5F3] text-[#C85A43] flex items-center justify-center border border-[#F5DDD6]">
              <BookOpen className="w-4 h-4" />
            </div>
          </div>
          <div className="font-mono text-[24px] sm:text-[26px] font-extrabold text-[#C85A43] tabular-nums leading-none">
            {studentProfile.completedLessonIds.length} bài
          </div>
          <span className="text-[12.5px] text-[#686B72] mt-2 block font-medium">
            Mục tiêu: <strong className="text-[#1C1E21]">{studentProfile.targetLevel}</strong>
          </span>
        </div>

        <div className="bg-white rounded-3xl border border-[#E8DFCE] p-5 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-[#686B72] mb-3">
            <span className="text-[13px] font-bold">Điểm thi TB HSK</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center border border-amber-200/80">
              <Award className="w-4 h-4" />
            </div>
          </div>
          <div className="font-mono text-[24px] sm:text-[26px] font-extrabold text-[#1C1E21] tabular-nums leading-none">
            {avgExamScore > 0 ? `${avgExamScore} đ` : 'Chưa thi'}
          </div>
          <span className="text-[12.5px] text-emerald-700 font-bold mt-2 block tabular-nums">
            Tỷ lệ đạt chuẩn: {passRate}%
          </span>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* HSK 4-SKILL RADAR CHART DASHBOARD (RECHARTS) & STRENGTH/WEAKNESS AI   */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Interactive Recharts Radar Chart */}
        <div className="lg:col-span-7 bg-white rounded-3xl border border-[#E8DFCE] p-6 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-sans font-bold text-[#1C1E21] text-[18px] flex items-center gap-2">
                <RadarIcon className="w-5 h-5 text-[#C85A43]" />
                <span>Biểu Đồ Radar Năng Lực 4 Kỹ Năng HSK</span>
              </h2>
              <p className="text-[13px] text-[#686B72]">
                So sánh năng lực Nghe · Đọc · Viết · Nói của bạn với ngưỡng chuẩn {studentProfile.targetLevel}
              </p>
            </div>
            <div className="px-3.5 py-1.5 rounded-xl bg-[#FAF7F0] border border-[#E8DFCE] text-right">
              <span className="text-[11px] font-bold text-[#686B72] block">Điểm cân bằng TB</span>
              <span className="font-mono text-[17px] font-black text-[#C85A43] tabular-nums">
                {overallSkillAvg}/100
              </span>
            </div>
          </div>

          <div className="w-full h-[310px] sm:h-[340px]">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart cx="50%" cy="50%" outerRadius="74%" data={skillRadarData}>
                <PolarGrid stroke="#E6DEC8" strokeDasharray="3 3" />
                <PolarAngleAxis
                  dataKey="shortLabel"
                  tick={{ fill: '#1C1E21', fontSize: 12.5, fontWeight: 700 }}
                />
                <PolarRadiusAxis
                  angle={45}
                  domain={[0, 100]}
                  tickCount={5}
                  tick={{ fill: '#686B72', fontSize: 10.5 }}
                />
                <Radar
                  name="Mục tiêu chuẩn HSK (80%)"
                  dataKey="target"
                  stroke="#94A3B8"
                  strokeDasharray="5 5"
                  fill="#CBD5E1"
                  fillOpacity={0.18}
                  strokeWidth={1.8}
                />
                <Radar
                  name="Năng lực hiện tại của bạn"
                  dataKey="score"
                  stroke="#C85A43"
                  fill="#C85A43"
                  fillOpacity={0.34}
                  strokeWidth={2.5}
                />
                <Tooltip
                  formatter={(value: any, name: any) => [`${value}%`, String(name)]}
                  contentStyle={{
                    backgroundColor: '#18181B',
                    borderColor: '#C85A43',
                    borderRadius: '14px',
                    color: '#FFFFFF',
                    fontSize: '12.5px',
                    fontWeight: 600,
                  }}
                  itemStyle={{ color: '#FDE68A' }}
                />
                <Legend
                  wrapperStyle={{ fontSize: '12.5px', fontWeight: 700, paddingTop: '8px' }}
                />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Right: Detailed 4-Skill Breakdown + Strengths & Weaknesses Diagnosis */}
        <div className="lg:col-span-5 bg-white rounded-3xl border border-[#E8DFCE] p-6 shadow-2xs flex flex-col justify-between space-y-5">
          <div className="space-y-3.5">
            <h3 className="font-sans font-bold text-[#1C1E21] text-[16.5px]">
              Chi tiết từng kỹ năng HSK
            </h3>

            <div className="space-y-3">
              {skillRadarData.map((item) => {
                const barColor =
                  item.score >= 80
                    ? 'bg-emerald-600'
                    : item.score >= 60
                    ? 'bg-[#C85A43]'
                    : 'bg-amber-500';
                return (
                  <div key={item.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[13px] font-bold">
                      <span className="flex items-center gap-1.5 text-[#1C1E21] min-w-0 truncate">
                        <span className="text-[#C85A43] shrink-0">{getSkillIcon(item.key)}</span>
                        <span className="truncate">{item.skill}</span>
                      </span>
                      <span className="font-mono font-extrabold text-[#1C1E21] tabular-nums shrink-0">
                        {item.score}%
                      </span>
                    </div>
                    <div className="w-full bg-[#F5EFEB] rounded-full h-2.5 overflow-hidden">
                      <div
                        className={`${barColor} h-2.5 rounded-full transition-all duration-500`}
                        style={{ width: `${item.score}%` }}
                      />
                    </div>
                    <p className="text-[11.5px] text-[#686B72]">{item.detail}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Strengths & Weaknesses Actionable Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 pt-2 border-t border-[#EFE7D6]">
            <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-1">
              <div className="flex items-center justify-between text-[12px] font-extrabold text-emerald-800">
                <span className="inline-flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Điểm mạnh nổi bật</span>
                </span>
                <span className="font-mono tabular-nums">{strongestSkill.score}%</span>
              </div>
              <p className="text-[12.5px] text-emerald-950 font-semibold leading-snug">
                {strongestSkill.skill} đang dẫn đầu. Hãy tiếp tục duy trì phong độ đều đặn mỗi ngày!
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-[#FFF7F5] border border-[#F3C5B6] space-y-2">
              <div className="flex items-center justify-between text-[12px] font-extrabold text-[#C85A43]">
                <span className="inline-flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" />
                  <span>Kỹ năng cần ưu tiên cải thiện</span>
                </span>
                <span className="font-mono tabular-nums">{weakestSkill.score}%</span>
              </div>
              <p className="text-[12.5px] text-[#431F16] leading-snug">
                <strong>{weakestSkill.skill}</strong> hiện thấp nhất ({weakestSkill.score}%). Dành thêm 10 phút/ngày luyện kỹ năng này để kéo cân bằng biểu đồ Radar.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab(weakestSkill.actionTab)}
                className="px-3 py-1.5 rounded-xl bg-[#C85A43] hover:bg-[#B24A34] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>{weakestSkill.actionLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Daily Study Time Bar Chart (Recharts) + Lão Sư Insight */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-3xl border border-[#E8DFCE] p-6 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-sans font-bold text-[#1C1E21] text-[17px]">
                Biểu đồ thời gian học ({timeframe === 'week' ? '7 ngày gần nhất' : '30 ngày qua'})
              </h2>
              <p className="text-[13.5px] text-[#686B72]">Đơn vị tính: Phút học mỗi ngày</p>
            </div>
            <span className="text-[13px] font-bold px-3 py-1.5 rounded-xl bg-[#FAF7F0] text-[#C85A43] border border-[#E8DFCE] tabular-nums">
              Tổng: {totalStudyMinutes} phút
            </span>
          </div>

          <div className="w-full h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EFE7D6" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#686B72', fontSize: 11, fontWeight: 600 }}
                  axisLine={{ stroke: '#E8DFCE' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#686B72', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  domain={[0, Math.max(maxMinuteInChart, 60)]}
                />
                <Tooltip
                  formatter={(value: any) => [`${value} phút`, 'Thời gian học']}
                  contentStyle={{
                    backgroundColor: '#18181B',
                    borderColor: '#C85A43',
                    borderRadius: '12px',
                    color: '#FFFFFF',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="minutes" fill="#C85A43" radius={[8, 8, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#686B72] font-medium tabular-nums pt-1 border-t border-[#EFE7D6]">
            <span>0 phút</span>
            <span>
              Mục tiêu hàng ngày:{' '}
              <strong className="text-[#1C1E21]">{studentProfile.dailyGoalMinutes} phút</strong>
            </span>
            <span>Cao nhất: {maxMinuteInChart} phút</span>
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-[#E8DFCE] p-6 shadow-2xs flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <h2 className="font-sans font-bold text-[#1C1E21] text-[17px] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#C85A43]" />
              <span>Lộ trình đề xuất từ Lão Sư</span>
            </h2>
            <p className="text-[13.5px] text-[#3B3E45] leading-relaxed">
              Dựa trên biểu đồ Radar 4 kỹ năng hiện tại, bạn đang có lợi thế rõ rệt ở{' '}
              <strong className="text-[#1C1E21]">{strongestSkill.skill}</strong> ({strongestSkill.score}%) và cần củng cố thêm{' '}
              <strong className="text-[#C85A43]">{weakestSkill.skill}</strong> ({weakestSkill.score}%).
            </p>
          </div>

          <div className="bg-[#FAF7F0] border border-[#E8DFCE] p-4 rounded-2xl text-[13px] text-[#3B3E45] space-y-2">
            <div className="font-extrabold text-[#1C1E21]">Kế hoạch 15 phút hôm nay:</div>
            <ul className="space-y-1.5 leading-snug">
              <li>• 5 phút: Luyện đọc từ vựng qua Micro AI kiểm tra độ chuẩn thanh 1–4.</li>
              <li>• 5 phút: Luyện viết 5 chữ Hán theo đúng thứ tự bút thuận chuẩn.</li>
              <li>• 5 phút: Ôn nhanh thẻ Flashcard HSK đang học ({studentProfile.learningVocabIds.length} từ).</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Exam History Table */}
      <div className="bg-white rounded-3xl border border-[#E8DFCE] overflow-hidden shadow-2xs">
        <div className="p-5 sm:p-6 border-b border-[#EFE7D6] flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-sans font-bold text-[#1C1E21] text-[17px] flex items-center gap-2">
            <Award className="w-5 h-5 text-[#C85A43]" />
            <span>
              Lịch sử các kỳ thi thử HSK{' '}
              <span className="font-mono text-[#686B72] tabular-nums">
                ({studentProfile.examHistory.length} bài)
              </span>
            </span>
          </h2>
        </div>

        {studentProfile.examHistory.length === 0 ? (
          <div className="p-10 sm:p-12 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-[#FAF7F0] border border-[#E8DFCE] text-[#C85A43] flex items-center justify-center mx-auto">
              <Award className="w-7 h-7" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h3 className="font-sans font-bold text-[17px] text-[#1C1E21]">
                Chưa có lịch sử thi thử HSK
              </h3>
              <p className="text-[14px] text-[#686B72] leading-relaxed">
                Hãy hoàn thành bài thi thử đầu tiên để hệ thống chấm điểm tự động và cập nhật chính xác biểu đồ Radar 4 kỹ năng của bạn.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('exams')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#C85A43] hover:bg-[#B24A34] text-white font-bold text-[14px] shadow-xs transition-colors cursor-pointer min-h-[44px]"
            >
              <span>Vào Phòng Thi Thử HSK</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[14px]">
              <thead className="bg-[#FAF7F0] text-[#686B72] font-bold border-b border-[#E8DFCE] text-[13px]">
                <tr>
                  <th className="py-3.5 px-5">Ngày thi</th>
                  <th className="py-3.5 px-5">Tên đề thi</th>
                  <th className="py-3.5 px-5">Cấp độ</th>
                  <th className="py-3.5 px-5">Nghe / Đọc / Viết</th>
                  <th className="py-3.5 px-5">Tổng điểm</th>
                  <th className="py-3.5 px-5">Kết quả</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D6]">
                {studentProfile.examHistory.map((item) => (
                  <tr key={item.id} className="hover:bg-[#FDFBF6] transition-colors">
                    <td className="py-3.5 px-5 font-mono text-[#686B72] tabular-nums whitespace-nowrap">
                      {item.date}
                    </td>
                    <td className="py-3.5 px-5 font-bold text-[#1C1E21] max-w-[260px] truncate">
                      {item.examTitle}
                    </td>
                    <td className="py-3.5 px-5 whitespace-nowrap">
                      <span className="px-2.5 py-1 rounded-lg text-[12px] font-bold bg-[#FFF5F3] text-[#C85A43] border border-[#F5DDD6]">
                        {item.level}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 font-mono text-[#3B3E45] tabular-nums whitespace-nowrap">
                      {item.listeningScore} / {item.readingScore} / {item.writingScore}
                    </td>
                    <td className="py-3.5 px-5 font-mono font-extrabold text-[#1C1E21] tabular-nums whitespace-nowrap">
                      {item.totalScore} / {item.maxScore}
                    </td>
                    <td className="py-3.5 px-5 whitespace-nowrap">
                      {item.passed ? (
                        <span className="px-2.5 py-1 rounded-lg text-[12px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          ĐẠT ✓
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-lg text-[12px] font-bold bg-red-50 text-red-700 border border-red-200">
                          CHƯA ĐẠT
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
