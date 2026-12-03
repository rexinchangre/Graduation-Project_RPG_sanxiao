import { LEVELS } from './Levels';

export type Skill = 'bomb' | 'shuffle';
export type Rail = 'charge' | 'steps';
export type Star = 0 | 1 | 2 | 3;
export const SKILLS: readonly Skill[] = ['bomb', 'shuffle'];
export const RAILS: readonly Rail[] = ['charge', 'steps'];
export const UNLOCK: Readonly<Record<Skill, number>> = { bomb: 2, shuffle: 4 };
export const CD: Readonly<Record<Skill, readonly number[]>> = { bomb: [6, 5, 5], shuffle: [8, 7, 7] };
export const RAIL_PRICE = 200;

export interface Result {
    runId: string;
    levelId: number;
    score: number;
    star: Star;
    goals: readonly Goal[];
    remaining: number;
}
export interface Goal { name: string; value: number; need: number; }
export interface Receipt {
    runId: string;
    experience: number;
    gold: number;
    books: number;
    previousLevel: number;
    level: number;
    best: Star;
}
export interface Progress { best: Star; failures: number; }
export interface Profile {
    version: 1;
    experience: number;
    gold: number;
    books: number;
    progress: Record<number, Progress>;
    skills: Record<Skill, number>;
    owned: Record<Rail, boolean>;
    rail: Rail | null;
    receipts: Record<string, Receipt>;
}
export interface Attributes { level: number; hp: number; atk: number; chg: number; step: number; bonusStep: number; bonusChg: number; }
export interface Loadout extends Attributes {
    skills: Record<Skill, number>;
    revives: number;
    extra: number;
}
export interface StoragePort {
    getItem(key: string): string | null;
    setItem(key: string, data: string): void;
}
export const SAVE_KEY = 'star-rail-match-rpg.v1';

export function emptyProfile(): Profile {
    return {
        version: 1, experience: 0, gold: 0, books: 0, progress: {},
        skills: { bomb: 1, shuffle: 1 }, owned: { charge: false, steps: false }, rail: null, receipts: {},
    };
}

export function expNeeded(level: number): number { return Math.round(50 * level ** 1.25); }
export function levelInfo(experience: number): { level: number; current: number; next: number } {
    let level = 1;
    while (level < 20 && experience >= expNeeded(level)) experience -= expNeeded(level++);
    return { level, current: level === 20 ? 0 : experience, next: level === 20 ? 0 : expNeeded(level) };
}
export function attributes(profile: Profile): Attributes {
    const { level } = levelInfo(profile.experience);
    const bonusStep = Number(profile.rail === 'steps');
    const bonusChg = profile.rail === 'charge' ? 12 : 0;
    return {
        level, hp: 20 + 5 * (level - 1), atk: 10 + 2 * (level - 1),
        chg: Math.min(50, 2 * (level - 1) + bonusChg), step: Math.floor(level / 5) + bonusStep, bonusStep, bonusChg,
    };
}
export function loadout(profile: Profile): Loadout {
    const stats = attributes(profile);
    return { ...stats, revives: Math.min(3, Math.floor(stats.hp / 20)), extra: Math.min(4, Math.floor(stats.atk / 10)),
        skills: { bomb: stats.level >= 2 ? profile.skills.bomb : 0, shuffle: stats.level >= 4 ? profile.skills.shuffle : 0 } };
}
export function cooldown(skill: Skill, rank: number, chg: number): number {
    return Math.max(1, Math.ceil(CD[skill][rank - 1] * (100 - chg) / 100));
}
export function openLevel(profile: Profile, index: number): boolean {
    return index >= 0 && index < LEVELS.length && (index === 0 || !!profile.progress[LEVELS[index - 1].id]?.best);
}
export function upgradeCost(rank: number): number { return rank === 1 ? 3 : rank === 2 ? 6 : 0; }

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

