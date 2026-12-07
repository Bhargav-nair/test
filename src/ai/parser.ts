import { DailyLogSchema } from '../engine/schema';
import type { ActivityType, DailyLog, MealQualityTag } from '../engine/types';
import { checkSafetyRedFlags } from './safety';

export interface ParsedFreeTextResult {
  blockedBySafety: boolean;
  safetyMessage: string | null;
  draft: DailyLog | null;
  extractedNotes: string[];
}

export type SleepVibe = 'great' | 'okay' | 'short' | 'rough';
export type MovementVibe = 'strength' | 'cardio' | 'mobility' | 'desk';
export type MealVibe = 'whole' | 'balanced' | 'heavy';
export type CaffeineVibe = 'none' | 'morning' | 'late';
export type StressVibe = 'calm' | 'steady' | 'high' | 'burnout';

export interface VibeCheckInSelection {
  sleep?: SleepVibe;
  movement?: MovementVibe;
  meal?: MealVibe;
  caffeine?: CaffeineVibe;
  stress?: StressVibe;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function extractHour24(match: RegExpMatchArray | null, defaultHour: number): number {
  if (!match) return defaultHour;
  let hour = Number(match[1]);
  const min = match[2] ? Number(match[2]) : 0;
  const meridiem = (match[3] ?? '').toLowerCase();
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return clamp(Number((hour + min / 60).toFixed(1)), 0, 23.5);
}

/**
 * Deterministic template-based natural language parser -> Zod-validated DailyLog.
 * Runs completely offline with zero LLM required; Ollama/WebLLM can refine when available.
 */
export function parseFreeTextToDraft(text: string, dateIso: string): ParsedFreeTextResult {
  const safety = checkSafetyRedFlags(text);
  if (safety.flagged) {
    return {
      blockedBySafety: true,
      safetyMessage: safety.message,
      draft: null,
      extractedNotes: [],
    };
  }

  const lower = text.toLowerCase();
  const notes: string[] = [];

  // Sleep duration
  let sleepHours = 7.4;
  const sleepMatch =
    lower.match(/(?:slept|sleep(?:\s+for)?)\s*(?:about|around)?\s*(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)/) ??
    lower.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)\s*(?:of\s+)?sleep/);
  if (sleepMatch) {
    sleepHours = clamp(Number(sleepMatch[1]), 1, 14);
    notes.push(`Sleep: ${sleepHours} h`);
  } else if (/\binsomnia|all[-\s]?nighter|barely slept|rough night|no sleep\b/.test(lower)) {
    sleepHours = 4.5;
    notes.push('Sleep: ~4.5 h (inferred)');
  } else if (/\btired|exhausted|sleepy|groggy|didn'?t sleep well\b/.test(lower)) {
    sleepHours = 5.6;
    notes.push('Sleep: ~5.6 h (inferred)');
  } else if (/\bgreat sleep|deep sleep|slept well|well rested|refreshed\b/.test(lower)) {
    sleepHours = 8.2;
    notes.push('Sleep: ~8.2 h (inferred)');
  }

  let sleepQuality: 1 | 2 | 3 | 4 | 5 = sleepHours >= 7.5 ? 4 : sleepHours >= 6 ? 3 : 2;
  if (/\bgreat sleep|deep sleep|slept well|well rested|rested|refreshed\b/.test(lower)) sleepQuality = 5;
  if (/\bpoor sleep|restless|woke up|tossed|terrible sleep|rough night|exhausted\b/.test(lower)) sleepQuality = 2;

  // Steps
  let steps = 7200;
  const stepsK = lower.match(/(\d+(?:\.\d+)?)\s*k\s*steps?/);
  const stepsRaw = lower.match(/(\d[\d,]{2,5})\s*steps?/);
  if (stepsK) {
    steps = clamp(Math.round(Number(stepsK[1]) * 1000), 200, 50000);
    notes.push(`Steps: ${steps.toLocaleString()}`);
  } else if (stepsRaw) {
    steps = clamp(Number(stepsRaw[1]!.replace(/,/g, '')), 200, 50000);
    notes.push(`Steps: ${steps.toLocaleString()}`);
  }

  // Activity type & minutes & RPE
  let activityType: ActivityType = 'rest';
  let activeMinutes = 20;
  let sessionRpe = 4;
  if (/\blift|lifted|strength|weights|gym|squat|deadlift|resistance\b/.test(lower)) {
    activityType = 'strength';
    activeMinutes = 45;
    sessionRpe = 7;
  } else if (/\bran|run|running|jog|cardio|cycl|bike|swim|hiit\b/.test(lower)) {
    activityType = 'cardio';
    activeMinutes = 40;
    sessionRpe = 7;
  } else if (/\byoga|mobility|stretch|walked|walk\b/.test(lower)) {
    activityType = /\bwalked|walk\b/.test(lower) && !/\byoga|mobility|stretch\b/.test(lower) ? 'cardio' : 'mobility';
    activeMinutes = 30;
    sessionRpe = 4;
  }
  const minMatch = lower.match(/(\d+)\s*(?:m|min|mins|minutes)\s*(?:of\s+)?(?:lift|weights|strength|run|cardio|yoga|mobility|walk|workout|training)?/);
  if (minMatch && activityType !== 'rest') {
    activeMinutes = clamp(Number(minMatch[1]), 5, 240);
  }
  const rpeMatch = lower.match(/rpe\s*(\d+(?:\.\d+)?)/);
  if (rpeMatch) {
    sessionRpe = clamp(Number(rpeMatch[1]), 1, 10);
  }
  if (activityType !== 'rest') {
    notes.push(`Activity: ${activeMinutes}m ${activityType} (RPE ${sessionRpe})`);
  }

  // Sitting
  let sittingHours = 7.0;
  const sitMatch = lower.match(/(?:sat|sitting|desk)\s*(?:for)?\s*(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)/);
  if (sitMatch) {
    sittingHours = clamp(Number(sitMatch[1]), 0.5, 18);
    notes.push(`Sitting: ${sittingHours} h`);
  } else if (/\bdesk all day|sat all day|stuck at desk|sedentary\b/.test(lower)) {
    sittingHours = 10.5;
    notes.push('Sitting: ~10.5 h (inferred)');
  }

  // Caffeine
  let caffeineCups = 1;
  let lastCaffeineHour = 12.0;
  if (/\bno coffee|no caffeine|zero caffeine\b/.test(lower)) {
    caffeineCups = 0;
    notes.push('Caffeine: 0 cups');
  } else {
    const cafCount = lower.match(/(\d+)\s*(?:cups?\s+(?:of\s+)?)?(?:coffee|coffees|espresso|caffeine|matcha|tea)/);
    if (cafCount) {
      caffeineCups = clamp(Number(cafCount[1]), 0, 12);
    }
    const cafTime = lower.match(/(?:coffee|caffeine|espresso|latte)[^.]{0,28}?(?:at|around|til|until|after)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
    if (cafTime) {
      lastCaffeineHour = extractHour24(cafTime, 12);
      if (caffeineCups === 0) caffeineCups = 1;
    } else if (/\blate coffee|late caffeine|evening coffee|afternoon coffee\b/.test(lower)) {
      lastCaffeineHour = 17.5;
      if (caffeineCups === 0) caffeineCups = 2;
      notes.push('Caffeine: late afternoon (~17:30)');
    }
    if (cafCount || cafTime) {
      notes.push(`Caffeine: ${caffeineCups} cup(s), last ~${Math.floor(lastCaffeineHour)}:00`);
    }
  }

  // Water
  let waterLiters = 2.2;
  const waterL = lower.match(/(\d+(?:\.\d+)?)\s*(?:l|liters?|litres?)\s*(?:of\s+)?(?:water)?/);
  if (waterL) {
    waterLiters = clamp(Number(waterL[1]), 0.2, 8);
    notes.push(`Water: ${waterLiters} L`);
  } else if (/\bdehydrated|barely drank|forgot water|low water\b/.test(lower)) {
    waterLiters = 1.1;
    notes.push('Water: ~1.1 L (inferred)');
  } else if (/\bwell hydrated|lots of water|hydrated\b/.test(lower)) {
    waterLiters = 2.9;
    notes.push('Water: ~2.9 L (inferred)');
  }

  // Alcohol
  let alcoholDrinks = 0;
  const alcMatch = lower.match(/(\d+)\s*(?:beers?|drinks?|wine|glasses?\s+of\s+wine|cocktails?|shots?)/);
  if (alcMatch) {
    alcoholDrinks = clamp(Number(alcMatch[1]), 0, 12);
    notes.push(`Alcohol: ${alcoholDrinks} drink(s)`);
  }

  // Meal quality
  let mealTag: MealQualityTag = 'balanced';
  let fiberGrams = 24;
  let proteinGrams = 90;
  if (/\bfast food|pizza|burger|fried|takeout|processed|junk|heavy dinner|late dinner\b/.test(lower)) {
    mealTag = /\bheavy|late\b/.test(lower) ? 'heavy' : 'processed';
    fiberGrams = 12;
    notes.push(`Meals: ${mealTag}`);
  } else if (/\bsalad|whole food|chicken|salmon|oats|veggies|clean meals\b/.test(lower)) {
    mealTag = 'whole';
    fiberGrams = 32;
    proteinGrams = 115;
    notes.push('Meals: whole-food');
  }

  // Stress
  let stress = 5;
  const stressMatch = lower.match(/stress(?:ed)?\s*(?:at|is|level)?\s*(\d{1,2})(?:\s*\/\s*10)?/);
  if (stressMatch) {
    stress = clamp(Number(stressMatch[1]), 1, 10);
    notes.push(`Stress: ${stress}/10`);
  } else if (/\bsuper stressed|overwhelmed|anxious|burnout|crunch\b/.test(lower)) {
    stress = 8;
    notes.push('Stress: 8/10 (inferred)');
  } else if (/\bcalm|relaxed|chill|low stress\b/.test(lower)) {
    stress = 2;
    notes.push('Stress: 2/10 (inferred)');
  }

  // Screen hours
  let screenHours = 6.5;
  const screenMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)\s*(?:of\s+)?screen/);
  if (screenMatch) {
    screenHours = clamp(Number(screenMatch[1]), 0.5, 18);
    notes.push(`Screens: ${screenHours} h`);
  }

  const candidate: DailyLog = {
    date: dateIso,
    sleep: {
      durationHours: sleepHours,
      bedtime: sleepHours < 6 ? '01:00' : '23:15',
      wake: '06:45',
      quality: sleepQuality,
    },
    movement: {
      steps,
      activeMinutes,
      activityType,
      sessionRpe,
      sittingHours,
    },
    nutrition: {
      meals: [
        {
          time: mealTag === 'heavy' ? '22:00' : '19:30',
          qualityTag: mealTag,
          proteinGrams,
          fiberGrams,
          alcoholDrinks,
        },
      ],
      waterLiters,
      caffeineCups,
      lastCaffeineHour,
    },
    mind: {
      stress,
      mood: stress >= 7 ? 2 : stress <= 3 ? 4 : 3,
      focusHours: 5.5,
      screenHours,
      breaksCount: sittingHours >= 9 ? 3 : 6,
    },
  };

  const validated = DailyLogSchema.parse(candidate);
  return {
    blockedBySafety: false,
    safetyMessage: null,
    draft: validated,
    extractedNotes: notes,
  };
}

