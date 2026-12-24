import { type Query, addDays } from "@mid/ui";
import { api } from "./api";

export const queries = {
  today: (date: string) => ({ key: `today:${date}`, fn: () => api.getToday(date) }),
  foods: () => ({ key: "foods", fn: () => api.listFoods() }),
  recipes: () => ({ key: "recipes", fn: () => api.listRecipes() }),
  diary: (date: string) => ({ key: `diary:${date}`, fn: () => api.getDiary(date) }),
  diaryDays: (from: string, to: string) => ({ key: `diaryDays:${from}:${to}`, fn: async () => ({ from, to, days: await api.diaryDays(from, to) }) }),
  healthScore: (from: string, to: string) => ({ key: `healthScore:${from}:${to}`, fn: async () => ({ from, to, days: await api.healthScore(from, to) }) }),
  measurements: () => ({ key: "measurements", fn: () => api.listMeasurements("1900-01-01", "9999-12-31") }),
  trend: (from: string, to: string) => ({ key: `trend:${from}:${to}`, fn: () => api.weightTrend(from, to) }),
  weightLine: (date: string) => ({ key: `weightLine:${date}`, fn: async () => ({ date, points: await api.weightTrend(addDays(date, -89), date) }) }),
  activity: (from: string, to: string) => ({ key: `activity:${from}:${to}`, fn: () => api.listActivity(from, to) }),
  sleep: (from: string, to: string) => ({ key: `sleep:${from}:${to}`, fn: () => api.listSleep(from, to) }),
  profile: () => ({ key: "profile", fn: async () => ({ profile: await api.getProfile() }) }),
  targets: (date: string) => ({ key: `targets:${date}`, fn: () => api.getTargets(date) }),
  energyNeed: (date: string) => ({ key: `energyNeed:${date}`, fn: () => api.energyNeed(date) }),
  weightGoal: (date: string) => ({ key: `weightGoal:${date}`, fn: () => api.weightGoal(date) }),
  nutrients: (from: string, to: string) => ({ key: `nutrients:${from}:${to}`, fn: async () => ({ from, to, rows: await api.nutrientReport(from, to) }) }),
  nutrientDetail: (key: string, from: string, to: string) => ({ key: `nutrientDetail:${key}:${from}:${to}`, fn: () => api.nutrientDetail(key, from, to) }),
  weekReview: (date: string) => ({ key: `weekReview:${date}`, fn: () => api.weekReview(date) }),
} satisfies Record<string, (...args: never[]) => Query<unknown>>;
