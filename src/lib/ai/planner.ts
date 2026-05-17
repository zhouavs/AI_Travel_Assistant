import OpenAI from "openai";
import { z } from "zod";

import type { Itinerary, RevisionRequest, TripRequest } from "@/types/trip";
import { PACE_LABELS } from "@/types/trip";

const optionalString = z.string().trim().optional();

const chatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1),
});

const tripRequestSchema = z
  .object({
    origin: optionalString,
    destination: z.string().trim().min(1, "目的地不能为空"),
    startDate: z.string().trim().min(1, "开始日期不能为空"),
    endDate: z.string().trim().min(1, "结束日期不能为空"),
    budgetCny: z.coerce.number().positive().optional(),
    travelers: z.object({
      adults: z.coerce.number().int().min(1, "至少需要 1 名成人"),
      children: z.coerce.number().int().min(0),
    }),
    styles: z.array(z.string()).default([]),
    pace: z.enum(["relaxed", "balanced", "packed"]),
    mustInclude: z.array(z.string()).default([]),
    avoid: z.array(z.string()).default([]),
    notes: optionalString,
  })
  .refine(
    (value) => new Date(`${value.endDate}T00:00:00`).getTime() >= new Date(`${value.startDate}T00:00:00`).getTime(),
    {
      message: "结束日期不能早于开始日期",
      path: ["endDate"],
    },
  );

const dayPlanSchema = z.object({
  day: z.number().int().min(1),
  date: z.string().trim().min(1),
  theme: z.string().trim().min(1),
  morning: z.array(z.string()).min(1),
  afternoon: z.array(z.string()).min(1),
  evening: z.array(z.string()).min(1),
  meals: z.array(z.string()).min(1),
  transport: z.array(z.string()).min(1),
  estimatedCost: z.string().trim().min(1),
});

const itinerarySchema = z.object({
  version: z.number().int().min(1),
  title: z.string().trim().min(1),
  tripSummary: z.object({
    destination: z.string().trim().min(1),
    totalDays: z.number().int().min(1),
    travelStyle: z.array(z.string()),
    pace: z.string().trim().min(1),
  }),
  dailyPlans: z.array(dayPlanSchema).min(1),
  budget: z.object({
    totalEstimate: z.string().trim().min(1),
    accommodation: z.string().trim().min(1),
    transport: z.string().trim().min(1),
    food: z.string().trim().min(1),
    tickets: z.string().trim().min(1),
    miscellaneous: z.string().trim().min(1),
  }),
  tips: z.array(z.string()).min(1),
  assumptions: z.array(z.string()),
});

const planPayloadSchema = z.object({
  tripRequest: tripRequestSchema,
});

const revisePayloadSchema = z.object({
  tripId: z.string().trim().optional(),
  userInstruction: z.string().trim().min(1, "请输入修改要求"),
  currentItinerary: itinerarySchema,
  history: z.array(chatMessageSchema).optional(),
});

const deepSeekModel = process.env.DEEPSEEK_MODEL ?? "deepseek-chat";
const deepSeekBaseUrl = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com";

const itineraryShape = `
{
  "version": 1,
  "title": "string",
  "tripSummary": {
    "destination": "string",
    "totalDays": 5,
    "travelStyle": ["string"],
    "pace": "string"
  },
  "dailyPlans": [
    {
      "day": 1,
      "date": "YYYY-MM-DD",
      "theme": "string",
      "morning": ["string"],
      "afternoon": ["string"],
      "evening": ["string"],
      "meals": ["string"],
      "transport": ["string"],
      "estimatedCost": "string"
    }
  ],
  "budget": {
    "totalEstimate": "string",
    "accommodation": "string",
    "transport": "string",
    "food": "string",
    "tickets": "string",
    "miscellaneous": "string"
  },
  "tips": ["string"],
  "assumptions": ["string"]
}`;

function getDeepSeekClient() {
  const apiKey = process.env.DEEPSEEK_API_KEY;

  if (!apiKey) {
    return null;
  }

  return new OpenAI({
    apiKey,
    baseURL: deepSeekBaseUrl,
  });
}

function normalizeList(values: string[]) {
  return values.map((value) => value.trim()).filter(Boolean);
}