/**
 * Zero-typing builder for users not in the mood to type or drag sliders manually.
 * Converts one-tap vibe pills into a Zod-validated DailyLog draft.
 */
export function buildDraftFromVibeChips(
  selection: VibeCheckInSelection,
  dateIso: string,
  baseline?: DailyLog,
): { draft: DailyLog; summaryNotes: string[] } {
  const base: DailyLog = baseline
    ? structuredClone(baseline)
    : parseFreeTextToDraft('balanced day', dateIso).draft!;
  base.date = dateIso;
  const notes: string[] = [];

  if (selection.sleep) {
    switch (selection.sleep) {
      case 'great':
        base.sleep = { durationHours: 8.2, bedtime: '22:45', wake: '07:00', quality: 5 };
        notes.push('Sleep: 8.2 h (great)');
        break;
      case 'okay':
        base.sleep = { durationHours: 7.1, bedtime: '23:30', wake: '06:35', quality: 4 };
        notes.push('Sleep: 7.1 h (okay)');
        break;
      case 'short':
        base.sleep = { durationHours: 5.5, bedtime: '00:45', wake: '06:15', quality: 3 };
        notes.push('Sleep: 5.5 h (short)');
        break;
      case 'rough':
        base.sleep = { durationHours: 4.5, bedtime: '01:30', wake: '06:00', quality: 2 };
        notes.push('Sleep: 4.5 h (rough)');
        break;
    }
  }

  if (selection.movement) {
    switch (selection.movement) {
      case 'strength':
        base.movement = { steps: 8200, activeMinutes: 50, activityType: 'strength', sessionRpe: 8, sittingHours: 6.5 };
        notes.push('Movement: 50m strength');
        break;
      case 'cardio':
        base.movement = { steps: 10500, activeMinutes: 40, activityType: 'cardio', sessionRpe: 7, sittingHours: 6.0 };
        notes.push('Movement: 40m cardio');
        break;
      case 'mobility':
        base.movement = { steps: 7500, activeMinutes: 30, activityType: 'mobility', sessionRpe: 4, sittingHours: 6.0 };
        notes.push('Movement: 30m walk/mobility');
        break;
      case 'desk':
        base.movement = { steps: 3600, activeMinutes: 10, activityType: 'rest', sessionRpe: 3, sittingHours: 10.5 };
        base.mind.breaksCount = 3;
        notes.push('Movement: desk-heavy rest day (10.5 h sitting)');
        break;
    }
  }

  if (selection.meal) {
    const prevMeal = base.nutrition.meals[0] ?? {
      time: '19:30',
      qualityTag: 'balanced' as MealQualityTag,
      proteinGrams: 95,
      fiberGrams: 26,
      alcoholDrinks: 0,
    };
    switch (selection.meal) {
      case 'whole':
        base.nutrition.meals = [{ ...prevMeal, time: '19:00', qualityTag: 'whole', proteinGrams: 115, fiberGrams: 32 }];
        base.nutrition.waterLiters = Math.max(base.nutrition.waterLiters, 2.6);
        notes.push('Meals: whole-food');
        break;
      case 'balanced':
        base.nutrition.meals = [{ ...prevMeal, time: '19:30', qualityTag: 'balanced', proteinGrams: 95, fiberGrams: 24 }];
        notes.push('Meals: balanced');
        break;
      case 'heavy':
        base.nutrition.meals = [{ ...prevMeal, time: '21:45', qualityTag: 'heavy', proteinGrams: 75, fiberGrams: 13 }];
        notes.push('Meals: heavy/late');
        break;
    }
  }

  if (selection.caffeine) {
    switch (selection.caffeine) {
      case 'none':
        base.nutrition.caffeineCups = 0;
        base.nutrition.lastCaffeineHour = 10;
        notes.push('Caffeine: none');
        break;
      case 'morning':
        base.nutrition.caffeineCups = 2;
        base.nutrition.lastCaffeineHour = 11.0;
        notes.push('Caffeine: 2 cups morning');
        break;
      case 'late':
        base.nutrition.caffeineCups = 3;
        base.nutrition.lastCaffeineHour = 17.5;
        notes.push('Caffeine: 3 cups (last 17:30)');
        break;
    }
  }

  if (selection.stress) {
    switch (selection.stress) {
      case 'calm':
        base.mind.stress = 2;
        base.mind.mood = 5;
        notes.push('Stress: 2/10 (calm)');
        break;
      case 'steady':
        base.mind.stress = 5;
        base.mind.mood = 3;
        notes.push('Stress: 5/10 (steady)');
        break;
      case 'high':
        base.mind.stress = 8;
        base.mind.mood = 2;
        notes.push('Stress: 8/10 (high)');
        break;
      case 'burnout':
        base.mind.stress = 9;
        base.mind.mood = 1;
        base.mind.screenHours = Math.max(base.mind.screenHours, 10.5);
        notes.push('Stress: 9/10 (overloaded)');
        break;
    }
  }

  return {
    draft: DailyLogSchema.parse(base),
    summaryNotes: notes,
  };
}

export function summarizeDailyLogDraft(log: DailyLog): string[] {
  const meal = log.nutrition.meals[0];
  return [
    `Sleep ${log.sleep.durationHours.toFixed(1)}h (Q${log.sleep.quality}/5)`,
    `${log.movement.steps.toLocaleString()} steps · ${log.movement.activeMinutes}m ${log.movement.activityType}`,
    `Sit ${log.movement.sittingHours.toFixed(1)}h`,
    log.nutrition.caffeineCups === 0
      ? '0 caffeine'
      : `${log.nutrition.caffeineCups} caffeine (last ${Math.floor(log.nutrition.lastCaffeineHour)}:00)`,
    `Water ${log.nutrition.waterLiters.toFixed(1)}L`,
    `Meals: ${meal?.qualityTag ?? 'balanced'}`,
    `Stress ${log.mind.stress}/10`,
  ];
}