function decode(text: string | null): Profile | null {
    if (!text) return null;
    try {
        const p: unknown = JSON.parse(text);
        if (!isObject(p) || p.version !== 1 || !integer(p.experience) || !integer(p.gold) || !integer(p.books, 0, 16)
            || !isObject(p.progress) || !isObject(p.skills) || !isObject(p.owned) || !isObject(p.receipts)) return null;
        if (!integer(p.skills.bomb, 1, 3) || !integer(p.skills.shuffle, 1, 3)
            || typeof p.owned.charge !== 'boolean' || typeof p.owned.steps !== 'boolean'
            || !(p.rail === null || ((p.rail === 'charge' || p.rail === 'steps') && p.owned[p.rail]))) return null;
        for (const [key, record] of Object.entries(p.progress)) {
            if (!LEVELS.some(level => String(level.id) === key) || !isObject(record)
                || !integer(record.best, 0, 3) || !integer(record.failures)) return null;
        }
        for (const [key, record] of Object.entries(p.receipts)) {
            if (!isObject(record) || record.runId !== key || !integer(record.experience) || !integer(record.gold)
                || !integer(record.books, 0, 2) || !integer(record.level, 1, 20)
                || !integer(record.previousLevel, 1, 20) || !integer(record.best, 0, 3)) return null;
        }
        return p as unknown as Profile;
    } catch {
        return null;
    }
}

interface Snapshot { current: Profile; previous: Profile | null; }

export class ProfileStore {
    private snapshot: Snapshot;
    issue = '';
    needsReset = false;

    constructor(private readonly storage: StoragePort, private readonly key = SAVE_KEY) {
        this.snapshot = { current: emptyProfile(), previous: null };
        try {
            const raw = storage.getItem(key);
            if (raw === null) return;
            const envelope: unknown = JSON.parse(raw);
            if (!isObject(envelope)) throw new Error('档案格式无效');
            const current = decode(JSON.stringify(envelope.current));
            const previous = decode(JSON.stringify(envelope.previous));
            if (current) this.snapshot = { current, previous };
            else if (previous) {
                this.snapshot = { current: previous, previous: null };
                this.issue = '已从上一份有效档案恢复。';
            } else throw new Error('档案内容无效');
        } catch {
            this.issue = '档案无法读取。请在设置中重置进度后开始新档。';
            this.needsReset = true;
        }
    }

    get current(): Profile { return this.snapshot.current; }
    get hasProgress(): boolean { return Object.keys(this.current.progress).length > 0 || this.current.experience > 0; }

    private write(snapshot: Snapshot): void {
        this.storage.setItem(this.key, JSON.stringify(snapshot));
        this.snapshot = snapshot;
        this.issue = '';
        this.needsReset = false;
    }

    reset(): void { this.write({ current: emptyProfile(), previous: null }); }

    private change<T>(apply: (next: Profile) => T): T {
        if (this.needsReset) throw new Error(this.issue);
        const next: Profile = JSON.parse(JSON.stringify(this.current));
        const result = apply(next);
        // 一次原子写入同时保存新主档和上一版。写失败时内存仍指向旧主档。
        this.write({ current: next, previous: this.current });
        return result;
    }

    settle(result: Result): Receipt {
        if (Object.prototype.hasOwnProperty.call(this.current.receipts, result.runId)) {
            return this.current.receipts[result.runId];
        }
        return this.change(next => {
            const previousLevel = levelInfo(next.experience).level;
            const past = next.progress[result.levelId] ?? { best: 0, failures: 0 };
            const first = result.star > 0 && past.best === 0;
            const experience = result.star ? Math.floor(result.score / 50) + 25 * result.star + (first ? 30 : 0) : 0;
            const gold = result.star ? Math.floor(result.score / 100) + 8 * result.star + (first ? 20 : 0) : 0;
            const books = Number(first) + Number(result.star === 3 && past.best < 3);
            const best = Math.max(past.best, result.star) as Star;
            next.progress[result.levelId] = { best, failures: result.star ? 0 : past.failures + 1 };
            next.experience += experience;
            next.gold += gold;
            next.books += books;
            const receipt = { runId: result.runId, experience, gold, books, previousLevel,
                level: levelInfo(next.experience).level, best };
            next.receipts[result.runId] = receipt;
            return receipt;
        });
    }

    upgrade(skill: Skill): void {
        const rank = this.current.skills[skill];
        const cost = upgradeCost(rank);
        if (levelInfo(this.current.experience).level < UNLOCK[skill] || !cost || this.current.books < cost) return;
        this.change(next => { next.books -= cost; next.skills[skill]++; });
    }

    buy(rail: Rail): void {
        if (this.current.owned[rail] || this.current.gold < RAIL_PRICE) return;
        this.change(next => { next.gold -= RAIL_PRICE; next.owned[rail] = true; });
    }

    equip(rail: Rail | null): void {
        if (rail === this.current.rail || (rail && !this.current.owned[rail])) return;
        this.change(next => { next.rail = rail; });
    }
}