function normalizeTripRequest(input: TripRequest): TripRequest {
  return {
    ...input,
    origin: input.origin?.trim() || undefined,
    destination: input.destination.trim(),
    notes: input.notes?.trim() || undefined,
    styles: normalizeList(input.styles),
    mustInclude: normalizeList(input.mustInclude),
    avoid: normalizeList(input.avoid),
  };
}

function formatMoney(value: number) {
  return `约 CNY ${value.toLocaleString("zh-CN")}`;
}

function buildBudget(totalBudget: number) {
  const accommodation = Math.round(totalBudget * 0.35);
  const transport = Math.round(totalBudget * 0.25);
  const food = Math.round(totalBudget * 0.2);
  const tickets = Math.round(totalBudget * 0.12);
  const miscellaneous = totalBudget - accommodation - transport - food - tickets;

  return {
    totalEstimate: formatMoney(totalBudget),
    accommodation: formatMoney(accommodation),
    transport: formatMoney(transport),
    food: formatMoney(food),
    tickets: formatMoney(tickets),
    miscellaneous: formatMoney(miscellaneous),
  };
}

function formatDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function enumerateDates(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  const dates: string[] = [];

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return [startDate];
  }

  const cursor = new Date(start);
  while (cursor <= end) {
    dates.push(formatDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }

  return dates;
}

function extractBudgetTarget(userInstruction: string) {
  const match = userInstruction.match(/(\d{3,6})/);
  return match ? Number(match[1]) : null;
}

function extractMoneyValue(text: string) {
  const match = text.replace(/,/g, "").match(/(\d{3,7})/);
  return match ? Number(match[1]) : null;
}

function dedupe(values: string[]) {
  return Array.from(new Set(values));
}

function getThemeForDay(index: number, request: TripRequest, totalDays: number) {
  if (index === 0) {
    return "抵达与城市热身";
  }

  if (request.mustInclude[index - 1]) {
    return request.mustInclude[index - 1];
  }

  if (index === totalDays - 1) {
    return "收尾整理与伴手礼";
  }

  if (request.styles[index % Math.max(request.styles.length, 1)]) {
    return `${request.styles[index % request.styles.length]}主题日`;
  }

  return "城市探索";
}

function createMockItinerary(request: TripRequest, version = 1, note?: string): Itinerary {
  const normalizedRequest = normalizeTripRequest(request);
  const dates = enumerateDates(normalizedRequest.startDate, normalizedRequest.endDate);
  const totalDays = dates.length;
  const totalBudget = normalizedRequest.budgetCny ?? totalDays * 1600;
  const dailyBudget = Math.max(600, Math.round(totalBudget / totalDays));
  const styles = normalizedRequest.styles.length > 0 ? normalizedRequest.styles : ["城市漫游", "本地美食"];

  const dailyPlans = dates.map((date, index) => {
    const theme = getThemeForDay(index, normalizedRequest, totalDays);
    const paceLead =
      normalizedRequest.pace === "relaxed"
        ? "预留机动时间，尽量控制在同一区域活动"
        : normalizedRequest.pace === "packed"
          ? "优先覆盖高价值点位，保持行动效率"
          : "上午和下午各保留 1 个重点区域";

    return {
      day: index + 1,
      date,
      theme,
      morning: [
        index === 0
          ? `从${normalizedRequest.origin ?? "出发地"}前往${normalizedRequest.destination}，完成入住和周边熟悉`
          : `${theme}主线开始，优先处理当天最重要的点位`,
        paceLead,
      ],
      afternoon: [
        `围绕${theme}安排 2 到 3 个可步行串联的活动`,
        `结合${styles[index % styles.length]}风格补充体验和拍照点`,
      ],
      evening: [
        `安排${normalizedRequest.destination}本地晚餐与夜间轻松活动`,
        index === totalDays - 1 ? "回酒店整理行李，预留返程缓冲" : "回到住宿附近收尾，避免夜间长距离折返",
      ],
      meals: [
        "早餐：住宿周边简餐",
        `午餐：围绕${theme}选择评价稳定的本地餐厅`,
        "晚餐：安排一顿代表性餐饮体验",
      ],
      transport: [
        "以地铁 / 公交 / 打车的组合为主",
        "同一天尽量只在一个主区域内移动",
      ],
      estimatedCost: formatMoney(dailyBudget),
    };
  });

  const assumptions = [
    "当前未检测到 DEEPSEEK_API_KEY，已自动切换为本地演示行程。",
    normalizedRequest.mustInclude.length > 0 ? `必去项按优先级插入：${normalizedRequest.mustInclude.join("、")}` : "未提供必去项，按通用城市体验进行规划。",
  ];

  if (note) {
    assumptions.push(note);
  }

  return {
    version,
    title: `${normalizedRequest.destination} ${totalDays} 天行程建议`,
    tripSummary: {
      destination: normalizedRequest.destination,
      totalDays,
      travelStyle: styles,
      pace: PACE_LABELS[normalizedRequest.pace],
    },
    dailyPlans,
    budget: buildBudget(totalBudget),
    tips: [
      "优先选择同一区域内串联路线，避免把时间浪费在折返上。",
      "热门景点、餐厅和演出建议提前预约。",
      normalizedRequest.avoid.length > 0 ? `规划时已尽量规避：${normalizedRequest.avoid.join("、")}` : "如有特殊限制条件，建议在下一轮对话继续补充。",
    ],
    assumptions,
  };
}

