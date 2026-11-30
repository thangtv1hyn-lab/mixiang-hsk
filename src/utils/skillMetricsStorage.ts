const SKILL_PRACTICE_STORAGE_KEY = 'mixiang_hsk_skill_practice_v1';

export interface SkillPracticeEntry {
  score: number;
  label: string;
  timestamp: number;
}

export interface SkillPracticeStore {
  speaking: SkillPracticeEntry[];
  writing: SkillPracticeEntry[];
}

export function loadSkillPracticeStore(): SkillPracticeStore {
  try {
    const raw = localStorage.getItem(SKILL_PRACTICE_STORAGE_KEY);
    if (!raw) return { speaking: [], writing: [] };
    const parsed = JSON.parse(raw);
    return {
      speaking: Array.isArray(parsed?.speaking) ? parsed.speaking : [],
      writing: Array.isArray(parsed?.writing) ? parsed.writing : [],
    };
  } catch {
    return { speaking: [], writing: [] };
  }
}

export function recordSkillPracticeScore(
  skill: 'speaking' | 'writing',
  score: number,
  label: string
) {
  try {
    const store = loadSkillPracticeStore();
    const clamped = Math.max(0, Math.min(100, Math.round(score)));
    const nextList = [
      { score: clamped, label, timestamp: Date.now() },
      ...store[skill],
    ].slice(0, 40);
    const updated: SkillPracticeStore = {
      ...store,
      [skill]: nextList,
    };
    localStorage.setItem(SKILL_PRACTICE_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota issues
  }
}

export function getAverageSkillPracticeScore(skill: 'speaking' | 'writing'): number | null {
  const store = loadSkillPracticeStore();
  const list = store[skill];
  if (list.length === 0) return null;
  const recent = list.slice(0, 12);
  const sum = recent.reduce((acc, item) => acc + item.score, 0);
  return Math.round(sum / recent.length);
}
