import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, Play, Square, Wind, Repeat, Sparkles } from 'lucide-react';
import {
  INITIAL_GROUPS,
  INITIALS_DATA,
  FINAL_GROUPS,
  FINALS_DATA,
  PinyinUnit,
  InitialGroupId,
  FinalGroupId,
} from '../data/pinyinPhoneticsData';
import { speakChinese, stopSpeaking } from '../utils/audioSpeech';

interface PinyinChartBoardProps {
  /** 'all' shows switchable or stacked 21 Initials + 36 Finals; 'initials' or 'finals' locks to one board */
  mode?: 'all' | 'initials' | 'finals';
}

type InitialFilter = 'all' | 'aspirated' | 'unaspirated' | 'retroflex' | 'dental';
type FinalFilter = 'all' | FinalGroupId;

export const PinyinChartBoard: React.FC<PinyinChartBoardProps> = ({ mode = 'all' }) => {
  const [activeBoard, setActiveBoard] = useState<'initials' | 'finals'>(
    mode === 'finals' ? 'finals' : 'initials'
  );
  const [initialFilter, setInitialFilter] = useState<InitialFilter>('all');
  const [finalFilter, setFinalFilter] = useState<FinalFilter>('all');
  const [speechRate, setSpeechRate] = useState<number>(0.75);
  const [selectedId, setSelectedId] = useState<string>(
    mode === 'finals' ? FINALS_DATA[0].id : INITIALS_DATA[0].id
  );
  const [playingUnitId, setPlayingUnitId] = useState<string | null>(null);
  const [playingGroupId, setPlayingGroupId] = useState<string | null>(null);
  const [isPlayingExample, setIsPlayingExample] = useState<boolean>(false);

  const playSequenceIdRef = useRef<number>(0);

  const currentBoard = mode === 'all' ? activeBoard : mode;

  useEffect(() => {
    if (mode === 'initials') {
      setActiveBoard('initials');
      setSelectedId(INITIALS_DATA[0].id);
    } else if (mode === 'finals') {
      setActiveBoard('finals');
      setSelectedId(FINALS_DATA[0].id);
    }
  }, [mode]);

  useEffect(() => {
    return () => {
      playSequenceIdRef.current += 1;
      stopSpeaking();
    };
  }, []);

  const allUnitsMap = useMemo(() => {
    const map = new Map<string, PinyinUnit>();
    for (const u of INITIALS_DATA) map.set(u.id, u);
    for (const u of FINALS_DATA) map.set(u.id, u);
    return map;
  }, []);

  const selectedUnit: PinyinUnit = useMemo(() => {
    const found = allUnitsMap.get(selectedId);
    if (found && ((currentBoard === 'initials' && found.kind === 'initial') || (currentBoard === 'finals' && found.kind === 'final'))) {
      return found;
    }
    return currentBoard === 'initials' ? INITIALS_DATA[0] : FINALS_DATA[0];
  }, [allUnitsMap, selectedId, currentBoard]);

  const contrastUnit = selectedUnit.contrastWithId
    ? allUnitsMap.get(selectedUnit.contrastWithId) || null
    : null;

  const stopAnyPlayback = () => {
    playSequenceIdRef.current += 1;
    stopSpeaking();
    setPlayingUnitId(null);
    setPlayingGroupId(null);
    setIsPlayingExample(false);
  };

  const handleSelectAndSpeak = async (unit: PinyinUnit) => {
    stopAnyPlayback();
    const runId = ++playSequenceIdRef.current;
    setSelectedId(unit.id);
    setPlayingUnitId(unit.id);
    await speakChinese(unit.ttsChar, speechRate);
    if (playSequenceIdRef.current === runId) {
      setPlayingUnitId(null);
    }
  };

  const handlePlayExample = async (unit: PinyinUnit) => {
    stopAnyPlayback();
    const runId = ++playSequenceIdRef.current;
    setIsPlayingExample(true);
    await speakChinese(unit.exampleWord, Math.min(1.0, speechRate + 0.1));
    if (playSequenceIdRef.current === runId) {
      setIsPlayingExample(false);
    }
  };

  const handlePlayGroupSequence = async (groupId: string, units: PinyinUnit[]) => {
    if (playingGroupId === groupId) {
      stopAnyPlayback();
      return;
    }
    stopAnyPlayback();
    const runId = ++playSequenceIdRef.current;
    setPlayingGroupId(groupId);

    for (const unit of units) {
      if (playSequenceIdRef.current !== runId) return;
      setSelectedId(unit.id);
      setPlayingUnitId(unit.id);
      await speakChinese(unit.ttsChar, speechRate);
      if (playSequenceIdRef.current !== runId) return;
      await new Promise((r) => setTimeout(r, 380));
    }

    if (playSequenceIdRef.current === runId) {
      setPlayingUnitId(null);
      setPlayingGroupId(null);
    }
  };

  const handleSwitchBoard = (next: 'initials' | 'finals') => {
    stopAnyPlayback();
    setActiveBoard(next);
    setSelectedId(next === 'initials' ? INITIALS_DATA[0].id : FINALS_DATA[0].id);
  };

  const filteredInitialGroups = useMemo(() => {
    return INITIAL_GROUPS.map((group) => {
      const items = INITIALS_DATA.filter((item) => {
        if (item.groupId !== group.id) return false;
        if (initialFilter === 'aspirated') return item.aspirated === true;
        if (initialFilter === 'unaspirated') return item.aspirated === false;
        if (initialFilter === 'retroflex') return item.groupId === 'retroflex';
        if (initialFilter === 'dental') return item.groupId === 'dental';
        return true;
      });
      return { group, items };
    }).filter((entry) => entry.items.length > 0);
  }, [initialFilter]);

  const filteredFinalGroups = useMemo(() => {
    return FINAL_GROUPS.map((group) => {
      const items = FINALS_DATA.filter((item) => {
        if (item.groupId !== group.id) return false;
        if (finalFilter !== 'all') return item.groupId === finalFilter;
        return true;
      });
      return { group, items };
    }).filter((entry) => entry.items.length > 0);
  }, [finalFilter]);

  const renderTile = (unit: PinyinUnit) => {
    const isSelected = selectedUnit.id === unit.id;
    const isSpeaking = playingUnitId === unit.id;

    return (
      <button
        key={unit.id}
        type="button"
        onClick={() => handleSelectAndSpeak(unit)}
        aria-pressed={isSelected}
        aria-label={`${unit.symbol} đọc gần giống ${unit.viHint}`}
        className={`group relative flex flex-col items-center justify-center rounded-2xl border px-2.5 py-3.5 min-h-[86px] text-center transition-all duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C85A43] focus-visible:ring-offset-2 active:scale-[0.97] ${
          isSelected
            ? 'bg-[#C85A43] text-white border-[#B24A34] shadow-sm'
            : unit.aspirated
            ? 'bg-[#FFFDFB] text-[#18181B] border-[#E6C7BE] hover:border-[#C85A43] hover:bg-[#FFF5F2]'
            : 'bg-white text-[#18181B] border-[#E5DEC9] hover:border-[#C85A43] hover:bg-[#FAF7F0]'
        }`}
      >
        {/* Top subtle functional indicator: Aspirated / Umlaut / Playing */}
        <div className="w-full flex items-center justify-between text-[10px] font-semibold leading-none mb-1 min-h-[14px]">
          <span
            className={
              isSelected
                ? 'text-amber-200'
                : unit.aspirated
                ? 'text-[#C85A43]'
                : unit.roundedUmlaut
                ? 'text-sky-700'
                : 'text-transparent'
            }
          >
            {unit.aspirated ? 'bật hơi' : unit.roundedUmlaut ? 'tròn môi' : '·'}
          </span>
          <Volume2
            className={`w-3.5 h-3.5 transition-transform ${
              isSpeaking
                ? 'scale-115 text-amber-200'
                : isSelected
                ? 'text-white/85'
                : 'text-slate-300 group-hover:text-[#C85A43]'
            }`}
          />
        </div>

        {/* Main Pinyin symbol */}
        <div className="font-mono text-[23px] sm:text-[26px] font-black tracking-tight leading-none">
          {unit.symbol}
        </div>

        {/* Alternate full spelling if abbreviated (iu -> iou, ui -> uei, un -> uen) */}
        {unit.altSpelling && (
          <span
            className={`text-[10.5px] font-mono leading-tight mt-0.5 ${
              isSelected ? 'text-white/80' : 'text-slate-400'
            }`}
          >
            ({unit.altSpelling})
          </span>
        )}

        {/* Vietnamese phonetic reading cue e.g. (pua) */}
        <div
          className={`mt-1.5 text-[12.5px] sm:text-[13px] font-bold leading-tight ${
            isSelected ? 'text-amber-100' : 'text-slate-600 group-hover:text-[#18181B]'
          }`}
        >
          {unit.viHint}
        </div>
      </button>
    );
  };

  return (
    <div className="rounded-3xl border border-[#E5DEC9] bg-[#FAF7F0] p-4 sm:p-6 space-y-5">
      {/* Studio Control Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[#E5DEC9]">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-slate-500">
            <span className="font-bold text-[#C85A43]">Phòng luyện ngữ âm Pinyin</span>
            <span aria-hidden="true">·</span>
            <span>Bấm vào từng ô để nghe giọng chuẩn &amp; xem khẩu hình</span>
          </div>
          <h3 className="text-[20px] sm:text-[22px] font-extrabold text-[#18181B] tracking-tight text-balance">
            {currentBoard === 'initials'
              ? 'Bảng 21 Thanh mẫu (声母) & Cách đọc tiếng Việt'
              : 'Bảng 36 Vận mẫu (韵母) & Cách đọc tiếng Việt'}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Board Switcher (only shown in 'all' mode) */}
          {mode === 'all' && (
            <div className="inline-flex items-center p-1 rounded-xl bg-white border border-[#E5DEC9]">
              <button
                type="button"
                onClick={() => handleSwitchBoard('initials')}
                className={`px-3.5 py-2 rounded-lg text-[13px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  currentBoard === 'initials'
                    ? 'bg-[#18181B] text-white'
                    : 'text-slate-600 hover:text-[#18181B]'
                }`}
              >
                21 Thanh mẫu
              </button>
              <button
                type="button"
                onClick={() => handleSwitchBoard('finals')}
                className={`px-3.5 py-2 rounded-lg text-[13px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  currentBoard === 'finals'
                    ? 'bg-[#18181B] text-white'
                    : 'text-slate-600 hover:text-[#18181B]'
                }`}
              >
                36 Vận mẫu
              </button>
            </div>
          )}

          {/* Speed Selector */}
          <div
            className="inline-flex items-center p-1 rounded-xl bg-white border border-[#E5DEC9] text-[12.5px]"
            role="group"
            aria-label="Tốc độ phát âm"
          >
            <button
              type="button"
              onClick={() => setSpeechRate(0.75)}
              className={`px-2.5 py-1.5 rounded-lg font-bold transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                speechRate === 0.75
                  ? 'bg-[#C85A43] text-white'
                  : 'text-slate-600 hover:text-[#18181B]'
              }`}
              title="Đọc chậm 0.75x để nghe rõ khẩu hình"
            >
              Chậm 0.75x
            </button>
            <button
              type="button"
              onClick={() => setSpeechRate(0.95)}
              className={`px-2.5 py-1.5 rounded-lg font-bold transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                speechRate === 0.95
                  ? 'bg-[#C85A43] text-white'
                  : 'text-slate-600 hover:text-[#18181B]'
              }`}
              title="Đọc tốc độ tự nhiên"
            >
              Chuẩn 1.0x
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Filter Controls */}
      {currentBoard === 'initials' ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'Tất cả (21 + 2)' },
              { id: 'aspirated', label: '6 Âm bật hơi (p, t, k, q, c, ch)' },
              { id: 'unaspirated', label: '6 Âm không bật hơi (b, d, g, j, z, zh)' },
              { id: 'dental', label: 'Thẳng lưỡi (z, c, s)' },
              { id: 'retroflex', label: 'Uốn lưỡi (zh, ch, sh, r)' },
            ] as Array<{ id: InitialFilter; label: string }>
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setInitialFilter(f.id)}
              className={`px-3 py-1.5 min-h-[36px] rounded-xl text-[12.5px] font-bold border transition-colors whitespace-nowrap cursor-pointer ${
                initialFilter === f.id
                  ? 'bg-[#18181B] text-white border-[#18181B]'
                  : 'bg-white text-slate-700 border-[#E5DEC9] hover:border-[#C85A43]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'Tất cả 36 vận mẫu' },
              { id: 'simple', label: 'Vận mẫu đơn (6)' },
              { id: 'compound', label: 'Vận mẫu kép (13)' },
              { id: 'front_nasal', label: 'Mũi trước -n (8)' },
              { id: 'back_nasal', label: 'Mũi sau -ng (8)' },
              { id: 'retroflex_final', label: 'Cuốn lưỡi er (1)' },
            ] as Array<{ id: FinalFilter; label: string }>
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFinalFilter(f.id)}
              className={`px-3 py-1.5 min-h-[36px] rounded-xl text-[12.5px] font-bold border transition-colors whitespace-nowrap cursor-pointer ${
                finalFilter === f.id
                  ? 'bg-[#18181B] text-white border-[#18181B]'
                  : 'bg-white text-slate-700 border-[#E5DEC9] hover:border-[#C85A43]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {/* Two-Zone Sandbox Layout: Left Interactive Matrix + Right Live Articulation Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT ZONE (7 cols on xl): Grouped Individual Tile Matrix */}
        <div className="xl:col-span-7 space-y-4 min-w-0">
          {currentBoard === 'initials'
            ? filteredInitialGroups.map(({ group, items }) => {
                const isGroupPlaying = playingGroupId === group.id;
                return (
                  <section
                    key={group.id}
                    aria-label={group.title}
                    className={`rounded-2xl border p-4 space-y-3 ${group.accentBorder} ${group.accentBg}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className={`text-[12px] font-extrabold ${group.accentText}`}>
                            {group.orderLabel}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">
                            ·
                          </span>
                          <h4 className="text-[15px] font-extrabold text-[#18181B]">
                            {group.title}
                          </h4>
                          <span className="text-[12.5px] font-serif text-slate-500">
                            {group.chineseTitle}
                          </span>
                        </div>
                        <p className="text-[12.5px] text-slate-600 mt-0.5 leading-snug">
                          {group.subtitle}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handlePlayGroupSequence(group.id, items)}
                        className={`px-3 py-1.5 min-h-[34px] rounded-xl text-[12px] font-bold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isGroupPlaying
                            ? 'bg-[#C85A43] text-white border-[#C85A43]'
                            : 'bg-white text-[#18181B] border-[#E5DEC9] hover:border-[#C85A43] hover:text-[#C85A43]'
                        }`}
                      >
                        {isGroupPlaying ? (
                          <>
                            <Square className="w-3.5 h-3.5 fill-current" />
                            <span>Dừng</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>Đọc cả nhóm</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {items.map((unit) => renderTile(unit))}
                    </div>
                  </section>
                );
              })
            : filteredFinalGroups.map(({ group, items }) => {
                const isGroupPlaying = playingGroupId === group.id;
                return (
                  <section
                    key={group.id}
                    aria-label={group.title}
                    className={`rounded-2xl border p-4 space-y-3 ${group.accentBorder} ${group.accentBg}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className={`text-[12px] font-extrabold ${group.accentText}`}>
                            {group.orderLabel}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">
                            ·
                          </span>
                          <h4 className="text-[15px] font-extrabold text-[#18181B]">
                            {group.title}
                          </h4>
                          <span className="text-[12.5px] font-serif text-slate-500">
                            {group.chineseTitle}
                          </span>
                        </div>
                        <p className="text-[12.5px] text-slate-600 mt-0.5 leading-snug">
                          {group.subtitle}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handlePlayGroupSequence(group.id, items)}
                        className={`px-3 py-1.5 min-h-[34px] rounded-xl text-[12px] font-bold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isGroupPlaying
                            ? 'bg-[#C85A43] text-white border-[#C85A43]'
                            : 'bg-white text-[#18181B] border-[#E5DEC9] hover:border-[#C85A43] hover:text-[#C85A43]'
                        }`}
                      >
                        {isGroupPlaying ? (
                          <>
                            <Square className="w-3.5 h-3.5 fill-current" />
                            <span>Dừng</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>Đọc cả nhóm</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div
                      className={`grid gap-2.5 ${
                        items.length === 1
                          ? 'grid-cols-1 sm:grid-cols-2'
                          : 'grid-cols-2 sm:grid-cols-4'
                      }`}
                    >
                      {items.map((unit) => renderTile(unit))}
                    </div>
                  </section>
                );
              })}
        </div>

        {/* RIGHT ZONE (5 cols on xl): Live Articulation & Example Inspector */}
        <aside
          aria-label="Chi tiết phát âm và khẩu hình"
          className="xl:col-span-5 xl:sticky xl:top-24 bg-white rounded-2xl border border-[#E5DEC9] p-5 space-y-5"
        >
          {/* Focused Symbol Header */}
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EFE7D6]">
            <div className="min-w-0 space-y-1">
              <div className="text-[12px] font-semibold text-slate-500 flex flex-wrap items-center gap-1.5">
                <span>{selectedUnit.kind === 'initial' ? 'Thanh mẫu' : 'Vận mẫu'}</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#C85A43] font-bold">{selectedUnit.groupName}</span>
              </div>

              <div className="flex items-baseline gap-3 flex-wrap pt-1">
                <span className="font-mono text-[44px] font-black text-[#18181B] leading-none">
                  {selectedUnit.symbol}
                </span>
                <span className="text-[22px] font-extrabold text-[#C85A43] leading-none">
                  {selectedUnit.viHint}
                </span>
                <span className="font-mono text-[14px] font-semibold text-slate-500">
                  IPA {selectedUnit.ipa}
                </span>
              </div>

              {/* Explicit State Characteristics (never hue-only) */}
              <div className="flex flex-wrap items-center gap-2 pt-1.5 text-[12.5px] font-bold">
                {selectedUnit.aspirated === true && (
                  <span className="inline-flex items-center gap-1 text-[#C85A43]">
                    <Wind className="w-3.5 h-3.5" />
                    <span>Âm bật hơi mạnh</span>
                  </span>
                )}
                {selectedUnit.aspirated === false && (
                  <span className="text-slate-700">Âm không bật hơi</span>
                )}
                {selectedUnit.retroflex && (
                  <>
                    {selectedUnit.aspirated !== undefined && (
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                    )}
                    <span className="text-rose-700">Cong đầu lưỡi</span>
                  </>
                )}
                {selectedUnit.roundedUmlaut && (
                  <span className="text-sky-800">Nguyên âm tròn môi ü</span>
                )}
                {selectedUnit.altSpelling && (
                  <span className="text-amber-800">
                    Dạng đầy đủ: {selectedUnit.altSpelling}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleSelectAndSpeak(selectedUnit)}
              className={`w-13 h-13 rounded-2xl border flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                playingUnitId === selectedUnit.id
                  ? 'bg-[#C85A43] text-white border-[#C85A43] scale-105'
                  : 'bg-[#FAF7F0] text-[#C85A43] border-[#E5DEC9] hover:bg-[#C85A43] hover:text-white'
              }`}
              title={`Nghe phát âm ${selectedUnit.symbol}`}
              aria-label={`Nghe phát âm ${selectedUnit.symbol}`}
            >
              <Volume2 className="w-6 h-6" />
            </button>
          </div>

          {/* Articulation Guide */}
          <div className="space-y-3">
            <div>
              <div className="text-[12px] font-extrabold text-[#18181B] mb-1">
                Khẩu hình &amp; Vị trí đặt lưỡi
              </div>
              <p className="text-[14px] text-slate-700 leading-relaxed">
                {selectedUnit.articulation}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FEFCE8] border border-amber-200/80 space-y-1">
              <div className="text-[12px] font-extrabold text-amber-900 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Mẹo đọc chuẩn cho người Việt</span>
              </div>
              <p className="text-[13.5px] text-amber-950 leading-relaxed">{selectedUnit.tip}</p>
            </div>
          </div>

          {/* Sample Word with Audio */}
          <div className="p-4 rounded-xl bg-[#FAF7F0] border border-[#E5DEC9] flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="text-[12px] font-bold text-slate-500">Từ vựng minh họa</div>
              <div className="flex items-baseline gap-2.5 flex-wrap">
                <span className="font-serif text-[24px] font-black text-[#18181B]">
                  {selectedUnit.exampleWord}
                </span>
                <span className="font-mono text-[15px] font-bold text-[#C85A43]">
                  {selectedUnit.examplePinyin}
                </span>
              </div>
              <div className="text-[13.5px] font-semibold text-slate-700">
                {selectedUnit.exampleMeaning}
              </div>
            </div>

            <button
              type="button"
              onClick={() => handlePlayExample(selectedUnit)}
              className={`px-3.5 py-2 min-h-[40px] rounded-xl border font-bold text-[12.5px] inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                isPlayingExample
                  ? 'bg-[#18181B] text-white border-[#18181B]'
                  : 'bg-white text-[#18181B] border-[#E5DEC9] hover:border-[#C85A43] hover:text-[#C85A43]'
              }`}
            >
              <Volume2 className="w-4 h-4" />
              <span>Nghe từ</span>
            </button>
          </div>

          {/* Interactive Contrast Pair Comparison */}
          {contrastUnit && (
            <div className="pt-3 border-t border-[#EFE7D6] space-y-2.5">
              <div className="text-[12px] font-extrabold text-slate-600 flex items-center gap-1.5">
                <Repeat className="w-3.5 h-3.5 text-[#C85A43]" />
                <span>So sánh nhanh cặp âm dễ nhầm</span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleSelectAndSpeak(selectedUnit)}
                  className="p-3 rounded-xl border border-[#C85A43] bg-[#FFF5F2] text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="font-mono text-[20px] font-black text-[#C85A43]">
                      {selectedUnit.symbol}
                    </span>
                    <span className="text-[12px] font-bold text-[#18181B]">
                      {selectedUnit.viHint}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-slate-600 mt-0.5 truncate">
                    {selectedUnit.exampleWord} ({selectedUnit.examplePinyin})
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectAndSpeak(contrastUnit)}
                  className="p-3 rounded-xl border border-[#E5DEC9] bg-white hover:border-[#C85A43] text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="font-mono text-[20px] font-black text-[#18181B]">
                      {contrastUnit.symbol}
                    </span>
                    <span className="text-[12px] font-bold text-slate-600">
                      {contrastUnit.viHint}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-slate-500 mt-0.5 truncate">
                    {contrastUnit.exampleWord} ({contrastUnit.examplePinyin})
                  </div>
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