function reviseLocally(currentItinerary: Itinerary, userInstruction: string): Itinerary {
  const next = JSON.parse(JSON.stringify(currentItinerary)) as Itinerary;
  next.version += 1;

  const budgetTarget = extractBudgetTarget(userInstruction);
  if (budgetTarget) {
    next.budget = buildBudget(budgetTarget);
    next.tips = dedupe(["预算已按新的目标区间重新估算。", ...next.tips]);
  }

  if (/(慢|轻松|悠闲)/.test(userInstruction)) {
    next.tripSummary.pace = "慢节奏";
    next.dailyPlans = next.dailyPlans.map((plan) => ({
      ...plan,
      theme: plan.theme.startsWith("慢节奏 · ") ? plan.theme : `慢节奏 · ${plan.theme}`,
      morning: [plan.morning[0] ?? "上午放缓出发节奏", "同一区域内安排 1 到 2 个重点活动即可"],
      afternoon: [plan.afternoon[0] ?? "下午保留午休和咖啡时间", "减少跨区移动，优先室内或步行可达点位"],
      evening: [plan.evening[0] ?? "晚上提前回酒店休息", "如体力允许，再增加一项轻松活动"],
    }));
  }

  if (/购物/.test(userInstruction) && next.dailyPlans.length > 0) {
    const lastIndex = next.dailyPlans.length - 1;
    const lastDay = next.dailyPlans[lastIndex];
    next.dailyPlans[lastIndex] = {
      ...lastDay,
      theme: "购物与伴手礼",
      afternoon: ["预留核心商圈购物时间，并处理退税或补货", "把高频消费点放在同一个商圈内完成"],
      evening: ["整理战利品，确认返程行李和证件", "如果还有精力，可安排一顿告别晚餐"],
    };
  }

  if (/(亲子|孩子|儿童)/.test(userInstruction)) {
    next.tips = dedupe(["优先选择有休息点和卫生间的区域，单日不要安排过多转场。", ...next.tips]);
  }

  if (/(美食|吃|餐厅)/.test(userInstruction)) {
    next.dailyPlans = next.dailyPlans.map((plan) => ({
      ...plan,
      meals: dedupe([...plan.meals, "补充 1 家当地口碑餐厅作为备选", "如需排队，优先把用餐放在非高峰时段"]),
    }));
  }

  next.assumptions = dedupe([
    ...next.assumptions.filter((item) => !item.includes("本地演示修订")),
    "当前使用本地演示修订逻辑，接入 DeepSeek 后会自动切换为模型生成。",
  ]);

  return next;
}

function extractJson(raw: string) {
  const withoutFence = raw.replace(/```json|```/g, "").trim();
  const start = withoutFence.indexOf("{");
  const end = withoutFence.lastIndexOf("}");

  if (start === -1 || end === -1 || end < start) {
    throw new Error("模型未返回合法 JSON 片段");
  }

  return withoutFence.slice(start, end + 1);
}

function parseItinerary(raw: string) {
  const parsed = JSON.parse(extractJson(raw));
  return itinerarySchema.parse(parsed);
}

function buildSystemPrompt() {
  return [
    "你是一名资深旅行规划师，同时也是严格的 JSON 生成器。",
    "你的目标是生成真实可执行的旅行行程，避免同一天跨越过远区域。",
    "对预算和交通只做合理区间估算，不要伪造精确票价。",
    "只输出合法 JSON，不要输出 Markdown，不要补充解释。",
    "字段名必须使用要求中的英文键名。",
  ].join("\n");
}

function buildPlanPrompt(request: TripRequest) {
  return [
    "请基于以下旅行请求生成中文内容的结构化行程。",
    "输出必须严格符合下面的 JSON 结构，所有键名保持英文。",
    itineraryShape,
    "旅行请求：",
    JSON.stringify(request, null, 2),
  ].join("\n\n");
}

function buildRevisionPrompt(payload: RevisionRequest) {
  return [
    "请基于当前行程和新的用户指令进行修改。",
    "要求：尽量保留未被明确修改的有效内容，将 version 加 1，并继续输出同样结构的合法 JSON。",
    itineraryShape,
    "当前行程：",
    JSON.stringify(payload.currentItinerary, null, 2),
    "新的用户指令：",
    payload.userInstruction,
    payload.history && payload.history.length > 0 ? `对话历史：\n${JSON.stringify(payload.history, null, 2)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

async function requestModel(prompt: string) {
  const client = getDeepSeekClient();

  if (!client) {
    throw new Error("DEEPSEEK_API_KEY 未配置");
  }

  const response = await client.chat.completions.create({
    model: deepSeekModel,
    temperature: 0.5,
    messages: [
      {
        role: "system",
        content: buildSystemPrompt(),
      },
      {
        role: "user",
        content: prompt,
      },
    ],
  });

  const content = response.choices[0]?.message?.content;

  if (!content) {
    throw new Error("DeepSeek 未返回有效内容");
  }

  return content;
}

async function repairJson(raw: string) {
  const client = getDeepSeekClient();

  if (!client) {
    throw new Error("JSON 修复失败");
  }

  const response = await client.chat.completions.create({
    model: deepSeekModel,
    temperature: 0,
    messages: [
      {
        role: "system",
        content: "你是一个 JSON 修复器。请把收到的内容修复为合法 JSON，并且只返回 JSON。",
      },
      {
        role: "user",
        content: `请将下面内容修复为符合目标结构的合法 JSON。\n\n目标结构：\n${itineraryShape}\n\n待修复内容：\n${raw}`,
      },
    ],
  });

  const content = response.choices[0]?.message?.content;

  if (!content) {
    throw new Error("JSON 修复失败");
  }

  return content;
}

async function generateItinerary(prompt: string) {
  const raw = await requestModel(prompt);

  try {
    return parseItinerary(raw);
  } catch {
    const repaired = await repairJson(raw);
    return parseItinerary(repaired);
  }
}

export function parsePlanPayload(payload: unknown) {
  return planPayloadSchema.parse(payload);
}

export function parseRevisionPayload(payload: unknown) {
  return revisePayloadSchema.parse(payload);
}

export async function planTrip(input: TripRequest) {
  const tripRequest = normalizeTripRequest(tripRequestSchema.parse(input));

  if (!process.env.DEEPSEEK_API_KEY) {
    return createMockItinerary(tripRequest);
  }

  return generateItinerary(buildPlanPrompt(tripRequest));
}

export async function reviseTrip(input: RevisionRequest) {
  const payload = revisePayloadSchema.parse(input);

  if (!process.env.DEEPSEEK_API_KEY) {
    return reviseLocally(payload.currentItinerary, payload.userInstruction);
  }

  const itinerary = await generateItinerary(buildRevisionPrompt(payload));
  const currentBudget = extractMoneyValue(payload.currentItinerary.budget.totalEstimate);
  const nextBudget = extractMoneyValue(itinerary.budget.totalEstimate);

  if (!nextBudget && currentBudget) {
    itinerary.budget = payload.currentItinerary.budget;
  }

  return itinerary;
}
